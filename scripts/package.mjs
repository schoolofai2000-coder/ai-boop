// Builds the Chrome Web Store zip: manifest.json at the top level and only the files the extension runs. Run: npm run package
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = join(root, '..', 'store');
const m = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'boop-store-'));
for (const f of ['manifest.json', 'src', 'icons']) cpSync(join(root, f), join(dir, f), { recursive: true, filter: (p) => !p.endsWith('.DS_Store') });

// Refuse to build a package Chrome or a reviewer would reject.
const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
const problems = [];
if (m.description.length > 132) problems.push('description is longer than 132 characters');
for (const f of [m.background.service_worker, m.options_page, m.action.default_popup, ...m.content_scripts.flatMap((c) => c.js), ...Object.values(m.icons)]) if (!existsSync(join(dir, f))) problems.push(`missing ${f}`);
for (const f of files.filter((f) => /\.(js|html|css|json)$/.test(f))) {
  const s = readFileSync(f, 'utf8');
  if (/sk-ant-[a-z0-9]{6}|AIza[\w-]{20}|\bAQ\.[\w-]{20}|\/Users\/|@gmail\.com/i.test(s)) problems.push(`private data in ${f}`);
  if (/\beval\(|new Function|<script[^>]+src="https?:/i.test(s)) problems.push(`remote or dynamic code in ${f}`);
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

mkdirSync(out, { recursive: true });
const zip = join(out, `ai-boop-store-v${m.version}.zip`);
rmSync(zip, { force: true });
execFileSync('zip', ['-qrX', zip, 'manifest.json', 'src', 'icons'], { cwd: dir });
rmSync(dir, { recursive: true, force: true });
console.log(`${zip}\n${files.length} files, version ${m.version}, permissions: ${m.permissions.join(', ')}`);
