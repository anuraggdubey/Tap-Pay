import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';

const directory = new URL('./public/download/', import.meta.url);
const release = JSON.parse(await readFile(new URL('release.json', directory), 'utf8'));
const target = new URL('TapPay.apk', directory);
const temporary = new URL('TapPay.apk.partial', directory);
const valid = bytes => bytes.length === release.sizeBytes &&
  createHash('sha256').update(bytes).digest('hex') === release.sha256;

let cached;
try {
  cached = await readFile(target);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (!cached || !valid(cached)) {
  console.log(`Fetching signed TapPay ${release.version} APK...`);
  const response = await fetch(release.sourceUrl, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`APK download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!valid(bytes)) throw new Error('Downloaded TapPay.apk size or SHA-256 mismatch. Website build stopped.');
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(temporary, bytes);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}
console.log(`Verified TapPay ${release.version}: ${release.sha256}`);
