import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {Connection,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {getMint} from '@solana/spl-token';
import {PAYMENT_PROGRAM_ID,paymentReceiptAddress,decodeProgramReceipt,programPaymentInstruction} from '../src/services/paymentProgram';
import {verifyPayment} from '../src/services/solanaTransactions';
import {formatAtomic} from '../src/utils/amounts';
import type {PaymentIntent} from '../src/types/payment';
async function main(){
 const rpc=new Connection('https://api.devnet.solana.com','confirmed');
 assert.equal(await rpc.getGenesisHash(),'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
 const evidence=[];
 for(const signature of process.argv.slice(2)){
  const tx=await rpc.getTransaction(signature,{commitment:'confirmed',maxSupportedTransactionVersion:0});assert.ok(tx?.meta&&!tx.meta.err);
  const message=TransactionMessage.decompile(tx.transaction.message,{accountKeysFromLookups:tx.meta.loadedAddresses||{writable:[],readonly:[]}});
  const ix=message.instructions.find(item=>item.programId.equals(PAYMENT_PROGRAM_ID));assert.ok(ix);
  const account=await rpc.getAccountInfo(ix.keys[3].pubkey,'confirmed');assert.ok(account?.owner.equals(PAYMENT_PROGRAM_ID));
  const receipt=decodeProgramReceipt(account.data);assert.ok(receipt);
  assert.ok(paymentReceiptAddress(ix.keys[0].pubkey,receipt.reference).equals(ix.keys[3].pubkey));
  const decimals=receipt.mint?(await getMint(rpc,ix.keys[4].pubkey)).decimals:9;
  const intent:PaymentIntent={version:1,cluster:'devnet',programId:PAYMENT_PROGRAM_ID.toBase58(),recipient:receipt.recipient,reference:receipt.reference,mint:receipt.mint,amount:formatAtomic(receipt.amount,decimals),expiresAt:receipt.expiresAt};
  const verified=await verifyPayment(rpc,signature,intent);assert.equal(verified?.sender,receipt.payer);
  const replay=programPaymentInstruction(ix.keys[0].pubkey,{...intent,expiresAt:Math.floor(Date.now()/1000)*1000+120000},1n,receipt.mint?{source:ix.keys[5].pubkey,destination:ix.keys[6].pubkey}:undefined);
  const lifetime=await rpc.getLatestBlockhash('confirmed');
  const transaction=new VersionedTransaction(new TransactionMessage({payerKey:ix.keys[0].pubkey,recentBlockhash:lifetime.blockhash,instructions:[replay]}).compileToV0Message());
  const simulation=await rpc.simulateTransaction(transaction,{sigVerify:false,commitment:'confirmed'});
  assert.ok(simulation.value.err,'Reusing a settled payer/reference must fail');
  assert.ok(simulation.value.logs?.some(line=>/already in use|already initialized|AccountDiscriminatorAlreadySet/i.test(line)),'Replay must fail because its permanent receipt already exists');
  evidence.push({signature,programId:PAYMENT_PROGRAM_ID.toBase58(),payer:receipt.payer,recipient:receipt.recipient,reference:receipt.reference,programReceipt:ix.keys[3].pubkey.toBase58(),mint:receipt.mint,amount:intent.amount,feeLamports:verified?.feeLamports,replaySimulationRejected:true,verifiedAt:new Date().toISOString()});
 }
 assert.ok(evidence.length,'Pass one or more real devnet signatures');
 const path='onchain/deployments/live-checks.json';let previous:any[]=[];try{previous=JSON.parse(readFileSync(path,'utf8'));}catch{}
 writeFileSync(path,JSON.stringify([...previous.filter(row=>!evidence.some(item=>item.signature===row.signature)),...evidence],null,2)+'\n');
 console.log(JSON.stringify(evidence,null,2));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
