// ทดสอบทั้งเส้นทาง OAuth + MCP กับ Firestore/Auth emulator (Google login เป็นตัวจำลอง)
// รัน: npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp, loadConfig } from '../src/index.js';
import { BANK, CASH, FILES, INFOS, STOCKS } from './fixture.js';

const skip = !process.env.FIRESTORE_EMULATOR_HOST && 'ต้องรันผ่าน firebase emulators (npm run test:e2e)';
const PROJECT = 'demo-my-port';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const WEB = 'https://example.test/app/';
const b64 = buf => Buffer.from(buf).toString('base64url');
const pkce = () => { const verifier = b64(crypto.randomBytes(32)); return { verifier, challenge: b64(crypto.createHash('sha256').update(verifier).digest()) }; };

// Google จำลอง: code บอกว่าเป็นบัญชีไหน
const IDS = {
  a: { email: 'SL@brt.co.th', emailVerified: true },
  b: { email: 'asiametalnart@gmail.com', emailVerified: true },
  other: { email: 'someone@gmail.com', emailVerified: true },
  unverified: { email: 'sl@brt.co.th', emailVerified: false },
  noaccount: { email: 'iphonenart@gmail.com', emailVerified: true }
};
const google = {
  authUrl: ({ state, loginHint }) => `https://accounts.google.com/o/oauth2/v2/auth?state=${state}${loginHint ? `&login_hint=${loginHint}` : ''}`,
  exchange: async code => { if (!IDS[code]) throw new Error('bad code'); return IDS[code]; }
};

let srv, base, db, clientInfo, tokens;
const clients = [];
const form = body => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString(), redirect: 'manual' });

// ขั้นตอน authorize → consent → Google → code
async function authorize(googleCode, decision = 'allow') {
  const { verifier, challenge } = pkce();
  const q = new URLSearchParams({ response_type: 'code', client_id: clientInfo.client_id, redirect_uri: REDIRECT, code_challenge: challenge,
    code_challenge_method: 'S256', state: 'st-' + googleCode, resource: base + '/mcp' });
  const page = await fetch(`${base}/authorize?${q}`, { redirect: 'manual' });
  assert.equal(page.status, 200);
  const html = await page.text();
  const id = html.match(/name="id" value="([^"]+)"/)[1];
  const c = await fetch(`${base}/oauth/consent`, form({ id, decision }));
  assert.equal(c.status, 302);
  if (decision !== 'allow') return { location: new URL(c.headers.get('location')) };
  const g = new URL(c.headers.get('location'));
  assert.equal(g.host, 'accounts.google.com');
  const cb = await fetch(`${base}/oauth/google/callback?code=${googleCode}&state=${g.searchParams.get('state')}`, { redirect: 'manual' });
  assert.equal(cb.status, 302);
  return { location: new URL(cb.headers.get('location')), verifier, html, headers: page.headers, google: g };
}
const token = body => fetch(`${base}/token`, form({ client_id: clientInfo.client_id, client_secret: clientInfo.client_secret, ...body }));
async function login(googleCode) {
  const a = await authorize(googleCode);
  const res = await token({ grant_type: 'authorization_code', code: a.location.searchParams.get('code'), code_verifier: a.verifier, redirect_uri: REDIRECT });
  assert.equal(res.status, 200);
  return res.json();
}
async function connect(accessToken) {
  const client = new Client({ name: 'e2e', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: 'Bearer ' + accessToken } } }));
  clients.push(client);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { ...r, data: r.structuredContent, text: r.content?.[0]?.text };
  };
  return { client, call };
}

async function seed(uid, { stocks = [], cash = [], bank = [], files = [], infos = [] }) {
  const user = db.collection('users').doc(uid);
  for (const { id, buy_rounds = [], realized_trades = [], dividend_payments = [], ...data } of stocks) {
    const ref = user.collection('stocks').doc(id);
    await ref.set(data);
    for (const [name, items] of [['buy_rounds', buy_rounds], ['realized_trades', realized_trades], ['dividend_payments', dividend_payments]]) {
      for (const { id: childId, ...child } of items) await ref.collection(name).doc(childId).set({ ...child, stock_id: id });
    }
  }
  for (const [name, items] of [['cash_transactions', cash], ['bank_accounts', bank], ['files', files], ['informations', infos]]) {
    for (const { id, ...item } of items) await user.collection(name).doc(id).set(item);
  }
}
async function snapshotUser(uid) {
  const out = {};
  for (const ref of await db.collection('users').doc(uid).listCollections()) {
    for (const doc of (await ref.get()).docs) {
      out[doc.ref.path] = doc.data();
      for (const sub of await doc.ref.listCollections()) (await sub.get()).docs.forEach(d => { out[d.ref.path] = d.data(); });
    }
  }
  return out;
}

before(async () => {
  if (skip) return;
  const app = initializeApp({ projectId: PROJECT });
  db = getFirestore(app); db.settings({ ignoreUndefinedProperties: true });
  const auth = getAuth(app);
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  for (const [uid, email] of [['u-a', 'sl@brt.co.th'], ['u-b', 'asiametalnart@gmail.com']]) {
    try { await auth.deleteUser(uid); } catch {}
    await auth.createUser({ uid, email });
  }
  try { await auth.deleteUser((await auth.getUserByEmail('iphonenart@gmail.com')).uid); } catch {}
  await seed('u-a', { stocks: STOCKS, cash: CASH, bank: BANK, files: FILES, infos: INFOS });
  await seed('u-b', { stocks: [{ ...STOCKS[2], id: 'sb1', symbol: 'SCB', name: 'ไทยพาณิชย์' }] });

  let handler = (req, res) => res.end();
  srv = http.createServer((req, res) => handler(req, res));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  base = `http://localhost:${srv.address().port}`;
  const config = loadConfig({ PUBLIC_URL: base, ALLOWED_EMAILS: 'sl@brt.co.th,asiametalnart@gmail.com,iphonenart@gmail.com', WEB_APP_URL: WEB });
  handler = createApp({ db, auth, config, google });
});
after(async () => { for (const c of clients) await c.close(); srv?.close(); });

test('metadata advertises the MCP resource and the authorization server', { skip }, async () => {
  const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.equal(prm.resource, base + '/mcp');
  assert.equal(prm.resource_name, 'My Port');
  const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.ok(as.registration_endpoint && as.authorization_endpoint && as.token_endpoint);
  assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
});

test('client registration only accepts known redirect hosts', { skip }, async () => {
  const bad = await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Evil', redirect_uris: ['https://evil.example/cb'] }) });
  assert.equal(bad.status, 400);
  const ok = await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) });
  assert.equal(ok.status, 201);
  clientInfo = await ok.json();
  assert.ok(clientInfo.client_id && clientInfo.client_secret);
  assert.equal(clientInfo.client_secret_expires_at, 0);
});

test('allowed account gets tokens; codes are single use and PKCE is enforced', { skip }, async () => {
  const a = await authorize('a');
  assert.match(a.html, /Claude/);
  assert.match(a.html, /อ่านอย่างเดียว/);
  assert.match(a.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(a.google.searchParams.get('login_hint'), null, 'several allowed accounts: let the user pick');
  assert.equal(a.location.origin + a.location.pathname, REDIRECT);
  assert.equal(a.location.searchParams.get('state'), 'st-a');
  const code = a.location.searchParams.get('code');
  assert.ok(code);

  const replay = await fetch(`${base}/oauth/google/callback?code=a&state=${a.google.searchParams.get('state')}`, { redirect: 'manual' });
  assert.equal(replay.status, 400, 'Google callback state is single use');

  assert.equal((await token({ grant_type: 'authorization_code', code, code_verifier: 'wrong'.repeat(10), redirect_uri: REDIRECT })).status, 400);
  const res = await token({ grant_type: 'authorization_code', code, code_verifier: a.verifier, redirect_uri: REDIRECT });
  assert.equal(res.status, 200);
  tokens = await res.json();
  assert.ok(tokens.access_token && tokens.refresh_token);
  assert.equal(tokens.expires_in, 3600);
  assert.equal((await token({ grant_type: 'authorization_code', code, code_verifier: a.verifier, redirect_uri: REDIRECT })).status, 400, 'code reuse');
});

test('other, unverified, never-signed-in and declined logins are refused', { skip }, async () => {
  for (const who of ['other', 'unverified', 'noaccount']) {
    const { location } = await authorize(who);
    assert.equal(location.searchParams.get('error'), 'access_denied', who);
    assert.equal(location.searchParams.get('code'), null, who);
  }
  const { location } = await authorize('noaccount');
  assert.match(location.searchParams.get('error_description'), /web app once/);
  const declined = await authorize('a', 'deny');
  assert.equal(declined.location.searchParams.get('error'), 'access_denied');
});

test('MCP endpoint rejects requests without a valid token', { skip }, async () => {
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /resource_metadata="[^"]+\/\.well-known\/oauth-protected-resource\/mcp"/);
  const bad = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer nope', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(bad.status, 401);
});

test('tools are read-only and return the web app numbers', { skip }, async () => {
  const before = await snapshotUser('u-a');
  const { client, call } = await connect(tokens.access_token);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), ['get_options', 'get_portfolio_summary', 'get_stock', 'list_cash', 'list_dividends',
    'list_files', 'list_infos', 'list_stocks', 'list_trades']);
  assert.ok(tools.every(t => t.annotations.readOnlyHint === true && t.annotations.destructiveHint === false), 'every tool is read-only');

  const opt = await call('get_options');
  assert.deepEqual(opt.data.ports, ['Private', 'Business']);
  assert.match(opt.data.today, /^\d{4}-\d{2}-\d{2}$/);

  const sum = await call('get_portfolio_summary');
  assert.deepEqual([sum.data.current_investment, sum.data.cash_balance, sum.data.realized_profit, sum.data.expected_profit], [4665, 9610, 140, 1635]);
  assert.equal(JSON.parse(sum.text).cash_balance, 9610, 'text content carries the same JSON for the model');
  assert.equal((await call('get_portfolio_summary', { port: 'business' })).data.cash_balance, 4900);

  const stock = await call('get_stock', { symbol: 'ptt', port: 'Private' });
  assert.equal(stock.data.id, 's1');
  assert.equal(stock.data.url, WEB + 'stocks/s1');
  assert.deepEqual(stock.data.sells.map(t => t.profit), [240]);
  assert.equal(stock.data.country, 'THAI');
  assert.equal((await call('get_stock', { stock_id: 's2' })).data.country, 'USA', 'country normalized like the web app');

  assert.deepEqual((await call('list_stocks', { holding_only: true })).data.stocks.map(s => s.symbol), ['PTT']);
  assert.equal((await call('list_trades', { type: 'sell' })).data.totals.realized_profit, 140);
  assert.equal((await call('list_dividends', { year: 2026 })).data.totals.net, 135);
  const cash = await call('list_cash', { port: 'Private' });
  assert.equal(cash.data.bank_accounts[0].account_number, '•••-•-••789-0');
  assert.deepEqual((await call('list_files', { query: 'งบ' })).data.files.map(f => f.id), ['f1']);
  assert.equal((await call('list_infos')).data.total, 1);

  assert.deepEqual(await snapshotUser('u-a'), before, 'no tool changes portfolio data');
});

test('tools: errors are readable', { skip }, async () => {
  const { call } = await connect(tokens.access_token);
  const dup = await call('get_stock', { symbol: 'PTT' });
  assert.equal(dup.isError, true);
  assert.match(dup.text, /หลายรายการ/);
  assert.match((await call('get_stock', { stock_id: 'nope' })).text, /ไม่พบหุ้น/);
  assert.match((await call('get_stock', {})).text, /stock_id หรือ symbol/);
  assert.match((await call('list_trades', { from: '1/1/2026' })).text, /YYYY-MM-DD/);
  assert.match((await call('get_portfolio_summary', { port: 'Crypto' })).text, /Private, Business/);
});

test('each account only sees its own portfolio', { skip }, async () => {
  const { call } = await connect((await login('b')).access_token);
  assert.deepEqual((await call('list_stocks')).data.stocks.map(s => s.symbol), ['SCB']);
  const other = await call('get_stock', { stock_id: 's1' });
  assert.equal(other.isError, true, 'stock of another account is not found');
  assert.equal((await call('get_portfolio_summary')).data.cash_balance, 0);
});

test('refresh tokens rotate', { skip }, async () => {
  const r = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
  assert.equal(r.status, 200);
  const t2 = await r.json();
  assert.notEqual(t2.access_token, tokens.access_token);
  assert.equal((await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })).status, 400, 'old refresh token is gone');
});

test('access log records connections, tool calls and denials; suspension blocks MCP', { skip }, async () => {
  const fresh = await login('b');
  const { call } = await connect(fresh.access_token);
  await call('list_stocks', { port: 'Private' });

  const root = db.collection('accessLogs').doc('u-b');
  const events = (await root.collection('events').get()).docs.map(d => d.data());
  assert.ok(events.some(e => e.tool === 'connect' && e.client_name === 'Claude'), 'connection is logged');
  const toolEvent = events.find(e => e.tool === 'list_stocks' && e.args === JSON.stringify({ port: 'Private' }));
  assert.ok(toolEvent, 'tool call is logged with its arguments');
  assert.equal(toolEvent.kind, 'mcp');
  const state = (await root.get()).data();
  assert.equal(state.mcp_apps[clientInfo.client_id].name, 'Claude');
  assert.ok(state.mcp_last_used_at > 0);

  const denied = (await db.collection('accessLogs').doc('_denied').collection('events').get()).docs.map(d => d.data());
  assert.ok(denied.some(e => e.email === 'someone@gmail.com' && e.status === 'denied'), 'refused account is logged');

  // ระงับ: token เดิมใช้ไม่ได้ refresh ไม่ได้ และล็อกอินใหม่ถูกปฏิเสธ
  await root.set({ mcp_suspended: true }, { merge: true });
  const blocked = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer ' + fresh.access_token, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(blocked.status, 401);
  assert.equal((await token({ grant_type: 'refresh_token', refresh_token: fresh.refresh_token })).status, 400);
  const { location } = await authorize('b');
  assert.equal(location.searchParams.get('error'), 'access_denied');
  assert.match(location.searchParams.get('error_description'), /suspended/);
  await root.set({ mcp_suspended: false }, { merge: true });
  assert.ok((await login('b')).access_token, 'works again after resuming');
});
