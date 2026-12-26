import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
export const PROGRAM_BINARY = 'onchain/target/deploy/tappay_payments.so';
export const VERIFICATION_FILE = '.scratchpad/anchor-verification.json';
export const sha256File = (path: string) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');
export function sourceHash(): string {
  const hash = createHash('sha256');
  const files = [
    'onchain/Cargo.toml',
    'onchain/Cargo.lock',
    'onchain/Anchor.toml',
    'onchain/idl/tappay_payments.json',
    'package.json',
    'package-lock.json',
  ];
  const walk = (dir: string) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, item.name);
      if (item.isDirectory()) walk(path);
      else if (/\.(rs|tsx?|json|toml)$/.test(path)) files.push(path);
    }
  };
  walk('onchain/programs');
  walk('src');
  for (const path of files.sort())
    hash
      .update(path.replaceAll('\\', '/'))
      .update('\0')
      .update(readFileSync(path))
      .update('\0');
  return hash.digest('hex');
}
