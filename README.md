# MyPortV3

This is a [Next.js](https://nextjs.org) project for managing stock portfolios.

## Getting Started

First, run the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## MyPort Docker Standby

Docker Standby เป็นแอปสำรองที่แยกจาก Firebase Production โดยสมบูรณ์ ใช้ PostgreSQL และ Local File Volume เปิดได้ทันทีโดยไม่ใช้ Google Login และรับการเชื่อมต่อเฉพาะเครื่องนี้ที่ `http://localhost:3020`

- ไม่มีการ Sync หรือดึงข้อมูลจาก Firebase อัตโนมัติ
- Firebase environment และ credential ไม่ถูกนำเข้า Docker image
- ข้อมูลจาก Firebase จะเข้ามาเฉพาะเมื่อผู้ใช้เลือก Backup JSON มา Restore เอง
- Activity Log ของ Standby ถูกเก็บแยกและไม่รวมใน Backup JSON

### ติดตั้ง Standby ครั้งแรก

1. เปิด Docker Desktop และรอจน Docker Engine พร้อมใช้งาน
2. เปิด PowerShell ในโฟลเดอร์โปรเจกต์
3. Build และเปิด Standby ด้วยฐานข้อมูลปัจจุบันของ Docker volume หากยังไม่มี volume ระบบจะเริ่มด้วยฐานข้อมูลว่าง:

```powershell
.\scripts\offline\Install-MyPort-Offline.ps1
```

หากต้องการ Restore Backup JSON v4-v7 ระหว่างติดตั้ง สามารถระบุไฟล์เองได้ โดยสคริปต์จะไม่ดาวน์โหลดไฟล์หรือเชื่อม Firebase เพิ่มเติม:

```powershell
.\scripts\offline\Install-MyPort-Offline.ps1 -BackupJson "C:\path\my-port-v2-backup-latest.json"
```

หรือเปิดหน้า **Backup / Restore** แล้วเลือกไฟล์ Backup v7 ภายหลังก็ได้ ระบบจะตรวจ schema, จำนวนข้อมูล และ checksum ก่อนขอคำยืนยัน และ Restore ข้อมูลทั้ง 8 หมวดใน PostgreSQL transaction เดียว

### เปิด หยุด และสำรองข้อมูล

```powershell
.\scripts\offline\Start-MyPort-Offline.ps1
.\scripts\offline\Stop-MyPort-Offline.ps1
.\scripts\offline\Backup-MyPort-Offline.ps1
.\scripts\offline\Test-MyPort-Standby.ps1
```

- การ Stop ไม่ลบข้อมูลหรือ Docker volumes
- Backup ZIP มี `backup-v7.json`, PostgreSQL dump, ไฟล์จริงจาก upload volume, manifest และ SHA-256 checksum
- ห้ามใช้ `docker compose down -v` เพราะ `-v` จะลบฐานข้อมูลและไฟล์ของ Standby

### กู้คืนจาก Offline Backup ZIP

```powershell
.\scripts\offline\Restore-MyPort-Offline.ps1 -BackupZip "C:\path\my-port-offline-yyyyMMdd-HHmmss.zip" -Confirm RESTORE
```

สคริปต์รองรับชุด Backup v4-v7 ตรวจ SHA-256 ทุกไฟล์ ทดลองกู้ PostgreSQL ลง volume ชั่วคราว และสร้าง Backup ฉุกเฉินก่อนแทนที่ฐานข้อมูลกับไฟล์หลัก

หากต้องการตรวจ ZIP และทดลองกู้ลง volume ชั่วคราวโดยไม่เปลี่ยนข้อมูลหลัก ให้เพิ่ม `-ValidateOnly`

### ไฟล์แนบและข้อจำกัด

- ไฟล์ที่อัปโหลดผ่าน Standby ถูกเก็บใน Docker volume และรวมอยู่ใน Offline Backup ZIP
- Backup JSON จาก Firebase มีเฉพาะ metadata และ URL ไม่ได้ฝังไฟล์ไบนารี หาก Firebase Storage ใช้งานไม่ได้ URL เดิมอาจเปิดไม่ได้จนกว่าจะอัปโหลดไฟล์เข้า Standby ใหม่
- Standby ไม่ใช่ replica และไม่มี scheduled sync ควรดาวน์โหลด Backup JSON ล่าสุดจาก Firebase เป็นระยะขณะที่ระบบ Production ยังใช้งานได้
- หลัง Build สำเร็จ แอปทำงานได้โดยไม่ใช้อินเทอร์เน็ต แต่ Docker Desktop ต้องเปิดอยู่
- ขั้นตอน Standby ไม่แก้ไขหรือลบข้อมูล Firebase Production

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

## Deploy to Google Firebase

The application supports two data modes:

- Local development without Firebase variables uses the existing Supabase/PostgreSQL service.
- When Firebase variables are present, the app uses Firebase Authentication and
  Cloud Firestore. Cloud Storage is used for direct binary uploads when a bucket
  has been provisioned.

> The `myport-v2` Firebase project is on the Blaze plan with a THB 300 monthly
> budget alert. The production backend is deployed in Singapore at
> `https://my-port-v2--myport-v2.asia-southeast1.hosted.app`.

### 1. Create Firebase services

In the Firebase console:

1. Create a Firebase project and a Web app.
2. Enable Authentication providers: Google and/or Email/Password.
3. Create a Cloud Firestore database.
4. Create a Cloud Storage bucket (Blaze).
5. Create an App Hosting backend with backend ID `my-port-v2` (Blaze).

### 2. Configure App Hosting variables

Add all `NEXT_PUBLIC_FIREBASE_*` variables listed in `.env.example` to the App
Hosting backend. They must be available at both build time and runtime.

For local Docker development, put the values in `.env.local` and start with
`docker compose -f docker-compose.dev.yml up -d`. The development compose file
loads `.env.local` after `.env`, so the Firebase values take precedence.

### 3. Deploy rules and application

```bash
npx firebase-tools login
npx firebase-tools use --add
npx firebase-tools deploy --only firestore:rules,storage
npx firebase-tools deploy --only apphosting:my-port-v2
```

### 4. Backup and Restore portfolio data

Open **Backup / Restore** to download a JSON snapshot of the current account or
restore a JSON backup. Restore validates the file, shows counts for all seven
categories, creates a server-side recovery snapshot, replaces the current
account data, and verifies the stored counts. If verification fails, the server
automatically restores the previous snapshot.

Backup JSON v7 includes `expected_dividend_per_year`, country, platform trade,
bank accounts, category counts, and a content checksum. It remains compatible with
older v4-v6 files and intentionally excludes Activity Log so a portfolio
restore cannot erase the audit trail.

Restore is JSON-only, requires an authorized Firebase account and a final
confirmation dialog after pressing `RESTORE FILE`, and accepts files up to 5 MB. Uploaded file
records contain metadata and links only; binary files are not embedded in JSON.

Firestore and Storage rules keep each user's data under their authenticated UID.

### 5. Connect Claude and ChatGPT (MCP)

`mcp-server/` is a read-only MCP server that lets claude.ai, Claude Code and
ChatGPT read the signed-in user's portfolio at `https://myport-v2.web.app/mcp`.
It runs as the Cloud Function `mcp` behind Firebase Hosting and signs users in
with Google OAuth, limited to the same allowed emails as the web app. Setup,
connection steps and tests are in [mcp-server/README.md](mcp-server/README.md).

```bash
npx firebase-tools deploy --only functions:mcp,hosting
```

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.
