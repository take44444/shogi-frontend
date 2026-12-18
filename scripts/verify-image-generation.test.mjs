import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./verify-image-generation.mjs', import.meta.url));

test('verify an original image against its generation event and saved prompt', t => {
  const dir = mkdtempSync(join(tmpdir(), 'image-generation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const image = join(dir, 'new.png');
  const prompt = join(dir, 'prompt.txt');
  const session = join(dir, 'session.jsonl');
  writeFileSync(image, 'new image');
  writeFileSync(prompt, 'A paper lantern\n');
  const generation = {
    type: 'image_generation_end',
    status: 'completed',
    saved_path: image,
    revised_prompt: 'A paper lantern',
    result: Buffer.from('new image').toString('base64'),
  };

  function verify(...events) {
    writeFileSync(session, events.map(payload => JSON.stringify({ type: 'event_msg', payload })).join('\n'));
    return spawnSync(process.execPath, [script, session, image, prompt], { encoding: 'utf8' });
  }

  const edit = { ...generation, input_images: [{ path: 'previous.png' }] };
  const rejected = verify({ ...generation, saved_path: 'other.png' }, edit);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /画像入力/);
  assert.equal(verify({ ...edit, saved_path: 'other.png' }, generation).status, 0);
  assert.equal(verify({ ...generation, input_images: [] }).status, 0);
  assert.equal(verify({ ...generation, revised_prompt: 'Different' }).status, 1);
  assert.equal(verify({ ...generation, result: 'YWJj' }).status, 1);
  assert.equal(verify({ ...generation, status: 'failed' }).status, 1);
  assert.equal(verify().status, 1);
});
