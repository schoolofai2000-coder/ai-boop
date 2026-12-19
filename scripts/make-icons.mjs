// Draws every PNG icon from src/shared/face.js with headless Chrome. Run: npm run icons
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FACES } from '../src/shared/face.js';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'icons');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const tmp = mkdtempSync(join(tmpdir(), 'boop-icons-'));

function draw(name, mood, size, pad = 0) {
  const small = size <= 32;
  // At 16 px a hairline disappears: make the face bigger and bolder there.
  const k = small ? 1.28 : 1.02, w = small ? 4.6 : 3;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size - 2 * pad}" height="${size - 2 * pad}" style="position:absolute;left:${pad}px;top:${pad}px">
    <defs><radialGradient id="c" cx=".32" cy=".18" r=".95"><stop offset="0" stop-color="#7c7c82"/><stop offset=".45" stop-color="#3f3f43"/><stop offset="1" stop-color="#1c1c1e"/></radialGradient></defs>
    <circle cx="32" cy="32" r="31" fill="url(#c)" stroke="#fff" stroke-opacity="${small ? .35 : .22}" stroke-width="${small ? 2 : 1}"/>
    <g transform="translate(32 33) scale(${k}) translate(-32 -33.500)" color="#fff" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${FACES[mood]}</g></svg>`;
  const html = join(tmp, 'i.html');
  writeFileSync(html, `<!doctype html><body style="margin:0;background:transparent">${svg}</body>`);
  execFileSync(CHROME, ['--headless=new', `--user-data-dir=${join(tmp, 'p')}`, '--hide-scrollbars', '--force-device-scale-factor=1', '--default-background-color=00000000',
    `--window-size=${size},${size}`, `--screenshot=${join(OUT, name)}`, `file://${html}`], { stdio: 'ignore' });
}
for (const mood of Object.keys(FACES)) for (const s of [16, 32]) draw(`mood-${mood}-${s}.png`, mood, s);
for (const s of [16, 32, 48]) draw(`icon${s}.png`, 'curious', s);
draw('icon128.png', 'curious', 128, 8);
rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
console.log('icons written');
