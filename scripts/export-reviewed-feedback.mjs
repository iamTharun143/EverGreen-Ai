import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const [url, output] = process.argv.slice(2);
if (!url || !output) throw new Error('Usage: node scripts/export-reviewed-feedback.mjs <api-url> <new-output-dir>');

const api = new URL(url.endsWith('/') ? url : `${url}/`);
if (!(api.protocol === 'https:' || (api.protocol === 'http:' && api.hostname === '127.0.0.1')) ||
    api.username || api.password || api.search || api.hash) {
  throw new Error('Use an HTTPS API URL or http://127.0.0.1 for local testing');
}
const token = process.env.FRESHFLOW_STAFF_TOKEN;
const headers = token ? { Authorization: `Bearer ${token}` } : {};

async function get(path) {
  const response = await fetch(new URL(path, api), { headers, redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`FreshFlow API returned HTTP ${response.status}`);
  return response;
}

const destination = resolve(output);
const exists = await lstat(destination).then(() => true, error => {
  if (error.code === 'ENOENT') return false;
  throw error;
});
if (exists) throw new Error('Choose a new directory for this feedback snapshot');

const { feedback = [] } = await (await get('api/shop')).json();
const approved = feedback.filter(row => row.status === 'approved' && row.reviewedBy && row.reviewedBy !== row.by &&
  ['fresh', 'rotten'].includes(row.condition));
if (!approved.length) throw new Error('There are no independently approved fresh or rotten feedback photos to export');

await mkdir(dirname(destination), { recursive: true });
const staging = await mkdtemp(join(dirname(destination), '.freshflow-feedback-'));
try {
  const manifest = [];
  for (const row of approved) {
    if (!/^[a-f0-9-]{36}\.(jpeg|png|webp)$/.test(row.photo)) throw new Error('Invalid private photo key');
    const photo = Buffer.from(await (await get(`api/photo/${row.photo}`)).arrayBuffer());
    await writeFile(join(staging, row.photo), photo, { mode: 0o600 });
    manifest.push({ path: row.photo, produce: row.product, condition: row.condition,
      sha256: createHash('sha256').update(photo).digest('hex') });
  }
  await writeFile(join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
  await rename(staging, destination);
  console.log(`Exported ${manifest.length} approved feedback records to ${destination}`);
} catch (error) {
  const parent = dirname(staging);
  if (parent === dirname(destination) && staging.startsWith(join(parent, '.freshflow-feedback-'))) {
    await rm(staging, { recursive: true, force: true });
  }
  throw error;
}
