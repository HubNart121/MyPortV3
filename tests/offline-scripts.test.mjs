import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

const scriptsDir = new URL('../scripts/offline/', import.meta.url);

// Windows PowerShell 5.1 reads a script without a BOM in the ANSI code page. Some Thai UTF-8
// bytes then decode as curly quotes, which PowerShell treats as string delimiters, so the
// Backup / Restore scripts failed to parse before they ran a single command.
test('offline scripts with Thai text are saved as UTF-8 with a BOM', () => {
  const names = fs.readdirSync(scriptsDir).filter((name) => name.endsWith('.ps1'));
  assert.ok(names.includes('Backup-MyPort-Offline.ps1'));
  for (const name of names) {
    const bytes = fs.readFileSync(new URL(name, scriptsDir));
    if (!bytes.some((byte) => byte > 0x7f)) continue;
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${path.basename(name)} needs a UTF-8 BOM`);
  }
});

test('the main PostgreSQL restore runs in one transaction', () => {
  const script = fs.readFileSync(new URL('Restore-MyPort-Offline.ps1', scriptsDir), 'utf8');
  const mainRestore = script.split('\n').find((line) => line.includes('--clean') && line.includes('pg_restore'));
  assert.ok(mainRestore, 'main pg_restore command not found');
  assert.match(mainRestore, /--single-transaction/);
});
