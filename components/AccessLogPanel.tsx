'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  currentAccessSessionId,
  fetchAccessOverview,
  runAccessAction,
} from '@/lib/services/accessService';
import { logoutFirebase } from '@/lib/services/authService';
import {
  ONLINE_WINDOW_MS,
  type AccessEvent,
  type AccessSession,
  type DeviceType,
} from '@/lib/security/access-log-types';

type EventFilter = 'all' | 'web' | 'mcp' | 'denied';
const PAGE_SIZE = 50;
const QUERY_KEY = ['access-overview'];

const thaiDate = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const bangkokDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' });

function dayIndex(ms: number): number {
  return Math.floor(Date.parse(bangkokDay.format(ms)) / 86_400_000);
}

function relativeTime(ms: number | null, now: number): string {
  if (!ms) return '-';
  const diff = now - ms;
  if (diff < 60_000) return 'เมื่อสักครู่';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} นาทีที่แล้ว`;
  const days = dayIndex(now) - dayIndex(ms);
  if (days === 0) return `${Math.floor(diff / 3_600_000)} ชม.ที่แล้ว`;
  if (days === 1) return 'เมื่อวาน';
  if (days === 2) return 'เมื่อวานซืน';
  return thaiDate.format(ms);
}

function DeviceIcon({ type }: { type: DeviceType }) {
  const common = { width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (type === 'mobile') {
    return <svg viewBox="0 0 24 24" {...common}><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></svg>;
  }
  if (type === 'server') {
    return <svg viewBox="0 0 24 24" {...common}><path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0V7zM12 17v5" /></svg>;
  }
  return <svg viewBox="0 0 24 24" {...common}><rect x="3" y="4" width="18" height="12" rx="1.5" /><path d="M8 20h8M12 16v4" /></svg>;
}

function eventTitle(event: AccessEvent): string {
  if (event.kind === 'web') {
    if (event.status === 'denied') return 'เข้าสู่ระบบเว็บถูกปฏิเสธ';
    return event.detail === 'login' ? 'เข้าสู่ระบบเว็บ' : 'เข้าใช้งานเว็บ';
  }
  if (event.status === 'denied') {
    return event.detail === 'mcp_suspended' ? 'MCP: ถูกระงับอยู่' : 'MCP: บัญชีไม่ได้รับอนุญาต';
  }
  if (event.tool === 'connect') return `MCP: เชื่อมต่อ ${event.client_name ?? 'แอป'}`;
  return `MCP: ${event.tool ?? 'unknown'}`;
}

function SessionRow({
  session,
  isCurrent,
  now,
  busy,
  onSignOut,
}: {
  session: AccessSession;
  isCurrent: boolean;
  now: number;
  busy: boolean;
  onSignOut?: () => void;
}) {
  const online = !session.signed_out_at && now - session.last_seen_at < ONLINE_WINDOW_MS;
  const status = session.signed_out_at
    ? `${session.sign_out_reason === 'logout' ? 'ออกจากระบบ' : 'ถูกสั่งออก'} ${relativeTime(session.signed_out_at, now)}`
    : online ? 'ออนไลน์อยู่' : `ค้างอยู่ · ใช้ล่าสุด ${relativeTime(session.last_seen_at, now)}`;

  return (
    <div className="access-row">
      <span className="access-row-icon"><DeviceIcon type={session.device_type} /></span>
      <div className="access-row-main">
        <div className="access-row-title">
          {session.device}
          {isCurrent && <span className="access-pill access-pill-blue">เครื่องนี้</span>}
        </div>
        <div className="access-row-sub">
          <span className={`access-dot ${online ? 'online' : ''}`} />
          <span className={online ? 'access-online-text' : ''}>{status}</span>
          <span className="mono">IP {session.ip}</span>
          <span>ล็อกอินเมื่อ {thaiDate.format(session.signed_in_at)}</span>
        </div>
        {session.device_detail && <div className="access-row-detail">{session.device_detail}</div>}
      </div>
      {onSignOut && (
        <button className="btn btn-ghost btn-sm access-row-action" onClick={onSignOut} disabled={busy}>
          ⇥ ออกจากระบบ
        </button>
      )}
    </div>
  );
}

export function AccessLogPanel() {
  const queryClient = useQueryClient();
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [showEnded, setShowEnded] = useState(false);
  const [filter, setFilter] = useState<EventFilter>('all');
  const [search, setSearch] = useState('');
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setCurrentSessionId(currentAccessSessionId());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const overview = useQuery({
    queryKey: QUERY_KEY,
    queryFn: fetchAccessOverview,
    refetchInterval: 60_000,
    staleTime: 15_000,
  });

  const action = useMutation({
    mutationFn: ({ name, target }: { name: Parameters<typeof runAccessAction>[0]; target?: string }) => runAccessAction(name, target),
    onMutate: () => setActionError(null),
    onSuccess: async (_data, variables) => {
      if (variables.name === 'revoke-all' || (variables.name === 'revoke-session' && variables.target === currentSessionId)) {
        await logoutFirebase();
        return;
      }
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (error) => setActionError(error instanceof Error ? error.message : 'ดำเนินการไม่สำเร็จ'),
  });

  const data = overview.data;
  const activeSessions = useMemo(() => (data?.sessions ?? []).filter((session) => !session.signed_out_at), [data]);
  const endedSessions = useMemo(() => (data?.sessions ?? []).filter((session) => session.signed_out_at), [data]);
  const onlineCount = activeSessions.filter((session) => now - session.last_seen_at < ONLINE_WINDOW_MS).length;

  const filteredEvents = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.events ?? []).filter((event) => {
      if (filter === 'web' && (event.kind !== 'web' || event.status !== 'success')) return false;
      if (filter === 'mcp' && (event.kind !== 'mcp' || event.status !== 'success')) return false;
      if (filter === 'denied' && event.status !== 'denied') return false;
      if (!term) return true;
      return [eventTitle(event), event.ip, event.device, event.device_detail ?? '', event.email, event.args ?? '', event.client_name ?? '']
        .some((value) => value.toLowerCase().includes(term));
    });
  }, [data, filter, search]);

  const signOutDevice = (session: AccessSession) => {
    const isCurrent = session.id === currentSessionId;
    const message = isCurrent
      ? 'ออกจากระบบเครื่องนี้?'
      : `สั่งออกจากระบบ ${session.device} (${session.ip})?\n\nเครื่องนั้นจะออกจากระบบเมื่อเปิดเว็บหรือภายใน 3 นาทีถ้าเปิดค้างอยู่`;
    if (confirm(message)) action.mutate({ name: 'revoke-session', target: session.id });
  };

  const signOutAll = () => {
    if (confirm('ออกจากระบบทุกอุปกรณ์ รวมถึงเครื่องนี้?\n\nทุกเครื่องต้องล็อกอินด้วย Google ใหม่')) {
      action.mutate({ name: 'revoke-all' });
    }
  };

  const toggleMcp = () => {
    if (!data) return;
    if (data.mcp.suspended) {
      if (confirm('เปิดใช้ MCP อีกครั้ง?\n\nแอป AI ต้องกดเชื่อมต่อ (Connect) ใหม่')) action.mutate({ name: 'mcp-resume' });
    } else if (confirm('ระงับ MCP?\n\nทุกแอป (ChatGPT / Claude) จะถูกตัดการเชื่อมต่อทันที และเชื่อมต่อใหม่ไม่ได้จนกว่าจะเปิดอีกครั้ง')) {
      action.mutate({ name: 'mcp-suspend' });
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div className="panel-title">◉ บันทึกการเข้าถึง</div>
        <button className="btn btn-ghost btn-sm" onClick={() => void overview.refetch()} disabled={overview.isFetching}>
          {overview.isFetching ? 'กำลังโหลด...' : '↻ รีเฟรช'}
        </button>
      </div>
      <div className="panel-body">
        <p className="access-intro">
          สถานะการล็อกอินตอนนี้และประวัติการเข้าใช้งานเว็บและ MCP พร้อม IP และอุปกรณ์ · เก็บประวัติไว้ {data?.retention_days ?? 90} วัน
        </p>

        {overview.isError && (
          <div className="operation-message operation-error">⚠ {(overview.error as Error).message}</div>
        )}
        {actionError && <div className="operation-message operation-error">⚠ {actionError}</div>}
        {overview.isLoading && <div className="access-empty">กำลังโหลดบันทึกการเข้าถึง...</div>}

        {data && (
          <>
            <div className="access-top-grid">
              <section className="access-card">
                <div className="access-card-head">
                  <div>
                    <div className="access-card-title">เว็บ: อุปกรณ์ที่ล็อกอินอยู่</div>
                    <div className="access-card-sub">
                      {activeSessions.length} อุปกรณ์ · ออนไลน์ {onlineCount} · ออนไลน์ = ใช้งานภายใน 10 นาทีที่ผ่านมา
                    </div>
                  </div>
                  <button className="btn btn-danger btn-sm" onClick={signOutAll} disabled={action.isPending}>
                    ออกจากระบบทุกอุปกรณ์
                  </button>
                </div>
                {activeSessions.length === 0 && <div className="access-empty">ยังไม่มีข้อมูลอุปกรณ์</div>}
                {activeSessions.map((session) => (
                  <SessionRow
                    key={session.id}
                    session={session}
                    isCurrent={session.id === currentSessionId}
                    now={now}
                    busy={action.isPending}
                    onSignOut={() => signOutDevice(session)}
                  />
                ))}
                {endedSessions.length > 0 && (
                  <button className="access-link" onClick={() => setShowEnded((value) => !value)}>
                    ⟲ {showEnded ? 'ซ่อน' : 'ดู'}อุปกรณ์ที่ออกจากระบบแล้ว ({endedSessions.length})
                  </button>
                )}
                {showEnded && endedSessions.map((session) => (
                  <SessionRow key={session.id} session={session} isCurrent={false} now={now} busy={false} />
                ))}
              </section>

              <section className="access-card">
                <div className="access-card-head">
                  <div>
                    <div className="access-card-title">MCP: ChatGPT / Claude</div>
                    <div className={`access-card-sub ${data.mcp.suspended ? 'access-red' : 'access-online-text'}`}>
                      <span className={`access-dot ${data.mcp.suspended ? 'denied' : 'online'}`} />
                      {data.mcp.suspended ? 'ระงับอยู่' : 'เปิดใช้งานอยู่'}
                    </div>
                  </div>
                  <button
                    className={`btn btn-sm ${data.mcp.suspended ? 'btn-secondary' : 'btn-danger'}`}
                    onClick={toggleMcp}
                    disabled={action.isPending}
                  >
                    {data.mcp.suspended ? '▶ เปิดใช้ MCP' : '⏻ ระงับ MCP'}
                  </button>
                </div>
                <div className="access-kv">
                  ใช้ล่าสุด: {data.mcp.last_used_at
                    ? <>{relativeTime(data.mcp.last_used_at, now)} จาก <span className="mono">{data.mcp.last_ip ?? '-'}</span></>
                    : 'ยังไม่เคยใช้'}
                </div>
                <div className="access-kv-label">แอปที่เคยเชื่อมต่อ</div>
                {data.mcp.apps.length === 0 && <div className="access-kv">ยังไม่มี</div>}
                {data.mcp.apps.map((app) => (
                  <div key={app.client_id} className="access-kv">
                    {app.name} <span className="access-muted">· ใช้ล่าสุด {relativeTime(app.last_used_at, now)}</span>
                  </div>
                ))}
                <p className="access-note">
                  การระงับจะลบสิทธิ์ (token) ของทุกแอปทันที และไม่ให้เชื่อมต่อใหม่จนกว่าจะกดเปิดใช้ MCP
                  เมื่อเปิดอีกครั้ง ต้องกดเชื่อมต่อ (Connect) ใหม่ในแอป AI
                </p>
              </section>
            </div>

            <div className="access-stats">
              <div className="access-stat"><div className="access-stat-value blue">{data.stats.web_24h}</div><div className="access-stat-label">เข้าเว็บ (24 ชม.)</div></div>
              <div className="access-stat"><div className="access-stat-value amber">{data.stats.mcp_24h}</div><div className="access-stat-label">เรียก MCP (24 ชม.)</div></div>
              <div className="access-stat"><div className="access-stat-value red">{data.stats.denied_7d}</div><div className="access-stat-label">ถูกปฏิเสธ (7 วัน)</div></div>
              <div className="access-stat"><div className="access-stat-value green">{data.stats.ip_count}</div><div className="access-stat-label">IP ที่เข้าได้</div></div>
            </div>

            <section className="access-card">
              <div className="access-card-title" style={{ marginBottom: '6px' }}>⛉ IP และอุปกรณ์ที่เข้าได้</div>
              {data.ips.length === 0 && <div className="access-empty">ยังไม่มีข้อมูล</div>}
              {data.ips.map((entry) => (
                <div key={`${entry.ip}|${entry.device}`} className="access-row">
                  <span className="access-row-icon"><DeviceIcon type={entry.device_type} /></span>
                  <div className="access-row-main">
                    <div className="access-row-title">{entry.device}</div>
                    <div className="access-row-sub mono">IP {entry.ip}</div>
                    {entry.device_detail && <div className="access-row-detail">{entry.device_detail}</div>}
                  </div>
                  <div className="access-row-meta">
                    <div>
                      {[entry.web_count ? `เว็บ · ${entry.web_count} ครั้ง` : '', entry.mcp_count ? `MCP · ${entry.mcp_count} ครั้ง` : '']
                        .filter(Boolean).join(' · ')}
                    </div>
                    <div>ล่าสุด {relativeTime(entry.last_at, now)}</div>
                  </div>
                </div>
              ))}
            </section>

            <div className="access-toolbar">
              <div className="access-chips">
                {([['all', 'ทั้งหมด'], ['web', 'เว็บ'], ['mcp', 'MCP'], ['denied', 'ถูกปฏิเสธ']] as const).map(([key, label]) => (
                  <button
                    key={key}
                    className={`filter-chip ${filter === key ? 'active' : ''}`}
                    onClick={() => { setFilter(key); setVisible(PAGE_SIZE); }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <input
                className="form-input access-search"
                type="search"
                placeholder="ค้นหา IP, อุปกรณ์, บัญชี, เครื่องมือ..."
                value={search}
                onChange={(event) => { setSearch(event.target.value); setVisible(PAGE_SIZE); }}
              />
            </div>

            <div className="access-events">
              {filteredEvents.length === 0 && <div className="access-empty">ไม่มีรายการ</div>}
              {filteredEvents.slice(0, visible).map((event) => (
                <div key={event.id} className={`access-event ${event.status === 'denied' ? 'denied' : ''}`}>
                  <span className={`access-event-icon ${event.kind}`}>
                    {event.kind === 'web' ? '◍' : '⏚'}
                  </span>
                  <div className="access-row-main">
                    <div className="access-row-title">
                      {eventTitle(event)}
                      <span className={`access-pill ${event.status === 'denied' ? 'access-pill-red' : 'access-pill-green'}`}>
                        {event.status === 'denied' ? 'ถูกปฏิเสธ' : 'สำเร็จ'}
                      </span>
                    </div>
                    <div className="access-row-sub">
                      <span className="mono">IP {event.ip}</span>
                      <span>{event.kind === 'mcp' ? event.client_name ?? event.device : event.device}</span>
                      <span>{event.email}</span>
                    </div>
                    {event.device_detail && <div className="access-row-detail">{event.device_detail}</div>}
                    {event.args && <div className="access-args mono">{event.args}</div>}
                  </div>
                  <div className="access-row-meta" title={thaiDate.format(event.at)}>{relativeTime(event.at, now)}</div>
                </div>
              ))}
              {filteredEvents.length > visible && (
                <button className="btn btn-ghost btn-sm" onClick={() => setVisible((value) => value + PAGE_SIZE)}>
                  แสดงเพิ่ม ({filteredEvents.length - visible} รายการ)
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
