import 'server-only';

import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { DocumentData, DocumentReference, Firestore } from 'firebase-admin/firestore';
import { adminAuth, adminFirestore } from './firebase-admin';
import { parseDevice, type ReportedDevice } from '../access-device';
import type {
  AccessEvent,
  AccessOverview,
  AccessSession,
  DeviceType,
  SignOutReason,
} from './access-log-types';

// บันทึกการเข้าถึงเว็บและ MCP เก็บใน accessLogs/{uid} ซึ่ง firestore.rules ไม่ให้ client อ่าน/เขียนตรง
// mcp-server/src/access-log.js เขียนข้อมูลรูปแบบเดียวกัน ถ้าแก้ชื่อ field ต้องแก้ทั้งสองที่
export const ACCESS_LOG_RETENTION_DAYS = 90;
// เปิดเว็บใหม่หลังไม่ได้ใช้นานเกินนี้ นับเป็นการเข้าใช้งานเว็บอีกครั้ง
const NEW_VISIT_GAP_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DENIED_DOC = '_denied';
const MAX_EVENTS_RETURNED = 300;


export interface RequestClient {
  ip: string;
  device: string;
  device_type: DeviceType;
  device_detail: string | null;
}

// IP มาจาก header ของ Google front end ส่วนอุปกรณ์มาจากที่เบราว์เซอร์รายงาน (CDN ไม่ส่ง User-Agent จริงมา)
export function requestClient(request: Request, reported?: ReportedDevice): RequestClient {
  return { ip: clientIp(request), ...parseDevice(reported, request.headers.get('user-agent') ?? '') };
}

// App Hosting อยู่หลัง Google front end ซึ่งต่อ IP ผู้ใช้ไว้ใน X-Forwarded-For
// ถ้าตั้ง TRUSTED_PROXY_HOPS จะนับจากขวาเหมือน rate limit มิฉะนั้นใช้ IP สาธารณะตัวแรก
function clientIp(request: Request): string {
  const forwarded = (request.headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((part) => part.trim().replace(/^\[|\]$/g, ''))
    .filter((part) => isIP(part));
  const hops = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? '', 10);
  if (Number.isInteger(hops) && hops > 0) {
    return forwarded[forwarded.length - hops - 1] ?? 'unknown';
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  return forwarded.find((ip) => !isPrivateIp(ip))
    ?? forwarded[0]
    ?? (realIp && isIP(realIp) ? realIp : 'unknown');
}

function isPrivateIp(ip: string): boolean {
  return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd]|fe80)/i.test(ip);
}

function root(db: Firestore, uid: string) {
  return db.collection('accessLogs').doc(uid);
}

function eventBase(client: RequestClient, email: string) {
  return {
    at: Date.now(),
    ip: client.ip,
    device: client.device,
    device_type: client.device_type,
    device_detail: client.device_detail,
    email,
    tool: null,
    args: null,
    client_name: null,
    detail: null,
  };
}

// heartbeat จากเว็บ: สร้าง/ต่ออายุ session ของเครื่องนี้ คืน revoked=true ถ้าเครื่องนี้ถูกสั่งออกจากระบบ
export async function touchWebSession(input: {
  uid: string;
  email: string;
  sessionId: string;
  authTimeMs: number | null;
  isLogin: boolean;
  client: RequestClient;
}): Promise<{ revoked: boolean }> {
  const db = adminFirestore();
  const ref = root(db, input.uid).collection('sessions').doc(input.sessionId);
  const now = Date.now();

  const outcome = await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const existing = snapshot.data();
    // ล็อกอินใหม่บนเครื่องเดิมเริ่ม session ใหม่ได้ ส่วน heartbeat ของ session ที่ถูกปิดแล้วให้ออกจากระบบ
    if (existing?.signed_out_at && !input.isLogin) return { revoked: true, newVisit: false };
    const restarted = input.isLogin && Boolean(existing?.signed_out_at);

    const lastSeen = typeof existing?.last_seen_at === 'number' ? existing.last_seen_at : 0;
    tx.set(ref, {
      session_id: input.sessionId,
      email: input.email,
      device: input.client.device,
      device_type: input.client.device_type,
      device_detail: input.client.device_detail,
      ip: input.client.ip,
      signed_in_at: restarted || !existing?.signed_in_at ? (input.isLogin ? now : input.authTimeMs ?? now) : existing.signed_in_at,
      last_seen_at: now,
      signed_out_at: null,
      sign_out_reason: null,
    }, { merge: true });
    return { revoked: false, newVisit: input.isLogin || now - lastSeen > NEW_VISIT_GAP_MS };
  });

  if (outcome.newVisit) {
    await root(db, input.uid).collection('events').add({
      ...eventBase(input.client, input.email),
      kind: 'web',
      status: 'success',
      detail: input.isLogin ? 'login' : 'visit',
    });
  }
  return { revoked: outcome.revoked };
}

export async function endWebSession(uid: string, sessionId: string, reason: SignOutReason): Promise<boolean> {
  const ref = root(adminFirestore(), uid).collection('sessions').doc(sessionId);
  const snapshot = await ref.get();
  if (!snapshot.exists || snapshot.data()?.signed_out_at) return false;
  await ref.update({ signed_out_at: Date.now(), sign_out_reason: reason });
  return true;
}

// ยกเลิก refresh token ทุกเครื่อง: ID token ที่ออกไปแล้วจะใช้กับ API ไม่ได้ทันที และ client จะหลุดเมื่อ token หมดอายุ
export async function revokeAllWebSessions(uid: string): Promise<number> {
  const db = adminFirestore();
  await adminAuth().revokeRefreshTokens(uid);
  const active = await root(db, uid).collection('sessions').where('signed_out_at', '==', null).get();
  const now = Date.now();
  const batch = db.batch();
  active.docs.forEach((doc) => batch.update(doc.ref, { signed_out_at: now, sign_out_reason: 'revoked_all' }));
  await batch.commit();
  return active.size;
}

// ระงับ MCP: ลบ token ของบัญชีนี้ทั้งหมด และ mcp-server จะไม่ออก token ใหม่จนกว่าจะเปิดอีกครั้ง
export async function setMcpSuspended(uid: string, email: string, suspended: boolean): Promise<number> {
  const db = adminFirestore();
  await root(db, uid).set({
    email,
    mcp_suspended: suspended,
    mcp_suspended_at: suspended ? Date.now() : null,
  }, { merge: true });
  if (!suspended) return 0;

  const tokens = await db.collection('mcpTokens').where('uid', '==', uid).get();
  for (let index = 0; index < tokens.docs.length; index += 400) {
    const batch = db.batch();
    tokens.docs.slice(index, index + 400).forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
  }
  return tokens.size;
}

// เว็บ: บัญชีที่ไม่ได้รับอนุญาตล็อกอินด้วย Google สำเร็จแต่ถูกปฏิเสธ จำกัด 1 รายการ/นาที ต่ออีเมล+IP
export async function recordDeniedWebLogin(email: string, client: RequestClient): Promise<void> {
  const minute = Math.floor(Date.now() / 60_000);
  const id = createHash('sha256').update(`${email}|${client.ip}|${minute}`).digest('hex').slice(0, 32);
  await root(adminFirestore(), DENIED_DOC).collection('events').doc(id).set({
    ...eventBase(client, email),
    kind: 'web',
    status: 'denied',
    detail: 'account_not_allowed',
  });
}

function toEvent(id: string, data: DocumentData): AccessEvent {
  return {
    id,
    at: Number(data.at) || 0,
    kind: data.kind === 'mcp' ? 'mcp' : 'web',
    status: data.status === 'denied' ? 'denied' : 'success',
    ip: String(data.ip ?? 'unknown'),
    device: String(data.device ?? ''),
    device_type: (['desktop', 'mobile', 'server'].includes(data.device_type) ? data.device_type : 'desktop') as DeviceType,
    device_detail: data.device_detail ? String(data.device_detail) : null,
    email: String(data.email ?? ''),
    tool: data.tool ? String(data.tool) : null,
    args: data.args ? String(data.args) : null,
    client_name: data.client_name ? String(data.client_name) : null,
    detail: data.detail ? String(data.detail) : null,
  };
}

async function deleteDocs(docs: Array<{ ref: DocumentReference }>) {
  const db = adminFirestore();
  for (let index = 0; index < docs.length; index += 400) {
    const batch = db.batch();
    docs.slice(index, index + 400).forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
  }
}

export async function accessOverview(uid: string): Promise<AccessOverview> {
  const db = adminFirestore();
  const now = Date.now();
  const cutoff = now - ACCESS_LOG_RETENTION_DAYS * DAY_MS;
  const userRoot = root(db, uid);
  const deniedEvents = root(db, DENIED_DOC).collection('events');

  // ลบรายการที่เก่ากว่า 90 วันทุกครั้งที่เปิดดู (ข้อมูลน้อย ไม่ต้องใช้ TTL)
  const [oldEvents, oldDenied, oldSessions] = await Promise.all([
    userRoot.collection('events').where('at', '<', cutoff).get(),
    deniedEvents.where('at', '<', cutoff).get(),
    userRoot.collection('sessions').where('last_seen_at', '<', cutoff).get(),
  ]);
  await deleteDocs([...oldEvents.docs, ...oldDenied.docs, ...oldSessions.docs]);

  const [rootSnapshot, sessionSnapshot, eventSnapshot, deniedSnapshot] = await Promise.all([
    userRoot.get(),
    userRoot.collection('sessions').get(),
    userRoot.collection('events').orderBy('at', 'desc').get(),
    deniedEvents.orderBy('at', 'desc').get(),
  ]);

  const rootData = rootSnapshot.data() ?? {};
  const sessions: AccessSession[] = sessionSnapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      device: String(data.device ?? ''),
      device_type: (data.device_type === 'mobile' ? 'mobile' : 'desktop') as DeviceType,
      device_detail: data.device_detail ? String(data.device_detail) : null,
      ip: String(data.ip ?? 'unknown'),
      signed_in_at: Number(data.signed_in_at) || 0,
      last_seen_at: Number(data.last_seen_at) || 0,
      signed_out_at: typeof data.signed_out_at === 'number' ? data.signed_out_at : null,
      sign_out_reason: data.sign_out_reason ?? null,
    };
  }).sort((a, b) => b.last_seen_at - a.last_seen_at);

  const ownEvents = eventSnapshot.docs.map((doc) => toEvent(doc.id, doc.data()));
  const denied = deniedSnapshot.docs.map((doc) => toEvent(doc.id, doc.data()));
  const events = [...ownEvents, ...denied].sort((a, b) => b.at - a.at);

  const ipMap = new Map<string, AccessOverview['ips'][number]>();
  for (const event of ownEvents) {
    if (event.status !== 'success') continue;
    const key = `${event.ip}|${event.device}`;
    const entry = ipMap.get(key) ?? {
      ip: event.ip,
      device: event.device,
      device_type: event.device_type,
      device_detail: event.device_detail,
      web_count: 0,
      mcp_count: 0,
      last_at: 0,
    };
    if (event.kind === 'web') entry.web_count += 1;
    else entry.mcp_count += 1;
    entry.last_at = Math.max(entry.last_at, event.at);
    ipMap.set(key, entry);
  }

  const appsData = (rootData.mcp_apps ?? {}) as Record<string, { name?: string; last_used_at?: number }>;
  const apps = Object.entries(appsData)
    .map(([clientId, app]) => ({
      client_id: clientId,
      name: String(app.name || 'MCP client'),
      last_used_at: typeof app.last_used_at === 'number' ? app.last_used_at : null,
    }))
    .sort((a, b) => (b.last_used_at ?? 0) - (a.last_used_at ?? 0));

  return {
    sessions,
    mcp: {
      suspended: rootData.mcp_suspended === true,
      last_used_at: typeof rootData.mcp_last_used_at === 'number' ? rootData.mcp_last_used_at : null,
      last_ip: typeof rootData.mcp_last_ip === 'string' ? rootData.mcp_last_ip : null,
      apps,
    },
    stats: {
      web_24h: ownEvents.filter((event) => event.kind === 'web' && event.status === 'success' && event.at >= now - DAY_MS).length,
      mcp_24h: ownEvents.filter((event) => event.kind === 'mcp' && event.status === 'success' && event.at >= now - DAY_MS).length,
      denied_7d: events.filter((event) => event.status === 'denied' && event.at >= now - 7 * DAY_MS).length,
      ip_count: new Set([...ipMap.values()].map((entry) => entry.ip)).size,
    },
    ips: [...ipMap.values()].sort((a, b) => b.last_at - a.last_at),
    events: events.slice(0, MAX_EVENTS_RETURNED),
    retention_days: ACCESS_LOG_RETENTION_DAYS,
  };
}
