import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { shouldEnableFirebase } from '../lib/app-mode.ts';
import { isAllowedOfflineOrigin } from '../lib/offline-origin.ts';
import { resolveBrowserSupabaseUrl } from '../lib/supabase-url.ts';

test('offline mode disables Firebase even when Firebase configuration exists', () => {
  assert.equal(shouldEnableFirebase(true, true), false);
});

test('cloud mode enables Firebase only when the required configuration exists', () => {
  assert.equal(shouldEnableFirebase(false, true), true);
  assert.equal(shouldEnableFirebase(false, false), false);
});

test('offline mutations accept localhost and IPv4 loopback aliases on the configured port', () => {
  const expected = 'http://localhost:3020';

  assert.equal(isAllowedOfflineOrigin('http://localhost:3020', expected), true);
  assert.equal(isAllowedOfflineOrigin('http://127.0.0.1:3020', expected), true);
});

test('offline mutations reject other ports, protocols, hosts, and missing origins', () => {
  const expected = 'http://localhost:3020';

  assert.equal(isAllowedOfflineOrigin('http://127.0.0.1:3000', expected), false);
  assert.equal(isAllowedOfflineOrigin('https://localhost:3020', expected), false);
  assert.equal(isAllowedOfflineOrigin('http://192.168.1.20:3020', expected), false);
  assert.equal(isAllowedOfflineOrigin('http://localhost.evil.example:3020', expected), false);
  assert.equal(isAllowedOfflineOrigin(null, expected), false);
});

test('PostgreSQL trade recalculation accepts zero-value events supported by Backup v7', async () => {
  const sql = await readFile(
    new URL('../docker/db/04-chronological-trade-recalculation.sql', import.meta.url),
    'utf8',
  );

  assert.match(sql, /event_row\.shares < 0 OR event_row\.price < 0/);
  assert.doesNotMatch(sql, /event_row\.shares <= 0 OR event_row\.price <= 0/);
});

test('offline database requests follow the loopback origin used to open the app', () => {
  assert.equal(
    resolveBrowserSupabaseUrl('http://localhost:3020', 'http://127.0.0.1:3020', true),
    'http://127.0.0.1:3020',
  );
  assert.equal(
    resolveBrowserSupabaseUrl('https://configured.example', 'http://127.0.0.1:3020', false),
    'https://configured.example',
  );
});
