import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';
import express from 'express';
import qr from 'qrcode-generator';
import { perform, reports, RetailError } from './retail.mjs';
import { shop, storage } from './store.mjs';

const env = process.env;
const local = env.FRESHFLOW_LOCAL === '1' && env.NODE_ENV !== 'production';
const host = local ? '127.0.0.1' : '0.0.0.0';
const port = Number(env.PORT || 3000);
const root = fileURLToPath(new URL('./public/', import.meta.url));
const supabase = env.SUPABASE_URL?.replace(/\/$/, '');
const frontend = env.FRONTEND_ORIGIN ? new URL(env.FRONTEND_ORIGIN).origin : null;
const model = (env.FRESHFLOW_MODEL_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
const modelTimeout = Number(env.FRESHFLOW_MODEL_TIMEOUT_MS || 12000);
const photoProxyKey = env.FRESHFLOW_PHOTO_PROXY_KEY;
const photoKey = /^[a-f0-9-]{36}\.(?:jpeg|png|webp)$/;
const bucket = 'freshflow-inspections';
const disk = env.FRESHFLOW_PHOTO_DIR ? pathToFileURL(resolve(env.FRESHFLOW_PHOTO_DIR) + sep) : new URL('./data/private/', import.meta.url);
const mime = new Map([['image/jpeg', 'jpeg'], ['image/png', 'png'], ['image/webp', 'webp']]);
const catalogModel = new Set('apple banana carrot cucumber guava mango orange papaya potato tomato'.split(' '));
if (!local && (!supabase || !env.SUPABASE_PUBLISHABLE_KEY || (!env.SUPABASE_STORAGE_KEY && !photoProxyKey) || !env.FRESHFLOW_MODEL_KEY ||
  !frontend || !env.FRONTEND_URL || storage !== 'postgres')) {
  throw new Error('Configure Supabase, the database, the frontend URL and the model service before starting the retail API');
}

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  if (req.get('origin') && req.get('origin') === frontend) {
    res.set('Access-Control-Allow-Origin', frontend);
    res.vary('Origin');
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-FreshFlow-Actor');
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '128kb' }));
app.get('/api/config', (req, res) => res.json({ local, supabase, publishableKey: env.SUPABASE_PUBLISHABLE_KEY ?? null }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', storage }));
app.use('/api', async (req, res, next) => {
  if (local) {
    req.actor = env.FRESHFLOW_TEST_ACTORS === '1' && req.get('X-FreshFlow-Actor') === 'reviewer' ? 'local-reviewer' : 'local-staff';
    return next();
  }
  const authorization = req.get('authorization');
  if (!authorization?.startsWith('Bearer ')) throw new RetailError('sign_in_required', 401);
  const response = await fetch(`${supabase}/auth/v1/user`, { headers: {
    apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: authorization,
  }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new RetailError('sign_in_required', 401);
  const user = await response.json();
  if (user.app_metadata?.freshflow_staff !== true) throw new RetailError('staff_required', 403);
  req.actor = user.id;
  next();
});

app.get('/api/shop', async (req, res) => {
  const state = await shop();
  res.json({ ...state, actor: req.actor, reports: reports(state) });
});
app.post('/api/action/:action', async (req, res) => {
  if (req.body?.photo) await storedPhoto(req.body.photo, 'HEAD');
  res.json(await perform(req.params.action, req.body, req.actor));
});

const rawImage = express.raw({ type: [...mime.keys()], limit: '8mb' });
function validatePhoto(req) {
  const type = req.is([...mime.keys()]);
  const body = req.body;
  if (!type || !Buffer.isBuffer(body) || body.length < 12) throw new RetailError('invalid_photo');
  const signatures = {
    jpeg: body[0] === 255 && body[1] === 216 && body[2] === 255,
    png: body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    webp: body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP',
  };
  if (!signatures[mime.get(type)]) throw new RetailError('invalid_photo');
  return [type, body];
}

async function storedPhoto(key, method, image) {
  if (!photoKey.test(key)) throw new RetailError('invalid_photo');
  const type = `image/${key.split('.').at(-1)}`;
  if (!local) {
    const secret = env.SUPABASE_STORAGE_KEY;
    const headers = secret ? { apikey: secret } : {
      apikey: env.SUPABASE_PUBLISHABLE_KEY, 'X-FreshFlow-Photo-Key': photoProxyKey,
    };
    if (secret?.startsWith('eyJ')) headers.Authorization = `Bearer ${secret}`;
    if (image) headers['Content-Type'] = type;
    const endpoint = image ? 'object' : 'object/authenticated';
    const url = secret ? `${supabase}/storage/v1/${endpoint}/${bucket}/${key}` :
      `${supabase}/functions/v1/freshflow-photo-store/${key}`;
    const response = await fetch(url, {
      method, headers, body: image, signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new RetailError(method === 'POST' ? 'photo_storage_error' : 'record_missing', method === 'POST' ? 502 : 404);
    return method === 'GET' ? [type, Buffer.from(await response.arrayBuffer())] : null;
  }
  const path = new URL(key, disk);
  if (method === 'POST') {
    await mkdir(disk, { recursive: true });
    await writeFile(path, image, { flag: 'wx' });
    return null;
  }
  try {
    return [type, await readFile(path)];
  } catch (error) {
    if (error.code === 'ENOENT') throw new RetailError('record_missing', 404);
    throw error;
  }
}

app.post('/api/photo', rawImage, async (req, res) => {
  const [type, body] = validatePhoto(req);
  const key = `${randomUUID()}.${mime.get(type)}`;
  await storedPhoto(key, 'POST', body);
  res.status(201).json({ key });
});
app.get('/api/photo/:key', async (req, res) => {
  const [type, bytes] = await storedPhoto(req.params.key, 'GET');
  res.type(type).send(bytes);
});
app.post('/api/assess/:produce', rawImage, async (req, res) => {
  const produce = req.params.produce;
  const manual = reason => ({ produce, scope: 'visible_condition', status: 'manual_review',
    reason, staff_confirmation_required: true });
  const [type, body] = validatePhoto(req);
  if (!catalogModel.has(produce)) return res.json(manual('unsupported_produce'));
  const form = new FormData();
  form.set('produce', produce);
  form.set('photo', new Blob([body], { type }), `photo.${mime.get(type)}`);
  let response;
  try {
    response = await fetch(`${model}/assess`, { method: 'POST', body: form,
      headers: { 'X-Freshflow-Key': env.FRESHFLOW_MODEL_KEY || '' }, signal: AbortSignal.timeout(modelTimeout) });
  } catch {
    return res.json(manual('model_unavailable'));
  }
  if (response.status === 422) throw new RetailError('invalid_photo');
  if (!response.ok) return res.json(manual('model_unavailable'));
  res.json(await response.json());
});
app.get('/api/batch/:id/qr', async (req, res) => {
  const state = await shop();
  if (!state.batches.some(batch => batch.id === req.params.id)) throw new RetailError('record_missing', 404);
  const destination = new URL(env.FRONTEND_URL || `http://127.0.0.1:${port}/`);
  destination.searchParams.set('batch', req.params.id);
  const code = qr(0, 'M');
  code.addData(destination.href);
  code.make();
  res.type('image/svg+xml').send(code.createSvgTag(5, 20));
});
app.use('/api', (req, res) => res.status(404).json({ error: 'action_missing' }));
app.use(express.static(root));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'photo_too_large' });
  if (error instanceof RetailError) return res.status(error.status).json({ error: error.message });
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_request' });
  console.error(error);
  res.status(500).json({ error: 'server_error' });
});
app.listen(port, host, () => console.log(`FreshFlow Express listening on ${host}:${port} (${storage})`));
