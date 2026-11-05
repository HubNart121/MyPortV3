// OAuth 2.1 สำหรับ MCP: เซิร์ฟเวอร์นี้เป็น authorization server เอง แล้วให้ผู้ใช้ยืนยันตัวตนกับ Google
//
// claude.ai / ChatGPT ──/register──▶ ลงทะเบียน client (DCR, จำกัด redirect_uri เฉพาะโฮสต์ที่อนุญาต)
//                    ──/authorize─▶ หน้าขออนุญาต ──▶ Google ──▶ /oauth/google/callback
//                                    ตรวจอีเมลตาม ALLOWED_EMAILS ──▶ ส่ง code กลับไปที่ redirect_uri
//                    ──/token─────▶ access token (1 ชม.) + refresh token (30 วัน)
//
// ทุกอย่างเก็บใน Firestore (mcpClients, mcpAuthRequests, mcpCodes, mcpTokens) ให้ Cloud Function
// รันหลาย instance ได้ เก็บเฉพาะค่า hash ของ code/token ไม่เก็บตัวจริง
import crypto from 'node:crypto';
import express from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { Timestamp } from 'firebase-admin/firestore';
import { OAuth2Client, CodeChallengeMethod } from 'google-auth-library';
import {
  InvalidClientMetadataError, InvalidGrantError, InvalidTokenError, InvalidTargetError
} from '@modelcontextprotocol/sdk/server/auth/errors.js';

const MIN = 60 * 1000;
// rate limit ต่อ IP ใช้กับทุก endpoint ของ OAuth (ถ้าไม่รู้ IP เช่นใน emulator จะนับรวมกัน)
export const RATE_LIMIT = { keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'), validate: { ip: false } };
export const TTL = { request: 10 * MIN, code: 5 * MIN, access: 60 * MIN, refresh: 30 * 24 * 60 * MIN };

const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const rand = () => crypto.randomBytes(32).toString('base64url');
const expires = ms => Timestamp.fromMillis(Date.now() + ms);
const alive = d => !!d && d.expiresAt?.toMillis() > Date.now();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ล็อกอิน Google แบบ authorization code + PKCE (ฝั่งเซิร์ฟเวอร์)
export function googleLogin({ clientId, clientSecret, redirectUri }) {
  const oc = new OAuth2Client({ clientId, clientSecret, redirectUri });
  return {
    authUrl({ state, codeChallenge, loginHint }) {
      return oc.generateAuthUrl({
        scope: ['openid', 'email', 'profile'], state, prompt: 'select_account', ...(loginHint ? { login_hint: loginHint } : {}),
        code_challenge: codeChallenge, code_challenge_method: CodeChallengeMethod.S256
      });
    },
    async exchange(code, codeVerifier) {
      const { tokens } = await oc.getToken({ code, codeVerifier });
      const ticket = await oc.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const p = ticket.getPayload() || {};
      return { email: p.email || '', emailVerified: p.email_verified === true, name: p.name || '' };
    }
  };
}

export function createOAuthProvider({ db, config, google, resolveUid, accessLog }) {
  const col = name => db.collection(name);
  const isAllowed = email => config.allowedEmails.includes(String(email || '').toLowerCase());
  const mcpUrl = new URL('/mcp', config.publicUrl).href;

  // อนุญาตเฉพาะ redirect_uri ของโฮสต์ที่รู้จัก (กันคนลงทะเบียน client ปลอมเพื่อดักรับ code)
  function redirectAllowed(uri) {
    let u; try { u = new URL(uri); } catch { return false; }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    return config.redirectHosts.includes(u.hostname) && (u.protocol === 'https:' || (loopback && u.protocol === 'http:'));
  }
  function checkResource(resource) {
    if (resource && resource.href.replace(/\/$/, '') !== mcpUrl) throw new InvalidTargetError(`Unknown resource ${resource.href}`);
  }
  function redirectBack(res, redirectUri, params) {
    const u = new URL(redirectUri);
    Object.entries(params).forEach(([k, v]) => { if (v != null) u.searchParams.set(k, v); });
    res.redirect(302, u.href);
  }
  // ใช้ครั้งเดียว: อ่านแล้วลบใน transaction
  async function take(ref) {
    return db.runTransaction(async tx => {
      const s = await tx.get(ref);
      if (!s.exists) return null;
      tx.delete(ref);
      return s.data();
    });
  }
  async function issueTokens(g) {
    const access = rand(), refresh = rand();
    const base = { clientId: g.clientId, uid: g.uid, email: g.email, scopes: g.scopes || [], resource: g.resource || null };
    const batch = db.batch();
    batch.set(col('mcpTokens').doc(sha(access)), { ...base, kind: 'access', expiresAt: expires(TTL.access) });
    batch.set(col('mcpTokens').doc(sha(refresh)), { ...base, kind: 'refresh', expiresAt: expires(TTL.refresh) });
    await batch.commit();
    return {
      access_token: access, token_type: 'Bearer', expires_in: TTL.access / 1000, refresh_token: refresh,
      ...(base.scopes.length ? { scope: base.scopes.join(' ') } : {})
    };
  }

  const clientsStore = {
    async getClient(clientId) {
      const s = await col('mcpClients').doc(String(clientId)).get();
      return s.exists ? s.data() : undefined;
    },
    async registerClient(client) {
      const bad = (client.redirect_uris || []).filter(u => !redirectAllowed(u));
      if (bad.length) throw new InvalidClientMetadataError(`redirect_uri not allowed: ${bad.join(', ')}`);
      await col('mcpClients').doc(client.client_id).set(JSON.parse(JSON.stringify(client)));
      return client;
    }
  };

  const provider = {
    clientsStore,

    // ขั้นแรกของ /authorize: เก็บคำขอไว้ แล้วแสดงหน้าขออนุญาต
    async authorize(client, params, res) {
      checkResource(params.resource);
      const id = rand();
      await col('mcpAuthRequests').doc(sha(id)).set({
        clientId: client.client_id, clientName: client.client_name || '', redirectUri: params.redirectUri,
        codeChallenge: params.codeChallenge, state: params.state ?? null, scopes: params.scopes || [],
        resource: params.resource?.href || null, consented: false, expiresAt: expires(TTL.request)
      });
      sendPage(res, consentPage({ id, client, redirectUri: params.redirectUri }), new URL(params.redirectUri).origin);
    },

    async challengeForAuthorizationCode(client, code) {
      const s = await col('mcpCodes').doc(sha(code)).get();
      const d = s.data();
      if (!alive(d) || d.clientId !== client.client_id) throw new InvalidGrantError('Invalid or expired authorization code');
      return d.codeChallenge;
    },

    async exchangeAuthorizationCode(client, code, _verifier, redirectUri, resource) {
      const d = await take(col('mcpCodes').doc(sha(code)));
      if (!alive(d) || d.clientId !== client.client_id) throw new InvalidGrantError('Invalid or expired authorization code');
      if (redirectUri && redirectUri !== d.redirectUri) throw new InvalidGrantError('redirect_uri does not match');
      if (resource && d.resource && resource.href !== d.resource) throw new InvalidTargetError('resource does not match');
      return issueTokens(d);
    },

    async exchangeRefreshToken(client, refreshToken, _scopes, resource) {
      const d = await take(col('mcpTokens').doc(sha(refreshToken)));    // หมุน refresh token ทุกครั้ง
      if (!alive(d) || d.kind !== 'refresh' || d.clientId !== client.client_id) throw new InvalidGrantError('Invalid or expired refresh token');
      if (!isAllowed(d.email)) throw new InvalidGrantError('Account is no longer allowed');
      if (await accessLog.isSuspended(d.uid)) throw new InvalidGrantError('MCP access is suspended for this account');
      checkResource(resource);
      return issueTokens(d);
    },

    async verifyAccessToken(token) {
      const s = await col('mcpTokens').doc(sha(token)).get();
      const d = s.data();
      if (!alive(d) || d.kind !== 'access') throw new InvalidTokenError('Invalid or expired access token');
      if (!isAllowed(d.email)) throw new InvalidTokenError('Account is no longer allowed');
      if (await accessLog.isSuspended(d.uid)) throw new InvalidTokenError('MCP access is suspended for this account');
      return {
        token, clientId: d.clientId, scopes: d.scopes || [], expiresAt: Math.floor(d.expiresAt.toMillis() / 1000),
        resource: d.resource ? new URL(d.resource) : undefined, extra: { uid: d.uid, email: d.email }
      };
    },

    async revokeToken(client, { token }) {
      const ref = col('mcpTokens').doc(sha(token)), s = await ref.get();
      if (s.exists && s.data().clientId === client.client_id) await ref.delete();
    }
  };

  // หน้าขออนุญาต และ callback จาก Google
  const routes = express.Router();
  routes.use(rateLimit({ windowMs: 15 * MIN, limit: 60, standardHeaders: true, legacyHeaders: false, ...RATE_LIMIT }));

  routes.post('/consent', express.urlencoded({ extended: false }), async (req, res) => {
    const id = String(req.body.id || ''), ref = col('mcpAuthRequests').doc(sha(id));
    const s = await ref.get(), d = s.data();
    if (!alive(d) || d.consented) return sendPage(res.status(400), errorPage('คำขอหมดอายุหรือใช้ไปแล้ว กลับไปกดเชื่อมต่อใหม่จากแอป AI'));
    if (req.body.decision !== 'allow') {
      await ref.delete();
      return redirectBack(res, d.redirectUri, { error: 'access_denied', error_description: 'User denied access', state: d.state });
    }
    const googleVerifier = rand();
    await ref.update({ consented: true, googleVerifier });
    res.redirect(302, google.authUrl({
      state: id, loginHint: config.allowedEmails.length === 1 ? config.allowedEmails[0] : undefined,
      codeChallenge: crypto.createHash('sha256').update(googleVerifier).digest('base64url')
    }));
  });

  routes.get('/google/callback', async (req, res) => {
    const d = await take(col('mcpAuthRequests').doc(sha(String(req.query.state || ''))));
    if (!alive(d) || !d.consented) return sendPage(res.status(400), errorPage('คำขอหมดอายุหรือใช้ไปแล้ว กลับไปกดเชื่อมต่อใหม่จากแอป AI'));
    const deny = desc => redirectBack(res, d.redirectUri, { error: 'access_denied', error_description: desc, state: d.state });
    if (req.query.error || !req.query.code) return deny('Google sign-in was cancelled');

    let who;
    try { who = await google.exchange(String(req.query.code), d.googleVerifier); }
    catch (e) { console.error('google exchange failed', e?.message); return deny('Google sign-in failed'); }
    const email = who.email.toLowerCase(), ip = req.ip, clientName = d.clientName;
    if (!who.emailVerified || !isAllowed(who.email)) {
      await accessLog.denied({ email, ip, clientName, reason: 'account_not_allowed' });
      return deny('This Google account is not allowed to use My Port');
    }

    let uid;
    try { uid = await resolveUid(email); }
    catch { return deny('Sign in to the My Port web app once with this account first'); }
    if (await accessLog.isSuspended(uid)) {
      await accessLog.denied({ email, ip, clientName, reason: 'mcp_suspended' });
      return deny('MCP access is suspended. Turn it back on in My Port > Backup / Restore');
    }
    await accessLog.connected({ uid, email, ip, clientId: d.clientId, clientName });

    const code = rand();
    await col('mcpCodes').doc(sha(code)).set({
      clientId: d.clientId, redirectUri: d.redirectUri, codeChallenge: d.codeChallenge, scopes: d.scopes,
      resource: d.resource, uid, email: who.email.toLowerCase(), expiresAt: expires(TTL.code)
    });
    redirectBack(res, d.redirectUri, { code, state: d.state });
  });

  return { provider, routes, redirectAllowed };
}

/* ---------- หน้าเว็บของขั้นตอนเข้าสู่ระบบ ---------- */
function sendPage(res, html, redirectOrigin = '') {
  res.set({
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://accounts.google.com ${redirectOrigin}; frame-ancestors 'none'; base-uri 'none'`
  });
  res.send(html);
}
const shell = body => `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>My Port</title><style>
:root{--bg:#f5f6f8;--card:#fff;--ink:#1b1f27;--muted:#6b7280;--line:#e3e6eb;--btn:#c98a14;--btn-ink:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0d1017;--card:#151a23;--ink:#e8eaee;--muted:#9aa2af;--line:#262d3a;--btn:#f5a623;--btn-ink:#0d1017}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--bg);color:var(--ink);
font-family:"IBM Plex Sans Thai",system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;font-size:15px;line-height:1.55}
.card{width:min(420px,100%);background:var(--card);border:1px solid var(--line);border-radius:16px;padding:26px 22px}
h1{margin:0 0 4px;font-size:19px}.sub{margin:0 0 16px;color:var(--muted);font-size:13.5px}
ul{margin:0 0 16px;padding-left:20px}li{margin:2px 0}.host{font-weight:600;word-break:break-all}
.row{display:flex;gap:8px}button{flex:1;font:inherit;font-weight:600;border-radius:10px;padding:10px 14px;cursor:pointer;border:1px solid var(--line);background:transparent;color:var(--ink)}
button.ok{background:var(--btn);color:var(--btn-ink);border-color:transparent}.err{color:#c0392b}
</style></head><body><main class="card">${body}</main></body></html>`;

function consentPage({ id, client, redirectUri }) {
  const app = client.client_name || 'แอป AI';
  return shell(`<h1>เชื่อมต่อ My Port</h1>
<p class="sub"><b>${esc(app)}</b> ขอดูข้อมูลพอร์ตหุ้นของคุณ</p>
<ul>
  <li>ดูหุ้น รอบซื้อ รายการขาย และเงินปันผล</li>
  <li>ดูสรุปเงินลงทุน กำไร และเงินคงเหลือในพอร์ต</li>
  <li>ดูรายการฝาก/ถอน ยอดบัญชีเงินฝาก ไฟล์ และคลังความรู้</li>
  <li>อ่านอย่างเดียว เพิ่ม แก้ไข หรือลบข้อมูลไม่ได้</li>
</ul>
<p class="sub">หลังอนุญาต ระบบจะให้เข้าสู่ระบบด้วย Google แล้วส่งกลับไปที่ <span class="host">${esc(new URL(redirectUri).host)}</span></p>
<form method="post" action="/oauth/consent" class="row">
  <input type="hidden" name="id" value="${esc(id)}">
  <button name="decision" value="deny">ไม่อนุญาต</button>
  <button name="decision" value="allow" class="ok">อนุญาต</button>
</form>`);
}
const errorPage = msg => shell(`<h1>My Port</h1><p class="err">${esc(msg)}</p>`);
