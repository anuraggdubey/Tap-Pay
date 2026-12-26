import {createHandler} from './handler.ts';
import {recoveryProofMessage} from './proof.ts';
import bs58 from 'npm:bs58@6.0.0';
const assert=(value:unknown,message='assertion failed')=>{if(!value)throw new Error(message);};
const config={url:'https://db.test',key:'service-only',origins:['https://tappay-seeker.vercel.app']};
const request=(body:unknown,origin?:string)=>new Request('https://edge.test',{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':'192.0.2.3',...(origin?{origin}:{})},body:JSON.stringify(body)});
const blob={version:2,nonce:'AAAAAAAAAAAAAAAA',ciphertext:'A'.repeat(80)};
Deno.test('recovery rejects hostile origins, malformed encrypted blobs and non-devnet scopes',async()=>{
  let calls=0;
  const handler=createHandler(config,async()=>{calls++;return Response.json(1);});
  assert((await handler(request({},'https://hostile.test'))).status===403);assert(calls===0);
  for(const body of [
    {action:'get',credentialId:'short'},
    {action:'challenge',requestedAction:'put',walletAddress:'bad',credentialId:'credential_123456789',cluster:'devnet',blob},
    {action:'challenge',requestedAction:'put',walletAddress:'11111111111111111111111111111111',credentialId:'credential_123456789',cluster:'mainnet-beta',blob},
    {action:'challenge',requestedAction:'put',walletAddress:'11111111111111111111111111111111',credentialId:'credential_123456789',cluster:'devnet',blob:{...blob,nonce:'bad'}},
  ])assert((await handler(request(body))).status===400);
});
Deno.test('real Ed25519 ownership gates writes; challenge binds ciphertext and is consumed once',async()=>{
  const pair=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']) as CryptoKeyPair;
  const walletAddress=bs58.encode(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)));
  let stored:Record<string,unknown>|undefined,consumed=false,applied=0;
  const handler=createHandler(config,async(input,init)=>{
    const path=String(input),body=init?.body?JSON.parse(String(init.body)):null;
    if(path.includes('consume_identity_rate_limit'))return Response.json(1);
    if(path.includes('apply_solana_recovery_proof')){applied++;if(consumed)return Response.json(false);consumed=true;return Response.json(true);}
    if(init?.method==='GET'&&path.includes('solana_recovery_challenges'))return Response.json(stored?[{...stored,consumed_at:consumed?new Date().toISOString():null}]:[]);
    if(path.endsWith('solana_recovery_challenges')){stored=body;return Response.json([body]);}
    return Response.json([]);
  });
  const created=await handler(request({action:'challenge',requestedAction:'put',credentialId:'credential_123456789',walletAddress,cluster:'devnet',blob}));
  assert(created.status===200);
  const {proof,message}=await created.json();assert(message===recoveryProofMessage(proof));
  assert(proof.walletAddress===walletAddress&&proof.digest.length===64&&JSON.stringify(stored?.blob)===JSON.stringify(blob));
  const bytes=new Uint8Array(await crypto.subtle.sign('Ed25519',pair.privateKey,new TextEncoder().encode(message)));
  const signature=btoa(String.fromCharCode(...bytes));
  const tampered=new Uint8Array(bytes);tampered[0]^=1;
  assert((await handler(request({action:'prove',nonce:proof.nonce,signature:btoa(String.fromCharCode(...tampered))}))).status===401);
  assert(applied===0);
  assert((await handler(request({action:'prove',nonce:proof.nonce,signature}))).status===200);
  assert((await handler(request({action:'prove',nonce:proof.nonce,signature}))).status===401);
  assert(applied===1);
});
Deno.test('encrypted recovery reads return ciphertext without exposing a table enumeration endpoint',async()=>{
  const handler=createHandler(config,async(input)=>String(input).includes('consume_identity_rate_limit')?Response.json(1):Response.json([{wallet_address:'case-preserved-address',rp_id:'tappay-seeker.vercel.app',blob}]));
  const response=await handler(request({action:'get',credentialId:'credential_123456789'}));
  assert(response.status===200);const result=await response.json();assert(result.walletAddress==='case-preserved-address');assert(result.blob.ciphertext===blob.ciphertext);
  assert((await handler(request({action:'list'}))).status===400);
});
Deno.test('recovery rate-limit and upstream failures fail closed',async()=>{
  const rate=createHandler(config,async()=>Response.json(31));
  assert((await rate(request({action:'get',credentialId:'credential_123456789'}))).status===429);
  const missing=createHandler(config,async(input)=>String(input).includes('consume_identity_rate_limit')?Response.json(1):Response.json([]));
  assert((await missing(request({action:'get',credentialId:'credential_123456789'}))).status===404);
  const broken=createHandler(config,async()=>new Response('unavailable',{status:503}));
  assert((await broken(request({action:'get',credentialId:'credential_123456789'}))).status===503);
});
