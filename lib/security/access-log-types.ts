// ชนิดข้อมูลของบันทึกการเข้าถึง ใช้ร่วมกันระหว่าง API (server) และหน้าเว็บ
export const ONLINE_WINDOW_MS = 10 * 60 * 1000;

import type { DeviceType } from '../access-device';

export type { DeviceType };
export type SignOutReason = 'logout' | 'revoked' | 'revoked_all';

export interface AccessSession {
  id: string;
  device: string;
  device_type: DeviceType;
  device_detail: string | null;
  ip: string;
  signed_in_at: number;
  last_seen_at: number;
  signed_out_at: number | null;
  sign_out_reason: SignOutReason | null;
}

export interface AccessEvent {
  id: string;
  at: number;
  kind: 'web' | 'mcp';
  status: 'success' | 'denied';
  ip: string;
  device: string;
  device_type: DeviceType;
  device_detail: string | null;
  email: string;
  tool: string | null;
  args: string | null;
  client_name: string | null;
  detail: string | null;
}

export interface AccessOverview {
  sessions: AccessSession[];
  mcp: {
    suspended: boolean;
    last_used_at: number | null;
    last_ip: string | null;
    apps: Array<{ client_id: string; name: string; last_used_at: number | null }>;
  };
  stats: { web_24h: number; mcp_24h: number; denied_7d: number; ip_count: number };
  ips: Array<{
    ip: string;
    device: string;
    device_type: DeviceType;
    device_detail: string | null;
    web_count: number;
    mcp_count: number;
    last_at: number;
  }>;
  events: AccessEvent[];
  retention_days: number;
}
