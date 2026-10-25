// Copies the web app's portfolio math into mcp-server/src/shared/ as plain JavaScript,
// so the MCP server reports the same numbers as the dashboard.
// Runs automatically before `firebase deploy --only functions` (see firebase.json).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const root = new URL('../../', import.meta.url);
const outDir = new URL('mcp-server/src/shared/', root);
const modules = ['types', 'calculations', 'stock-country'];

mkdirSync(outDir, { recursive: true });
for (const name of modules) {
  const source = readFileSync(new URL(`lib/${name}.ts`, root), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  // Node ESM needs file extensions on relative imports.
  const js = outputText.replace(/from '(\.\/[^']+)'/g, "from '$1.js'");
  writeFileSync(
    new URL(`${name}.js`, outDir),
    `// Generated from lib/${name}.ts by scripts/mcp/sync-shared.mjs. Do not edit.\n${js}`,
  );
}
console.log(`Synced ${modules.length} shared modules into mcp-server/src/shared`);
