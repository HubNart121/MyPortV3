// บันทึกการเข้าถึงผ่าน MCP ลง accessLogs/{uid} รูปแบบเดียวกับ lib/security/access-log-admin.ts ของเว็บแอป
// (หน้า Backup / Restore > บันทึกการเข้าถึง แสดงผล และสั่งระงับ MCP ได้)
const DENIED_DOC = '_denied';
const MAX_ARGS = 500;

export function createAccessLog(db) {
  const root = uid => db.collection('accessLogs').doc(uid);
  const base = ({ ip, email }) => ({
    at: Date.now(), ip: ip || 'unknown', device: 'MCP client', device_type: 'server', email: email || '',
    tool: null, args: null, client_name: null, detail: null
  });
  // บันทึกไม่สำเร็จต้องไม่ทำให้คำขอ MCP ล้ม
  const safe = async (label, task) => {
    try { await task(); } catch (e) { console.warn(`access log ${label} failed`, e?.message); }
  };

  return {
    async isSuspended(uid) {
      if (!uid) return false;
      const s = await root(uid).get();
      return s.exists && s.data().mcp_suspended === true;
    },

    toolCall({ uid, email, ip, clientId, clientName, tool, args }) {
      return safe('tool call', async () => {
        const now = Date.now();
        let argsText = args && Object.keys(args).length ? JSON.stringify(args) : null;
        if (argsText && argsText.length > MAX_ARGS) argsText = `${argsText.slice(0, MAX_ARGS)}…`;
        await Promise.all([
          root(uid).collection('events').add({
            ...base({ ip, email }), kind: 'mcp', status: 'success', tool, args: argsText, client_name: clientName || null
          }),
          root(uid).set({
            email, mcp_last_used_at: now, mcp_last_ip: ip || null,
            mcp_apps: { [clientId]: { name: clientName || 'MCP client', last_used_at: now } }
          }, { merge: true })
        ]);
      });
    },

    connected({ uid, email, ip, clientId, clientName }) {
      return safe('connect', async () => {
        const now = Date.now();
        await Promise.all([
          root(uid).collection('events').add({
            ...base({ ip, email }), kind: 'mcp', status: 'success', tool: 'connect', client_name: clientName || null, detail: 'connected'
          }),
          root(uid).set({ email, mcp_apps: { [clientId]: { name: clientName || 'MCP client', last_used_at: now } } }, { merge: true })
        ]);
      });
    },

    // ไม่รู้ uid (อีเมลไม่อยู่ในรายชื่อ) หรือบัญชีถูกระงับ MCP: เก็บรวมใน accessLogs/_denied
    denied({ email, ip, clientName, reason }) {
      return safe('denied', () => root(DENIED_DOC).collection('events').add({
        ...base({ ip, email }), kind: 'mcp', status: 'denied', client_name: clientName || null, detail: reason
      }));
    }
  };
}
