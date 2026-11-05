import { z } from 'zod';
import {
  accessOverview,
  endWebSession,
  recordDeniedWebLogin,
  requestClient,
  revokeAllWebSessions,
  setMcpSuspended,
  touchWebSession,
} from '@/lib/security/access-log-admin';
import { requireAuthorizedUser, verifiedUnauthorizedEmail } from '@/lib/security/authorization';
import { secureError, secureJson } from '@/lib/security/api-response';
import { isSecurityAccessError } from '@/lib/security/errors';
import { SecurityConfigurationError } from '@/lib/security/config';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const sessionId = z.string().regex(/^[A-Za-z0-9-]{16,64}$/);
const text = (max: number) => z.string().max(max).optional();
// ข้อมูลอุปกรณ์ที่เบราว์เซอร์รายงาน (ดู lib/access-device.ts)
const deviceSchema = z.object({
  ua: text(512),
  platform: text(32),
  platformVersion: text(32),
  model: text(64),
  architecture: text(16),
  bitness: text(8),
  mobile: z.boolean().optional(),
  brands: z.array(z.object({ brand: z.string().max(64), version: z.string().max(32) })).max(10).optional(),
  screen: text(16),
  language: text(35),
}).optional();
const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['login', 'heartbeat']), sessionId, device: deviceSchema }),
  z.object({ action: z.literal('logout'), sessionId }),
  z.object({ action: z.literal('revoke-session'), targetSessionId: sessionId }),
  z.object({ action: z.literal('denied'), device: deviceSchema }),
  z.object({ action: z.enum(['revoke-all', 'mcp-suspend', 'mcp-resume']) }),
]);

function handledError(error: unknown) {
  if (isSecurityAccessError(error)) return secureError(error.status, error.code, error.message);
  if (error instanceof SecurityConfigurationError) {
    return secureError(503, 'SECURITY_CONFIGURATION_ERROR', 'Security configuration is unavailable');
  }
  console.error('access log request failed', error);
  return secureError(500, 'ACCESS_LOG_FAILED', 'Unable to process access log request');
}

export async function GET(request: Request) {
  try {
    const user = await requireAuthorizedUser(request);
    return secureJson(await accessOverview(user.uid));
  } catch (error) {
    return handledError(error);
  }
}

export async function POST(request: Request) {
  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return secureError(400, 'INVALID_REQUEST', 'Invalid access log request');
  }

  try {
    // บัญชีที่ไม่ได้รับอนุญาตเรียกได้เฉพาะ action นี้ ก่อนเว็บจะสั่ง signOut
    if (body.action === 'denied') {
      const email = await verifiedUnauthorizedEmail(request);
      if (email) await recordDeniedWebLogin(email, requestClient(request, body.device));
      return secureJson({ ok: true });
    }

    const user = await requireAuthorizedUser(request);
    switch (body.action) {
      case 'login':
      case 'heartbeat':
        return secureJson(await touchWebSession({
          uid: user.uid,
          email: user.email,
          sessionId: body.sessionId,
          authTimeMs: user.authTimeMs,
          isLogin: body.action === 'login',
          client: requestClient(request, body.device),
        }));
      case 'logout':
        await endWebSession(user.uid, body.sessionId, 'logout');
        return secureJson({ ok: true });
      case 'revoke-session':
        return secureJson({ ok: await endWebSession(user.uid, body.targetSessionId, 'revoked') });
      case 'revoke-all':
        return secureJson({ ok: true, count: await revokeAllWebSessions(user.uid) });
      case 'mcp-suspend':
      case 'mcp-resume':
        return secureJson({
          ok: true,
          revoked_tokens: await setMcpSuspended(user.uid, user.email, body.action === 'mcp-suspend'),
        });
    }
  } catch (error) {
    return handledError(error);
  }
}
