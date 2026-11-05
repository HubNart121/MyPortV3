import type { User } from 'firebase/auth';
import { auth } from '../firebase';
import type { AccessOverview } from '../security/access-log-types';
import type { ReportedDevice } from '../access-device';

interface UserAgentData {
  mobile: boolean;
  platform: string;
  brands: Array<{ brand: string; version: string }>;
  getHighEntropyValues(hints: string[]): Promise<{
    platformVersion?: string;
    model?: string;
    architecture?: string;
    bitness?: string;
    fullVersionList?: Array<{ brand: string; version: string }>;
  }>;
}

let deviceInfo: Promise<ReportedDevice> | null = null;

// ข้อมูลอุปกรณ์ของเครื่องนี้ (Server ไม่ได้รับ User-Agent จริงเพราะผ่าน CDN) อ่านครั้งเดียวต่อการเปิดหน้า
function reportedDevice(): Promise<ReportedDevice> {
  deviceInfo ??= (async () => {
    const info: ReportedDevice = {
      ua: navigator.userAgent.slice(0, 512),
      screen: `${window.screen.width}x${window.screen.height}`,
      language: navigator.language.slice(0, 35),
    };
    const uaData = (navigator as Navigator & { userAgentData?: UserAgentData }).userAgentData;
    if (!uaData) return info;
    info.mobile = uaData.mobile;
    info.platform = uaData.platform.slice(0, 32);
    info.brands = uaData.brands.slice(0, 10);
    try {
      const high = await uaData.getHighEntropyValues(['platformVersion', 'model', 'architecture', 'bitness', 'fullVersionList']);
      info.platformVersion = high.platformVersion?.slice(0, 32);
      info.model = high.model?.slice(0, 64);
      info.architecture = high.architecture?.slice(0, 16);
      info.bitness = high.bitness?.slice(0, 8);
      if (high.fullVersionList?.length) info.brands = high.fullVersionList.slice(0, 10);
    } catch {
      // เบราว์เซอร์ไม่ให้ข้อมูลละเอียด ใช้ค่าพื้นฐาน
    }
    return info;
  })();
  return deviceInfo;
}

// รหัสของเครื่อง/เบราว์เซอร์นี้ ใช้ผูก heartbeat กับรายการ "อุปกรณ์ที่ล็อกอินอยู่"
const SESSION_KEY = 'myport.access.session';

function readSessionId(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function newSessionId(): string {
  const id = crypto.randomUUID();
  try {
    localStorage.setItem(SESSION_KEY, id);
  } catch {
    // ไม่มี localStorage (เช่น private mode บางแบบ) ใช้ id ชั่วคราวในหน้านี้
  }
  return id;
}

export function currentAccessSessionId(): string | null {
  return readSessionId();
}

export function forgetAccessSession(): void {
  clearSessionId();
}

function clearSessionId(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

async function accessFetch(user: User, init: RequestInit): Promise<Response> {
  const request = async (forceRefresh: boolean) => fetch('/api/access', {
    ...init,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${await user.getIdToken(forceRefresh)}`,
    },
  });
  const response = await request(false);
  return response.status === 401 ? request(true) : response;
}

async function postAction(user: User, body: Record<string, unknown>): Promise<Response> {
  return accessFetch(user, { method: 'POST', body: JSON.stringify(body) });
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json() as { error?: { message?: string } };
    return body.error?.message || fallback;
  } catch {
    return fallback;
  }
}

function requireUser(): User {
  const user = auth?.currentUser;
  if (!user) throw new Error('กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
  return user;
}

// คืน true ถ้าเครื่องนี้ถูกสั่งออกจากระบบจากเครื่องอื่น
export async function sendAccessHeartbeat(user: User, isLogin = false): Promise<boolean> {
  const sessionId = readSessionId() ?? newSessionId();
  const response = await postAction(user, {
    action: isLogin ? 'login' : 'heartbeat',
    sessionId,
    device: await reportedDevice(),
  });
  if (!response.ok) return false;
  const body = await response.json() as { revoked?: boolean };
  if (body.revoked) clearSessionId();
  return body.revoked === true;
}

export async function recordAccessLogout(user: User): Promise<void> {
  const sessionId = readSessionId();
  clearSessionId();
  if (!sessionId) return;
  await postAction(user, { action: 'logout', sessionId });
}

export async function recordDeniedLogin(user: User): Promise<void> {
  await postAction(user, { action: 'denied', device: await reportedDevice() });
}

export async function fetchAccessOverview(): Promise<AccessOverview> {
  const response = await accessFetch(requireUser(), { method: 'GET' });
  if (!response.ok) throw new Error(await errorMessage(response, 'โหลดบันทึกการเข้าถึงไม่สำเร็จ'));
  return response.json() as Promise<AccessOverview>;
}

export async function runAccessAction(
  action: 'revoke-session' | 'revoke-all' | 'mcp-suspend' | 'mcp-resume',
  targetSessionId?: string,
): Promise<void> {
  const response = await postAction(requireUser(), {
    action,
    ...(targetSessionId ? { targetSessionId } : {}),
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'ดำเนินการไม่สำเร็จ'));
}
