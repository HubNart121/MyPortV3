# สถานะงาน MCP server

อัปเดตล่าสุด: 2026-10-25

**สรุป:** deploy สำเร็จแล้ว (2026-10-25) `https://myport-v2.web.app/mcp` ใช้งานได้ รอเพิ่ม connector ใน claude.ai / ChatGPT แล้วทดสอบกับข้อมูลจริง

ตรวจหลัง deploy: `/.well-known/oauth-authorization-server` และ `/.well-known/oauth-protected-resource/mcp` ตอบ JSON 200,
`/mcp` ที่ไม่มี token ตอบ 401 พร้อม `WWW-Authenticate` ชี้ไปที่ resource metadata

## ข้อตกลงที่เลือกแล้ว

- อ่านอย่างเดียว ไม่มีเครื่องมือเพิ่ม แก้ไข หรือลบ
- ยังไม่ทำการ์ดในแชต (MCP App) ตอบเป็นข้อความ/ตารางก่อน
- ใช้รูปแบบเดียวกับ Cal-Import Pro: Cloud Function `mcp` (asia-southeast1) อยู่หลัง Firebase Hosting `myport-v2.web.app` และใช้ OAuth + Google login
- อีเมลที่ใช้ได้ชุดเดียวกับเว็บแอป: sl@brt.co.th, asiametalnart@gmail.com, iphonenart@gmail.com แต่ละบัญชีเห็นเฉพาะพอร์ตของตัวเอง

## เสร็จแล้ว

- [x] โค้ด `mcp-server/` มีเครื่องมือ 9 ตัว ดู [README.md](README.md)
- [x] test ผ่าน (2026-10-25): `npm test` 8/8, `npm run test:e2e` 9/9
- [x] `firebase.json` ที่ root: hosting rewrites, functions codebase `mcp` + predeploy sync สูตร, App Hosting ignore `mcp-server`
- [x] `GOOGLE_CLIENT_ID` อยู่ใน `mcp-server/.env`
- [x] เพิ่ม redirect URI `https://myport-v2.web.app/oauth/google/callback` ใน Web client (auto created by Google Service) แล้ว
- [x] สร้าง client secret ใหม่ (`****JrQS`, 2026-10-25) และใส่ Secret Manager `GOOGLE_CLIENT_SECRET` version 1 แล้ว
- [x] deploy ครั้งแรกทำส่วนเหล่านี้สำเร็จ: เปิด API ที่ต้องใช้ อัปโหลดโค้ด และให้สิทธิ์อ่าน secret แก่ compute service account
- [x] ตั้ง Artifact Registry cleanup policy แล้ว: ลบ container images ที่เก่ากว่า 1 วันอัตโนมัติ
- [x] ให้ `475055363019-compute@developer.gserviceaccount.com` 4 บทบาทใน IAM แล้ว: Cloud Build Service Account,
  Cloud Datastore User, Firebase Authentication Viewer, Logs Writer (นโยบายองค์กรไม่ให้สิทธิ์ default อัตโนมัติ build จึงพังก่อนหน้านี้)
- [x] deploy `functions:mcp,hosting` สำเร็จ (2026-10-25) Cloud Run URL: https://mcp-uxxcg5wsmq-as.a.run.app
- [x] Cloud Run `mcp` > Security > **Allow public access** แล้ว (ก่อนตั้งค่านี้ทุก URL ตอบ 403) deploy ครั้งต่อไปค่ายังอยู่
- [x] สร้าง `.mcp.json` ที่ root สำหรับ Claude Code แล้ว

## ขั้นต่อไป

1. เพิ่ม connector ด้วย URL `https://myport-v2.web.app/mcp`
   - claude.ai: https://claude.ai/settings/connectors > Add custom connector
   - ChatGPT: Settings > Apps & Connectors > Advanced settings > Developer mode > Create (OAuth)
   - Claude Code: เปิด session ใหม่ในโฟลเดอร์นี้ อนุมัติ server `my-port` แล้ว `/mcp` > Authenticate
2. ลองถามจริง เช่น "สรุปพอร์ต Private" และ "ปีนี้ได้ปันผลเท่าไหร่" แล้วเทียบตัวเลขกับหน้า Dashboard
3. (แนะนำ) ตั้ง Firestore TTL บน field `expiresAt` ของ `mcpAuthRequests`, `mcpCodes`, `mcpTokens`
4. commit งานทั้งหมด (ยังไม่ได้ commit)

deploy รอบหน้า (ที่ root ของโปรเจกต์):
```bash
firebase deploy --only functions:mcp,hosting --project myport-v2
```

## ข้อควรระวัง

- **ห้ามลบหรือ Disable client secret ตัวเดิม `****Oabu`** (2026-07-29) เพราะ Firebase Authentication ของเว็บแอปใช้อยู่
- ใส่ `--only` ทุกครั้งที่ deploy ถ้าไม่ใส่ คำสั่งจะ deploy App Hosting และ rules ไปด้วย
- ห้ามแก้ไฟล์ใน `src/shared/` เอง ไฟล์เหล่านี้สร้างจาก `lib/*.ts` ด้วย `scripts/mcp/sync-shared.mjs`

## เรื่องค้างที่ต้องให้ผู้ใช้ตัดสิน

- หน้า Portfolio แสดงหุ้น Plan-buy/Choice ที่ยังไม่เคยซื้อเป็น "Sold Off" เพราะ `resolveAutomaticStockStatus()` ใน `lib/calculations.ts`
  MCP แสดงตามเว็บแอป ถ้าจะแก้ ต้องแก้ที่ `lib/calculations.ts` แล้วรัน sync ใหม่
