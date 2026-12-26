const {execFileSync}=require('child_process');
const fs=require('fs');
const files=execFileSync('git',['ls-files','-z','src','backend/src','supabase/functions','supabase/migrations','scripts','.github','package.json','web/src'],{encoding:'utf8'}).split('\0').filter(f=>f&&fs.existsSync(f));
const forbidden=/\b(?:monad|ethers|hardhat|eth_subscribe|eth_getLogs|EIP.?191|AUSD)\b/i;
const findings=files.filter(f=>!f.endsWith('check-chain-removal.js')).filter(f=>forbidden.test(fs.readFileSync(f,'utf8')));
if(findings.length){console.error('Obsolete chain references:',findings.join(', '));process.exit(1);}console.log('Active sources contain no obsolete chain integration.');
