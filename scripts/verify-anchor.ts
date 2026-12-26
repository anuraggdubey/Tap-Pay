import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  PROGRAM_BINARY,
  VERIFICATION_FILE,
  sha256File,
  sourceHash,
} from './program-artifact';
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run through npm run program:verify');
function npm(script: string) {
  const result = spawnSync(process.execPath, [npmCli!, 'run', script], {
    stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error(`${script} failed`);
}
async function main() {
  const startingHash = sourceHash();
  for (const script of [
    'program:build',
    'program:test',
    'typecheck',
    'test:protocol',
    'test',
    'check:chain',
    'check:secrets',
  ])
    npm(script);
  const clippy = spawnSync(
    'cargo',
    [
      'clippy',
      '--manifest-path',
      'onchain/Cargo.toml',
      '--locked',
      '--all-targets',
      '-j',
      '2',
      '--',
      '-D',
      'warnings',
    ],
    { stdio: 'inherit' },
  );
  assert.equal(clippy.status, 0, 'Clippy must pass');
  assert.deepEqual(
    JSON.parse(readFileSync('onchain/idl/tappay_payments.json', 'utf8')),
    JSON.parse(readFileSync('onchain/target/idl/tappay_payments.json', 'utf8')),
    'Committed IDL must match this build',
  );
  mkdirSync('.scratchpad', { recursive: true });
  const bundle = spawnSync(
    process.execPath,
    [
      'node_modules/react-native/cli.js',
      'bundle',
      '--platform',
      'android',
      '--dev',
      'false',
      '--entry-file',
      'index.js',
      '--bundle-output',
      '.scratchpad/anchor-android.bundle',
      '--assets-dest',
      '.scratchpad/anchor-assets',
      '--max-workers',
      '2',
    ],
    { stdio: 'inherit' },
  );
  assert.equal(bundle.status, 0, 'Production Android JS bundle must pass');
  assert.equal(
    sourceHash(),
    startingHash,
    'Sources changed during verification; rerun checks',
  );
  writeFileSync(
    VERIFICATION_FILE,
    JSON.stringify(
      {
        verifiedAt: new Date().toISOString(),
        elfSha256: sha256File(PROGRAM_BINARY),
        sourceSha256: startingHash,
        checks: [
          'compiled-program-tests',
          'typecheck',
          'protocol-and-idl-tests',
          'jest',
          'chain-removal',
          'secret-scan',
          'clippy',
          'production-android-js-bundle',
        ],
      },
      null,
      2,
    ),
  );
  console.log(
    'Verified final Anchor artifact. Deployment has not been performed.',
  );
}
main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
