import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDevice } from '../lib/access-device.ts';

const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const LINE_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.5.0';
const SAMSUNG_OLD = 'Mozilla/5.0 (Linux; Android 9; SM-G960F Build/PPR1.180610.011) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/9.2 Chrome/67.0.3396.87 Mobile Safari/537.36';

test('Chrome on Windows 11 uses client hints for version and architecture', () => {
  const parsed = parseDevice({
    ua: CHROME_WIN, platform: 'Windows', platformVersion: '19.0.0', architecture: 'x86', bitness: '64', mobile: false,
    brands: [{ brand: 'Not_A Brand', version: '99.0.0.0' }, { brand: 'Chromium', version: '142.0.7444.60' }, { brand: 'Google Chrome', version: '142.0.7444.60' }],
    screen: '1920x1080', language: 'th-TH',
  }, 'Cloud-CDN-Google');
  assert.deepEqual(parsed, { device: 'Chrome · Windows 11', device_type: 'desktop', device_detail: 'Chrome 142.0 · x64 · จอ 1920×1080 · th-TH' });
});

test('Windows 10 and Edge are told apart', () => {
  const parsed = parseDevice({ ua: CHROME_WIN, platform: 'Windows', platformVersion: '10.0.0', brands: [{ brand: 'Microsoft Edge', version: '141.0.1' }] }, '');
  assert.equal(parsed.device, 'Edge · Windows 10');
});

test('Android Chrome reports the real version and model through client hints', () => {
  const parsed = parseDevice({
    ua: CHROME_ANDROID, platform: 'Android', platformVersion: '14.0.0', model: 'SM-S918B', mobile: true,
    brands: [{ brand: 'Google Chrome', version: '142.0.7444.60' }], screen: '412x915',
  }, '');
  assert.equal(parsed.device, 'Chrome · Android 14 · SM-S918B');
  assert.equal(parsed.device_type, 'mobile');
});

test('without client hints the User-Agent is used', () => {
  assert.equal(parseDevice({ ua: SAFARI_IPHONE }, '').device, 'Safari · iOS 18.5 · iPhone');
  assert.equal(parseDevice({ ua: LINE_IPHONE }, '').device, 'LINE · iOS 17.4 · iPhone');
  assert.equal(parseDevice({ ua: SAMSUNG_OLD }, '').device, 'Samsung Internet · Android 9 · SM-G960F');
  assert.equal(parseDevice({ ua: CHROME_ANDROID }, '').device, 'Chrome · Android 10');
  assert.equal(parseDevice(undefined, CHROME_WIN).device, 'Chrome · Windows 10/11');
  assert.equal(parseDevice(undefined, 'Cloud-CDN-Google').device, 'Browser · Unknown OS');
});
