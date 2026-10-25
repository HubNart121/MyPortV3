# My Port MCP server

เซิร์ฟเวอร์ MCP ที่ทำให้ AI (claude.ai, Claude Desktop/มือถือ และ ChatGPT) อ่านข้อมูลพอร์ตหุ้นใน My Port ได้
ใช้ Firestore ชุดเดียวกับเว็บแอป **อ่านอย่างเดียว** AI เพิ่ม แก้ไข หรือลบข้อมูลไม่ได้

## ภาพรวม

```
claude.ai / ChatGPT ──HTTPS──▶ https://myport-v2.web.app/mcp
                                   │ Firebase Hosting ส่งต่อ
                                   ▼
                               Cloud Function "mcp" (asia-southeast1) ──Admin SDK──▶ Firestore users/{uid}/...
                                   │                                               (ข้อมูลเดียวกับเว็บแอปบน App Hosting)
                                   └── เข้าสู่ระบบ OAuth ──▶ Google (ตรวจอีเมลตาม ALLOWED_EMAILS)
```

- **การเข้าถึง**: ตอนเชื่อมต่อครั้งแรกจะมีหน้าขออนุญาต แล้วให้เข้าสู่ระบบด้วย Google
  ใช้ได้เฉพาะอีเมลใน `ALLOWED_EMAILS` (ชุดเดียวกับเว็บแอป) แต่ละบัญชีเห็นเฉพาะพอร์ตของตัวเอง
- **อ่านอย่างเดียว**: ทุกเครื่องมือมี `readOnlyHint` ไม่มีโค้ดเขียนข้อมูลพอร์ต (เขียนเฉพาะ token ของ OAuth ใน collection `mcp*`)
- **ตัวเลขตรงกับเว็บแอป**: `src/shared/` สร้างจาก `lib/calculations.ts`, `lib/types.ts` และ `lib/stock-country.ts`
  ด้วย `scripts/mcp/sync-shared.mjs` ซึ่งรันอัตโนมัติก่อน `firebase deploy --only functions`
  ห้ามแก้ไฟล์ใน `src/shared/` เอง ถ้าแก้สูตรในเว็บแอป ให้รัน `node scripts/mcp/sync-shared.mjs` ที่ root แล้วรัน test
- **ความเป็นส่วนตัว**: เลขบัญชีเงินฝากแสดงเฉพาะ 4 หลักท้าย

### เครื่องมือ

| เครื่องมือ | ทำอะไร |
|---|---|
| `get_options` | Port, สถานะ, ประเภทสินทรัพย์, ประเทศ, platform, กลุ่มความเสี่ยง, sector และวันที่วันนี้ |
| `get_portfolio_summary` | สรุปแบบหน้า Dashboard ทั้งพอร์ตหรือราย Port: เงินลงทุนปัจจุบัน เงินคงเหลือในพอร์ต ปันผลคาดการณ์/ได้รับจริง กำไรคาดการณ์/ทำได้จริง สถิติ WIN/LOSS สัดส่วนการลงทุน และหุ้นที่ถือมากที่สุด |
| `list_stocks` | ค้นหาและกรองหุ้น พร้อมต้นทุนเฉลี่ย กำไร และปันผล |
| `get_stock` | รายละเอียดหุ้นหนึ่งตัว รอบซื้อ (พร้อมต้นทุนเฉลี่ยหลังซื้อ) รายการขาย และเงินปันผล |
| `list_trades` | ประวัติซื้อขายทุกหุ้นแบบหน้า History พร้อมยอดรวม |
| `list_dividends` | เงินปันผลที่ได้รับ ยอดก่อน/หลังภาษี แยกรายปี |
| `list_cash` | ยอดบัญชีเงินฝาก และรายการฝาก/ถอนเข้าพอร์ต |
| `list_files` | ไฟล์ที่บันทึกไว้ |
| `list_infos` | คลังความรู้ |

ตัวอย่างสิ่งที่พิมพ์ถามได้:

- "สรุปพอร์ต Private ให้หน่อย ตอนนี้ลงทุนไปเท่าไหร่ เงินคงเหลือในพอร์ตเท่าไหร่"
- "หุ้นตัวไหนให้ปันผลคาดการณ์สูงสุด 5 อันดับ"
- "ปีนี้ได้ปันผลรวมเท่าไหร่ แยกรายเดือน/รายหุ้น"
- "ขายขาดทุนตัวไหนบ้างในปี 2026"
- "PTT ซื้อไปกี่รอบ ต้นทุนเฉลี่ยตอนนี้เท่าไหร่"

`market_value` และ `unrealized_profit` คิดจาก `current_price` ที่กรอกไว้ในเว็บแอป ไม่ใช่ราคาตลาดสด

## ติดตั้ง (ครั้งแรก)

ต้องใช้แพ็กเกจ Blaze (โปรเจกต์ `myport-v2` เป็น Blaze อยู่แล้ว)

1. **OAuth client ของ Google**: Google Cloud Console (โปรเจกต์ `myport-v2`) > APIs & Services > Credentials >
   **Web client (auto created by Google Service)** ซึ่งเป็นตัวเดียวกับที่ Firebase Authentication ใช้
   - เพิ่ม Authorized redirect URI เป็นแถวใหม่: `https://myport-v2.web.app/oauth/google/callback`
     (ต้องมี `https://myport-v2.firebaseapp.com/__/auth/handler` ของเว็บแอปอยู่ด้วยเสมอ ห้ามลบ)
   - คัดลอก Client ID ใส่ `GOOGLE_CLIENT_ID` ใน `mcp-server/.env`
2. **Client secret** ของ OAuth client เดียวกัน ตั้งเป็น secret (ไม่เก็บในไฟล์):
   ```bash
   firebase functions:secrets:set GOOGLE_CLIENT_SECRET --project myport-v2
   ```
3. **deploy** ที่ root ของโปรเจกต์ (ระบุ `--only` เสมอ ไม่ให้ deploy เว็บแอปและ rules ไปด้วย):
   ```bash
   cd mcp-server && npm install && cd ..
   firebase deploy --only functions:mcp,hosting --project myport-v2
   ```
4. ตรวจว่าใช้งานได้: เปิด `https://myport-v2.web.app/.well-known/oauth-authorization-server` ต้องเห็นข้อมูล JSON
5. บัญชีที่จะเชื่อมต่อต้องเข้าสู่ระบบเว็บแอปด้วย Google แล้วอย่างน้อยหนึ่งครั้ง

### (แนะนำ) ลบ token ที่หมดอายุอัตโนมัติ

Google Cloud Console > Firestore > **Time-to-live (TTL)** > Create policy ทำ 3 ครั้ง
ใช้ field `expiresAt` กับ collection group `mcpAuthRequests`, `mcpCodes` และ `mcpTokens`

### แก้ปัญหา

- **เชื่อมต่อแล้วขึ้น error ทันที**: ดู log ที่ Firebase Console > Functions > mcp > Logs
  ถ้าเห็น "ต้องตั้งค่า GOOGLE_CLIENT_ID" ให้ใส่ค่าใน `.env` แล้ว deploy ใหม่
- **deploy แล้ว build ไม่ผ่าน (missing permission on the build service account)** หรือ **permission denied ตอนอ่าน Firestore/ค้นหาผู้ใช้**:
  ให้เพิ่มบทบาท Cloud Build Service Account (`roles/cloudbuild.builds.builder`), Cloud Datastore User,
  Firebase Authentication Viewer และ Logs Writer ให้ service account `475055363019-compute@developer.gserviceaccount.com`
  (Google Cloud Console > IAM > Grant access)
- **deploy แจ้ง "Unable to set the invoker for the IAM policy"**: นโยบายองค์กร (Domain Restricted Sharing) ไม่ให้เพิ่ม `allUsers`
  ให้ปิด invoker IAM check ของ Cloud Run แทน: Google Cloud Console > Cloud Run > service `mcp` > Security >
  Authentication เลือก **Allow public access** (หรือ `gcloud run services update mcp --region asia-southeast1 --no-invoker-iam-check`)
  ทำครั้งเดียว deploy ครั้งต่อไปค่านี้ยังอยู่ การป้องกันจริงคือ OAuth ของเซิร์ฟเวอร์เอง
- **Google แจ้ง redirect_uri_mismatch**: redirect URI ใน OAuth client ต้องตรงกับ `https://myport-v2.web.app/oauth/google/callback` ทุกตัวอักษร
- **เชื่อมต่อได้แต่ AI บอกว่าไม่มีข้อมูล**: บัญชีที่เข้าสู่ระบบตอนเชื่อมต่อต้องเป็นบัญชีเดียวกับที่ใช้ในเว็บแอป (แต่ละบัญชีมีพอร์ตแยกกัน)

## เชื่อมต่อกับ AI

URL ที่ใช้คือ `https://myport-v2.web.app/mcp`

**claude.ai** (ต้องใช้แพ็กเกจที่เพิ่ม custom connector ได้ ถ้าเป็น Team/Enterprise ผู้ดูแลต้องเพิ่มให้)
1. Settings > Connectors > **Add custom connector**
2. ตั้งชื่อ `My Port` ใส่ URL แล้วกด Add > **Connect**
3. หน้าขออนุญาตของ My Port จะเปิดขึ้น กด **อนุญาต** แล้วเข้าสู่ระบบด้วยบัญชี Google ที่ใช้ในเว็บแอป
4. เพิ่มแล้วใช้ได้ทั้งเว็บ แอปเดสก์ท็อป และแอปมือถือของบัญชีเดียวกัน

**Claude Code**: `claude mcp add --transport http my-port https://myport-v2.web.app/mcp` แล้วพิมพ์ `/mcp` เพื่อเข้าสู่ระบบ

**ChatGPT**
1. Settings > Apps (Connectors) > Advanced settings > เปิด **Developer mode**
2. สร้าง app/connector ใหม่ ใส่ URL เดียวกัน เลือกการยืนยันตัวตนแบบ **OAuth**
3. อนุญาตและเข้าสู่ระบบด้วยบัญชี Google ที่ใช้ในเว็บแอป

(ชื่อเมนูของ claude.ai และ ChatGPT อาจเปลี่ยนไปตามเวอร์ชัน)

**ยกเลิกการเชื่อมต่อ**: ลบ connector ในแอป AI
ถ้าต้องการตัดทุกการเชื่อมต่อทันที ให้ลบ collection `mcpTokens` ใน Firestore Console

## เปลี่ยนอีเมลที่ใช้ได้

แก้ให้ตรงกัน 3 ที่ คือ `apphosting.yaml` (`ALLOWED_GOOGLE_EMAIL` และ `NEXT_PUBLIC_ALLOWED_GOOGLE_EMAIL`),
`firestore.rules` (`isAuthorizedAppUser()`) และ `mcp-server/.env` (`ALLOWED_EMAILS`) แล้ว deploy ทั้งสามส่วน
เอาอีเมลออกแล้ว token ของอีเมลนั้นจะใช้ไม่ได้ทันที

## ความปลอดภัย

- ลงทะเบียน client ได้เฉพาะ redirect ไปที่ `claude.ai`, `claude.com`, `chatgpt.com` และ localhost
  (เพิ่มได้ด้วย `ALLOWED_REDIRECT_HOSTS` ใน `.env`) กันคนสร้าง client ปลอมมาดักรับรหัส
- ทุกการเชื่อมต่อต้องผ่านหน้าขออนุญาต แล้วค่อยเข้าสู่ระบบ Google (PKCE ทั้งสองช่วง) อีเมลต้องยืนยันแล้ว
- access token อายุ 1 ชั่วโมง refresh token อายุ 30 วันและเปลี่ยนใหม่ทุกครั้งที่ใช้
- Firestore เก็บเฉพาะค่า hash ของ code และ token
- collection `mcp*` ไม่มี rule ให้เว็บแอปเข้าถึง (`firestore.rules` ปิดทุก path นอก `users/{uid}`) จึงอ่านได้เฉพาะเซิร์ฟเวอร์นี้
- ข้อมูลที่ AI อ่านจะถูกส่งไปยังผู้ให้บริการ AI ที่เชื่อมต่อ (Anthropic / OpenAI) ตามนโยบายของผู้ให้บริการนั้น

## พัฒนาและทดสอบบนเครื่อง

```bash
cd mcp-server
npm install
npm test            # ทดสอบตัวเลขเทียบกับสูตรของเว็บแอป
npm run test:e2e    # ทดสอบ OAuth + ทุกเครื่องมือกับ Firebase emulator (ต้องมี Java)
```

ทดสอบกับ AI จริงก่อน deploy ได้ด้วย [MCP Inspector](https://github.com/modelcontextprotocol/inspector) (`npx @modelcontextprotocol/inspector`)
