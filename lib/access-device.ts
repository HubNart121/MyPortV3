// แปลงข้อมูลอุปกรณ์ที่เบราว์เซอร์รายงานมา (User-Agent + User-Agent Client Hints) เป็นชื่อที่อ่านง่าย
// App Hosting อยู่หลัง CDN ซึ่งไม่ส่ง User-Agent จริงของเบราว์เซอร์ไปถึง server จึงให้เบราว์เซอร์ส่งมาเอง
// (ข้อมูลนี้เบราว์เซอร์รายงานเอง ใช้แสดงผลเพื่อแยกเครื่อง ไม่ได้ใช้ตัดสินสิทธิ์)

export type DeviceType = 'desktop' | 'mobile' | 'server';

export interface ReportedDevice {
  ua?: string;
  platform?: string;
  platformVersion?: string;
  model?: string;
  architecture?: string;
  bitness?: string;
  mobile?: boolean;
  brands?: Array<{ brand: string; version: string }>;
  screen?: string;
  language?: string;
}

export interface ParsedDevice {
  device: string;
  device_type: DeviceType;
  device_detail: string | null;
}

const clean = (value: string | undefined): string => (value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();

// ใช้แค่ 2 ส่วนแรกของเวอร์ชัน เช่น 142.0.7444.60 -> 142.0
const shortVersion = (version: string): string => version.split('.').slice(0, 2).join('.');

const UA_BROWSERS: Array<[string, RegExp]> = [
  ['LINE', /\bLine\/([\d.]+)/],
  ['Facebook', /\bFBAV\/([\d.]+)/],
  ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/],
  ['Opera', /OPR\/([\d.]+)/],
  ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
  ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
  ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
  ['Safari', /Version\/([\d.]+).*Safari\//],
];

const BRAND_NAMES: Record<string, string> = {
  'Google Chrome': 'Chrome',
  'Microsoft Edge': 'Edge',
  'Opera GX': 'Opera GX',
  'Samsung Internet': 'Samsung Internet',
};

function parseBrowser(reported: ReportedDevice, ua: string): { name: string; version: string } {
  // in-app browser (LINE / Facebook) บอกใน UA เท่านั้น
  for (const [name, pattern] of UA_BROWSERS.slice(0, 2)) {
    const match = ua.match(pattern);
    if (match) return { name, version: match[1] };
  }
  const brands = (reported.brands ?? [])
    .map((entry) => ({ brand: clean(entry.brand), version: clean(entry.version) }))
    .filter((entry) => entry.brand && !/not.?a.?brand/i.test(entry.brand));
  const brand = brands.find((entry) => entry.brand !== 'Chromium') ?? brands[0];
  if (brand) return { name: BRAND_NAMES[brand.brand] ?? brand.brand, version: brand.version };

  for (const [name, pattern] of UA_BROWSERS.slice(2)) {
    const match = ua.match(pattern);
    if (match) return { name, version: match[1] };
  }
  return { name: 'Browser', version: '' };
}

function parseOs(reported: ReportedDevice, ua: string): string {
  const platform = clean(reported.platform);
  const version = clean(reported.platformVersion);
  const major = Number.parseInt(version, 10);

  if (platform === 'Windows') {
    // Client Hints: platformVersion 13 ขึ้นไป = Windows 11
    if (!version) return 'Windows';
    return major >= 13 ? 'Windows 11' : major > 0 ? 'Windows 10' : 'Windows';
  }
  if (platform === 'Android') return version ? `Android ${shortVersion(version).replace(/\.0$/, '')}` : 'Android';
  if (platform === 'macOS') return version ? `macOS ${shortVersion(version).replace(/\.0$/, '')}` : 'macOS';
  if (platform === 'Chrome OS' || platform === 'ChromeOS') return 'ChromeOS';
  if (platform === 'Linux') return 'Linux';

  const ios = ua.match(/(?:iPhone|CPU) OS (\d+)_(\d+)/);
  if (/iPad/.test(ua)) return ios ? `iPadOS ${ios[1]}.${ios[2]}` : 'iPadOS';
  if (/iPhone|iPod/.test(ua)) return ios ? `iOS ${ios[1]}.${ios[2]}` : 'iOS';
  const android = ua.match(/Android (\d+(?:\.\d+)?)/);
  if (android) return `Android ${android[1]}`;
  if (/Windows NT 10\.0/.test(ua)) return 'Windows 10/11';
  if (/Windows NT 6\.3/.test(ua)) return 'Windows 8.1';
  if (/Windows NT 6\.1/.test(ua)) return 'Windows 7';
  if (/Windows/.test(ua)) return 'Windows';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Macintosh|Mac OS X/.test(ua)) return 'macOS';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Unknown OS';
}

function parseModel(reported: ReportedDevice, ua: string): string {
  const model = clean(reported.model);
  if (model) return model;
  if (/iPad/.test(ua)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  // Chrome รุ่นใหม่ใส่ "K" แทนรุ่นจริงใน UA ใช้ไม่ได้
  const android = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/);
  if (android && android[1] !== 'K') return clean(android[1]);
  return '';
}

function parseArchitecture(reported: ReportedDevice): string {
  const arch = clean(reported.architecture);
  if (!arch) return '';
  const bits = clean(reported.bitness);
  if (arch === 'x86') return bits === '64' ? 'x64' : 'x86';
  if (arch === 'arm') return bits === '64' ? 'ARM64' : 'ARM';
  return arch;
}

export function parseDevice(reported: ReportedDevice | undefined, headerUserAgent: string): ParsedDevice {
  const info = reported ?? {};
  const ua = clean(info.ua) || clean(headerUserAgent);
  const browser = parseBrowser(info, ua);
  const os = parseOs(info, ua);
  const model = parseModel(info, ua);
  const mobile = info.mobile === true || /^(Android|iOS|iPadOS)\b/.test(os);

  const screen = clean(info.screen).match(/^(\d{2,5})x(\d{2,5})$/);
  const detail = [
    browser.version ? `${browser.name} ${shortVersion(browser.version)}` : '',
    parseArchitecture(info),
    screen ? `จอ ${screen[1]}×${screen[2]}` : '',
    clean(info.language),
  ].filter(Boolean).join(' · ');

  return {
    device: [browser.name, os, model].filter(Boolean).join(' · '),
    device_type: mobile ? 'mobile' : 'desktop',
    device_detail: detail || null,
  };
}
