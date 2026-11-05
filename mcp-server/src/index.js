// My Port MCP server (Streamable HTTP + OAuth) สำหรับเชื่อมกับ claude.ai และ ChatGPT แบบอ่านอย่างเดียว
// deploy เป็น Cloud Function ผ่าน src/firebase.js หรือรันบนเครื่องด้วย npm start
import { pathToFileURL } from 'node:url';
import express from 'express';
import cors from 'cors';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { createOAuthProvider, googleLogin, RATE_LIMIT } from './oauth.js';
import { createStore } from './store.js';
import { createAccessLog } from './access-log.js';
import { buildMcpServer } from './tools.js';

const list = v => String(v || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

// project id ของ Firebase (บน Cloud Functions มีให้ใน GCLOUD_PROJECT / FIREBASE_CONFIG)
function projectIdOf(env) {
  if (env.GCLOUD_PROJECT) return env.GCLOUD_PROJECT;
  try { return JSON.parse(env.FIREBASE_CONFIG || '{}').projectId || ''; } catch { return ''; }
}

export function loadConfig(env = process.env) {
  const port = Number(env.PORT) || 8080, project = projectIdOf(env);
  // ค่าเริ่มต้น: โดเมน Firebase Hosting ของโปรเจกต์ (เว็บแอปอยู่บน App Hosting คนละโดเมน)
  const publicUrl = String(env.PUBLIC_URL || (project ? `https://${project}.web.app` : `http://localhost:${port}`)).replace(/\/+$/, '');
  const config = {
    port,
    publicUrl,
    // ต้องตรงกับ ALLOWED_GOOGLE_EMAIL ใน apphosting.yaml และรายชื่ออีเมลใน firestore.rules
    allowedEmails: list(env.ALLOWED_EMAILS),
    redirectHosts: list(env.ALLOWED_REDIRECT_HOSTS || 'claude.ai,claude.com,chatgpt.com,localhost,127.0.0.1'),
    webAppUrl: String(env.WEB_APP_URL || 'https://my-port-v2--myport-v2.asia-southeast1.hosted.app/').replace(/\/*$/, '/'),
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || ''
  };
  if (!config.allowedEmails.length) throw new Error('ALLOWED_EMAILS is empty');
  return config;
}

export function createApp({ db, auth, config, google }) {
  const app = express();
  app.set('trust proxy', 1);                       // อยู่หลัง Firebase Hosting / Google front end (ใช้กับ rate limit)
  app.disable('x-powered-by');

  const accessLog = createAccessLog(db);
  const clientNames = new Map();   // client_id -> ชื่อแอป (อ่าน mcpClients ครั้งเดียวต่อ instance)
  const { provider, routes } = createOAuthProvider({
    db, config, google, accessLog, resolveUid: async email => (await auth.getUserByEmail(email)).uid
  });
  const store = createStore(db);
  const mcpUrl = new URL('/mcp', config.publicUrl);

  app.use(mcpAuthRouter({
    provider, issuerUrl: new URL(config.publicUrl), resourceServerUrl: mcpUrl, resourceName: 'My Port',
    authorizationOptions: { rateLimit: RATE_LIMIT }, tokenOptions: { rateLimit: RATE_LIMIT }, revocationOptions: { rateLimit: RATE_LIMIT },
    clientRegistrationOptions: { clientSecretExpirySeconds: 0, rateLimit: RATE_LIMIT }   // secret ไม่หมดอายุ ไม่ให้ connector หลุดทุก 30 วัน
  }));
  app.use('/oauth', routes);

  app.use('/mcp', cors({ exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'Mcp-Protocol-Version'] }));
  app.post('/mcp',
    requireBearerAuth({ verifier: provider, resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl) }),
    express.json({ limit: '1mb' }),
    async (req, res) => {
      // stateless: สร้าง server ใหม่ทุกคำขอ ขยายหลาย instance ได้โดยไม่ต้องจำ session
      const { uid, email } = req.auth.extra;
      const calls = (Array.isArray(req.body) ? req.body : [req.body]).filter(m => m?.method === 'tools/call');
      if (calls.length) {
        const clientId = req.auth.clientId;
        if (!clientNames.has(clientId)) {
          const client = await provider.clientsStore.getClient(clientId).catch(() => undefined);
          clientNames.set(clientId, client?.client_name || 'MCP client');
        }
        await Promise.all(calls.map(m => accessLog.toolCall({
          uid, email, ip: req.ip, clientId, clientName: clientNames.get(clientId),
          tool: String(m.params?.name || 'unknown'), args: m.params?.arguments
        })));
      }
      const server = buildMcpServer({ store, uid, config });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => { transport.close(); server.close(); });
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch (e) {
        console.error('mcp request failed', e);
        if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
      }
    });
  app.all('/mcp', (req, res) => res.status(405).set('Allow', 'POST')
    .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null }));

  app.get('/', (req, res) => res.type('text/plain').send(`My Port MCP server\nMCP endpoint: ${mcpUrl.href}\n`));
  return app;
}

// ใช้ Firestore/Auth จริงของโปรเจกต์ และ Google login จริง (Cloud Functions และ npm start)
export function createProductionApp(env = process.env) {
  const config = loadConfig(env);
  if (!config.googleClientId || !config.googleClientSecret) {
    throw new Error('ต้องตั้งค่า GOOGLE_CLIENT_ID และ GOOGLE_CLIENT_SECRET (ดู mcp-server/README.md)');
  }
  const fbApp = initializeApp(env.FIREBASE_PROJECT_ID ? { projectId: env.FIREBASE_PROJECT_ID } : undefined);
  const db = getFirestore(fbApp);
  db.settings({ ignoreUndefinedProperties: true });
  const google = googleLogin({
    clientId: config.googleClientId, clientSecret: config.googleClientSecret,
    redirectUri: new URL('/oauth/google/callback', config.publicUrl).href
  });
  return { app: createApp({ db, auth: getAuth(fbApp), config, google }), config };
}

// รันบนเครื่อง: npm start
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const { app, config } = createProductionApp();
    app.listen(config.port, () => console.log(`My Port MCP server on :${config.port}, public URL ${config.publicUrl}`));
  } catch (e) { console.error(e.message); process.exit(1); }
}
