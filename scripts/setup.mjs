import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {createInterface} from 'node:readline/promises';
// fileURLToPath handles Windows drive letters and spaces correctly.
import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url));
function run(args,input){return new Promise((resolve,reject)=>{const c=spawn(process.execPath,[cli,...args],{stdio:input===undefined?'inherit':['pipe','inherit','inherit']});if(input!==undefined)c.stdin.end(input+'\n');c.on('error',reject);c.on('exit',code=>code===0?resolve():reject(new Error(`Cloudflare command failed (${code}). Fix the displayed error and rerun setup.`)));});}
const rl=createInterface({input:process.stdin,output:process.stdout});
try{
 console.log('\nCommonwealth Governance — free Cloudflare setup\nUse Node.js 22.13 or newer. Keep your Cloudflare account on Workers Free.\n');
 await run(['login']);
 const config=await readFile('wrangler.jsonc','utf8');
 if(!/"database_id"\s*:/.test(config)){
   console.log('Creating the persistent database and writing its real ID to wrangler.jsonc…');
   await run(['d1','create','governance-db','--binding','DB','--update-config']);
 }
 // Create the Worker before setting its secrets. Requests remain disabled until
 // migrations and secrets have both been configured.
 await run(['deploy']);
 console.log('\nIf a previous setup already configured these secrets, answer no. Never rotate BALLOT_SECRET during or after an election: it protects duplicate-vote checks.');
 const setSecrets=(await rl.question('Configure first-time owner and ballot secrets? [y/N] ')).trim().toLowerCase()==='y';
 if(setSecrets){
   const ownerKey=randomBytes(32).toString('hex');
   console.log('\nSave this PRIVATE owner setup key in a password manager now:\n\n'+ownerKey+'\n\nUse it only when creating xKaelz. Do not commit or post it.\n');
   await rl.question('Press Enter after saving the key. ');
   await run(['secret','put','BOOTSTRAP_TOKEN'],ownerKey);
   await run(['secret','put','BALLOT_SECRET'],randomBytes(32).toString('hex'));
 }else console.log('Existing secrets will be kept. First-time setup needs both BOOTSTRAP_TOKEN and BALLOT_SECRET before registration works.');
 await run(['d1','migrations','apply','DB','--remote']);
 await run(['deploy']);
 console.log('\nSetup complete. Open the Worker URL printed above, create xKaelz with your private owner setup key, and save your account recovery code.\nCommit only wrangler.jsonc’s real database ID to GitHub before enabling automatic Worker deployments from this repository.\n');
}catch(e){console.error('\n'+e.message);process.exitCode=1;}finally{rl.close();}
