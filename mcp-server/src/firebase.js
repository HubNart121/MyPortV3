// Cloud Function "mcp" (2nd gen) Firebase Hosting ส่งเส้นทางของ MCP/OAuth มาที่นี่ (ดู firebase.json ที่ root)
import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { createProductionApp } from './index.js';

// ตั้งค่าด้วย: firebase functions:secrets:set GOOGLE_CLIENT_SECRET
const googleClientSecret = defineSecret('GOOGLE_CLIENT_SECRET');

let app;   // สร้างครั้งแรกที่มีคำขอ เพราะ secret อ่านได้เฉพาะตอนรัน
// ต้องเรียกได้จากภายนอก (claude.ai / ChatGPT) การเข้าถึงข้อมูลจริงป้องกันด้วย OAuth ของเซิร์ฟเวอร์เอง
// ถ้านโยบายองค์กรไม่ให้เปิดสาธารณะตอน deploy ให้ปิด invoker IAM check ของ Cloud Run แทน ดู mcp-server/README.md
export const mcp = onRequest(
  { region: 'asia-southeast1', secrets: [googleClientSecret], memory: '512MiB', timeoutSeconds: 60, maxInstances: 3 },
  (req, res) => {
    app ??= createProductionApp(process.env).app;
    return app(req, res);
  }
);
