import bs58 from 'npm:bs58@6.0.0';
import {trustedClientIp} from '../_shared/client_ip.ts';
import {RP_ID,recoveryProofMessage,type RecoveryProof} from './proof.ts';
interface Config {url:string; key:string; origins:string[]}
const credential = (value: unknown): value is string => typeof value==='string' && /^[A-Za-z0-9_-]{16,2048}$/.test(value);
const publicKey = (value: unknown): value is string => {
  try { return typeof value==='string' && bs58.decode(value).length===32 && bs58.encode(bs58.decode(value))===value; } catch { return false; }
};
export function createHandler(config: Config, fetcher: typeof fetch=fetch) {
  return async (request: Request): Promise<Response> => {
    const headers: Record<string,string>={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};
    const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
    const origin=request.headers.get('origin');
    if(origin && !config.origins.includes(origin))return reply(403,{error:'Origin not allowed'});
    if(origin)Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS'});
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(request.method!=='POST')return reply(405,{error:'Use POST'});
    if(!config.url||!config.key)return reply(503,{error:'Recovery service unavailable'});
    const api=async(path:string,body?:unknown,method='POST')=>fetcher(`${config.url}/rest/v1/${path}`,{method,headers:{apikey:config.key,Authorization:`Bearer ${config.key}`,'Content-Type':'application/json',Prefer:'return=representation'},body:method==='GET'?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
    try {
      const text=await request.text();
      if(text.length>16000||!request.headers.get('content-type')?.includes('application/json'))return reply(400,{error:'Invalid request'});
      const body=JSON.parse(text);
      const ip=trustedClientIp(request);
      if(!ip)return reply(503,{error:'Trusted client address unavailable'});
      const hash=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
      for(const value of [`${config.key}:recovery:ip:${ip}`,`${config.key}:recovery:credential:${String(body.credentialId||body.nonce||'invalid').slice(0,2048)}`]) {
        const rate=await api('rpc/consume_identity_rate_limit',{p_bucket:await hash(value)});
        if(!rate.ok)return reply(503,{error:'Recovery temporarily unavailable'});
        if(Number(await rate.json())>30)return reply(429,{error:'Try again later'});
      }
      if(body.action==='get') {
        if(!credential(body.credentialId))return reply(400,{error:'Invalid request'});
        const response=await api(`solana_recovery_backups?credential_id=eq.${encodeURIComponent(body.credentialId)}&cluster=eq.devnet&select=wallet_address,blob,rp_id`,undefined,'GET');
        if(!response.ok)return reply(503,{error:'Recovery temporarily unavailable'});
        const row=(await response.json())[0];
        return row?reply(200,{walletAddress:row.wallet_address,blob:row.blob,rpId:row.rp_id}):reply(404,{error:'Recovery backup unavailable'});
      }
      if(body.action==='challenge') {
        if(!credential(body.credentialId)||!publicKey(body.walletAddress)||body.cluster!=='devnet'||!['put','delete'].includes(body.requestedAction))return reply(400,{error:'Invalid recovery request'});
        let digest='delete', blob=null;
        if(body.requestedAction==='put') {
          const b=body.blob;
          if(!b||b.version!==2||typeof b.nonce!=='string'||!/^[A-Za-z0-9_-]{16}$/.test(b.nonce)||typeof b.ciphertext!=='string'||!/^[A-Za-z0-9_-]{40,8192}$/.test(b.ciphertext))return reply(400,{error:'Invalid encrypted backup'});
          blob={version:2,nonce:b.nonce,ciphertext:b.ciphertext};
          digest=await hash(`2.${b.nonce}.${b.ciphertext}`);
        }
        const proof:RecoveryProof={nonce:crypto.randomUUID(),action:body.requestedAction,credentialId:body.credentialId,walletAddress:body.walletAddress,cluster:'devnet',digest,expiresAt:new Date(Date.now()+300000).toISOString()};
        const message=recoveryProofMessage(proof);
        const created=await api('solana_recovery_challenges',{nonce:proof.nonce,action:proof.action,credential_id:proof.credentialId,wallet_address:proof.walletAddress,cluster:proof.cluster,message,blob,expires_at:proof.expiresAt});
        if(!created.ok)return reply(503,{error:'Recovery temporarily unavailable'});
        return reply(200,{proof,message});
      }
      if(body.action==='prove') {
        if(typeof body.nonce!=='string'||!/^[a-f0-9-]{36}$/.test(body.nonce)||typeof body.signature!=='string'||body.signature.length>128)return reply(400,{error:'Invalid proof'});
        const response=await api(`solana_recovery_challenges?nonce=eq.${body.nonce}&select=*`,undefined,'GET');
        if(!response.ok)return reply(503,{error:'Recovery temporarily unavailable'});
        const row=(await response.json())[0];
        if(!row||row.consumed_at||Date.parse(row.expires_at)<=Date.now())return reply(401,{error:'Recovery proof expired or used'});
        let signature:Uint8Array<ArrayBuffer>;
        try {signature=Uint8Array.from(atob(body.signature),x=>x.charCodeAt(0));}catch{return reply(401,{error:'Invalid signature'});}
        const key=await crypto.subtle.importKey('raw',Uint8Array.from(bs58.decode(row.wallet_address)),'Ed25519',false,['verify']);
        if(signature.length!==64||!await crypto.subtle.verify('Ed25519',key,signature,new TextEncoder().encode(row.message)))return reply(401,{error:'Invalid signature'});
        const applied=await api('rpc/apply_solana_recovery_proof',{p_nonce:body.nonce});
        if(!applied.ok)return reply(503,{error:'Recovery temporarily unavailable'});
        if(await applied.json()!==true)return reply(409,{error:'Recovery proof used or credential belongs to another account'});
        return reply(200,{ok:true,rpId:RP_ID});
      }
      return reply(400,{error:'Invalid action'});
    } catch { return reply(400,{error:'Recovery request could not be completed'}); }
  };
}
