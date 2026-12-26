import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { Connection, Keypair } from '@solana/web3.js';
import { PAYMENT_PROGRAM_ADDRESS } from '../src/config/paymentProgram';
import {
  PROGRAM_BINARY,
  VERIFICATION_FILE,
  sha256File,
  sourceHash,
} from './program-artifact';
const GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
function solana(args: string[]): string {
  const result = spawnSync('solana', args, { encoding: 'utf8' });
  if (result.status !== 0) {
    // CLI upload recovery diagnostics may contain ephemeral signing material.
    mkdirSync('.scratchpad', {recursive:true});
    writeFileSync('.scratchpad/solana-deployment-error.log', result.stderr || 'Solana command failed');
    throw new Error('Solana command failed; private diagnostics were saved only in ignored .scratchpad/solana-deployment-error.log');
  }
  return result.stdout.trim();
}
async function main() {
  if (process.env.SOLANA_CLUSTER && process.env.SOLANA_CLUSTER !== 'devnet')
    throw new Error('Deployment refuses every cluster except devnet');
  const rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
  const rpc = new Connection(rpcUrl, 'confirmed');
  assert.equal(await rpc.getGenesisHash(), GENESIS, 'RPC is not Solana devnet');
  const verification = JSON.parse(readFileSync(VERIFICATION_FILE, 'utf8'));
  assert.equal(
    verification.elfSha256,
    sha256File(PROGRAM_BINARY),
    'Binary changed since tests',
  );
  assert.equal(
    verification.sourceSha256,
    sourceHash(),
    'Source changed since tests',
  );
  const programPath = resolve('.secrets/tappay-program.json'),
    payerPath = resolve('.secrets/devnet-payer.json');
  const load = (path: string) =>
    Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))),
    );
  assert.equal(
    load(programPath).publicKey.toBase58(),
    PAYMENT_PROGRAM_ADDRESS,
    'Wrong deployment keypair',
  );
  const payer = load(payerPath).publicKey;
  const maxLength = Math.ceil(readFileSync(PROGRAM_BINARY).length * 1.1);
  const peakRent =
    2 * (await rpc.getMinimumBalanceForRentExemption(maxLength + 45)) +
    20_000_000;
  assert.ok(
    (await rpc.getBalance(payer)) > peakRent,
    'Insufficient isolated devnet funding for deployment',
  );
  const flags = ['--url', rpcUrl, '--keypair', payerPath];
  console.log(
    `Verified devnet artifact ${
      verification.elfSha256
    }; program ${PAYMENT_PROGRAM_ADDRESS}; authority ${payer.toBase58()}`,
  );
  if (!process.argv.includes('--deploy')) {
    console.log('Check only. Use --deploy to deploy the verified artifact.');
    return;
  }
  const bufferPath = resolve('.secrets/tappay-program-buffer.json');
  if (!existsSync(bufferPath)) writeFileSync(bufferPath,JSON.stringify(Array.from(Keypair.generate().secretKey)),{flag:'wx',mode:0o600});
  const deployment = solana([
    'program',
    'deploy',
    resolve(PROGRAM_BINARY),
    '--program-id',
    programPath,
    '--upgrade-authority',
    payerPath,
    '--buffer',
    bufferPath,
    '--max-len',
    String(maxLength),
    ...flags,
  ]);
  console.log(deployment);
  const state = JSON.parse(
    solana([
      'program',
      'show',
      PAYMENT_PROGRAM_ADDRESS,
      '--output',
      'json',
      ...flags,
    ]),
  );
  assert.equal(state.programId, PAYMENT_PROGRAM_ADDRESS);
  assert.equal(
    state.authority,
    payer.toBase58(),
    'Unexpected upgrade authority',
  );
  const dump = resolve('.scratchpad/deployed-tappay-program.so');
  solana(['program', 'dump', PAYMENT_PROGRAM_ADDRESS, dump, ...flags]);
  const local = readFileSync(PROGRAM_BINARY),
    remote = readFileSync(dump);
  assert.ok(
    remote.subarray(0, local.length).equals(local),
    'Deployed bytes differ from tested binary',
  );
  assert.ok(
    remote.subarray(local.length).every(byte => byte === 0),
    'Unexpected nonzero deployment padding',
  );
  mkdirSync('onchain/deployments', { recursive: true });
  writeFileSync(
    'onchain/deployments/devnet.json',
    JSON.stringify(
      {
        cluster: 'devnet',
        genesisHash: GENESIS,
        programId: PAYMENT_PROGRAM_ADDRESS,
        programDataAddress: state.programdataAddress,
        upgradeAuthority: state.authority,
        lastDeploySlot: state.lastDeploySlot,
        elfSha256: verification.elfSha256,
        sourceSha256: verification.sourceSha256,
        deployedAt: new Date().toISOString(),
        byteComparison: 'exact ELF plus zero padding',
        deploymentOutput: deployment,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    'Devnet deployment confirmed and downloaded program bytes match the tested artifact.',
  );
}
main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
