import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import timers from 'node:timers/promises';

export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVQAAAABJRU5ErkJggg==', 'base64');

export async function fixture(context, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'freshflow-test-'));
  const portFinder = createServer();
  await new Promise(resolve => portFinder.listen(0, '127.0.0.1', resolve));
  const { port } = portFinder.address();
  await new Promise(resolve => portFinder.close(resolve));
  const url = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, ['server.mjs'], { env: {
    ...process.env, DATABASE_URL: '', NODE_ENV: 'test', FRESHFLOW_LOCAL: '1', PORT: String(port),
    SQLITE_PATH: join(dir, 'test.sqlite'), FRESHFLOW_PHOTO_DIR: join(dir, 'photos'), FRESHFLOW_TEST_ACTORS: '1',
    FRESHFLOW_MODEL_URL: options.model ?? 'http://127.0.0.1:1',
  } });
  child.stderr.on('data', value => { output += value; });
  child.stdout.on('data', value => { output += value; });
  context.after(async () => {
    if (child.exitCode === null) await new Promise(resolve => { child.once('exit', resolve); child.kill(); });
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  });
  for (let i = 0; i < 150; i++) {
    try {
      const response = await fetch(`${url}/api/health`);
      if (response.ok) return url;
    } catch {}
    if (child.exitCode !== null) break;
    await timers.setTimeout(100);
  }
  throw new Error(`Express did not start: ${output}`);
}
