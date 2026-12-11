import { access, copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const glyphs = ['layout-dashboard', 'package-check', 'boxes', 'shopping-basket', 'receipt-text',
  'clipboard-check', 'truck', 'chart-no-axes-combined', 'message-square-check', 'leaf', 'sprout', 'mic', 'menu'];
const symbols = await Promise.all(glyphs.map(async name => {
  const svg = await readFile(`node_modules/lucide-static/icons/${name}.svg`, 'utf8');
  const body = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>'));
  return `<symbol id="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</symbol>`;
}));
await mkdir('public/assets', { recursive: true });
await writeFile('public/assets/icons.svg', `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join('')}</svg>`);
await copyFile('node_modules/lucide-static/LICENSE', 'public/assets/icons-license.txt');
await mkdir('dist', { recursive: true });
await cp('public', 'dist', { recursive: true, filter: path => !path.endsWith('input.css') });

async function asset(envKey, filename) {
  const url = process.env[envKey];
  if (url) return new URL(url).href;
  const bundled = `assets/demo/${filename}`;
  await access(`public/${bundled}`);
  return `./${bundled}`;
}

const api = process.env.FRESHFLOW_API_URL ? new URL(process.env.FRESHFLOW_API_URL).href.replace(/\/$/, '') : '';
const market = await asset('FRESHFLOW_MARKET_PHOTO_URL', 'market.jpg');
const sample = await asset('FRESHFLOW_SAMPLE_PHOTO_URL', 'tomato.jpg');
await writeFile('dist/config.js', `export const API = ${JSON.stringify(api)};
export const MARKET_PHOTO = ${JSON.stringify(market)};
export const SAMPLE_PHOTO = ${JSON.stringify(sample)};
`);
