import { createReadStream, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

const [session, image, prompt] = process.argv.slice(2);
if (!session || !image || !prompt) {
  console.error('Usage: node scripts/verify-image-generation.mjs <session.jsonl> <original.png> <prompt.txt>');
  process.exit(1);
}

async function verify() {
  const original = resolve(image);
  const savedPrompt = readFileSync(prompt, 'utf8').trim();
  const lines = createInterface({ input: createReadStream(session), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.includes('image_generation_end')) continue;
    const { type, payload } = JSON.parse(line);
    if (type !== 'event_msg' || payload?.type !== 'image_generation_end'
        || payload.saved_path !== original || payload.status !== 'completed') continue;

    const { input_images: inputs = [], result, revised_prompt: text } = payload;
    if (!Array.isArray(inputs) || inputs.length) {
      throw new Error('画像入力があります。参照画像を外し、プロンプトだけで新規生成してください。');
    }
    if (!savedPrompt || text?.trim() !== savedPrompt) {
      throw new Error(`${prompt} に採用した生成プロンプトの全文を保存してください。`);
    }
    if (!result || readFileSync(original).toString('base64') !== result) {
      throw new Error('生成記録と一致しません。変換前の出力画像を指定してください。');
    }
    return;
  }
  throw new Error('生成記録がありません。生成したセッションと元の出力パスを指定してください。');
}

try {
  await verify();
  console.log(`Verified text-only generation: ${image}`);
} catch (error) {
  console.error(error instanceof SyntaxError ? '生成記録を読み取れません。JSONL を確認してください。' : error.message);
  process.exitCode = 1;
}
