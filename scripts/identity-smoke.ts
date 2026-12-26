import {readFileSync} from 'node:fs';
import {Keypair} from '@solana/web3.js';
import nacl from 'tweetnacl';
import assert from 'node:assert/strict';
const env=Object.fromEntries(readFileSync('.env','utf8').split(/\r?\n/).filter(x=>x.includes('=')).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1)];}));
const url=env.TAPPAY_SUPABASE_URL,key=env.TAPPAY_SUPABASE_ANON_KEY;
const wallet=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync('.secrets/devnet-payer.json','utf8'))));
const owner=wallet.publicKey.toBase58(),name='test'+Date.now().toString(36);
async function invoke(body:unknown){const r=await fetch(`${url}/functions/v1/register-username`,{method:'POST',headers:{apikey:key,'content-type':'application/json'},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};}
async function challenge(action:string){const result=await invoke({action:'challenge',requestedAction:action,cluster:'devnet',walletAddress:owner,username:name});assert.equal(result.status,200,JSON.stringify(result.data));return result.data;}
async function rpc(name:string,body:unknown){const r=await fetch(`${url}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:key,'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,200);return r.json();}
async function main(){
const c=await challenge('register');
assert.equal((await invoke({action:'prove',nonce:c.proof.nonce,signature:Buffer.alloc(64).toString('base64')})).status,401);
const signature=Buffer.from(nacl.sign.detached(Buffer.from(c.message),wallet.secretKey)).toString('base64');
assert.equal((await invoke({action:'prove',nonce:c.proof.nonce,signature})).status,200);
assert.equal((await invoke({action:'prove',nonce:c.proof.nonce,signature})).status,409);
assert.equal((await rpc('resolve_username_details',{p_username:name,p_cluster:'devnet'}))[0].wallet_address,owner);
assert.equal(await rpc('reverse_resolve_address',{p_address:owner,p_cluster:'devnet'}),name);
assert.equal(await rpc('reverse_resolve_address',{p_address:owner.toLowerCase(),p_cluster:'devnet'}),null);
assert.deepEqual(await rpc('resolve_username_details',{p_username:name,p_cluster:'mainnet-beta'}),[]);
const listed=await fetch(`${url}/rest/v1/usernames?select=*`,{headers:{apikey:key}});assert.equal(listed.ok,false);
const release=await challenge('release');
assert.equal((await invoke({action:'prove',nonce:release.proof.nonce,signature:Buffer.from(nacl.sign.detached(Buffer.from(release.message),wallet.secretKey)).toString('base64')})).status,200);
assert.deepEqual(await rpc('resolve_username_details',{p_username:name,p_cluster:'devnet'}),[]);
console.log('PASS live Supabase: Ed25519 proof, tamper rejection, replay protection, exact lookup, case preservation, cluster isolation, enumeration denied, release.');

}
main().catch(error=>{console.error(error);process.exitCode=1;});
