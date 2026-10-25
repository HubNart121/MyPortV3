const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1']);

function normalizedPort(url: URL): string {
  if (url.port) return url.port;
  if (url.protocol === 'http:') return '80';
  if (url.protocol === 'https:') return '443';
  return '';
}

export function isAllowedOfflineOrigin(origin: string | null, expectedOrigin: string): boolean {
  if (!origin) return false;

  try {
    const actual = new URL(origin);
    const expected = new URL(expectedOrigin);
    const exactOrigin = actual.origin === expected.origin;
    const loopbackAlias = LOOPBACK_HOSTNAMES.has(actual.hostname)
      && LOOPBACK_HOSTNAMES.has(expected.hostname)
      && actual.protocol === expected.protocol
      && normalizedPort(actual) === normalizedPort(expected);

    return exactOrigin || loopbackAlias;
  } catch {
    return false;
  }
}
