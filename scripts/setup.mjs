import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
// fileURLToPath handles Windows drive letters and spaces correctly.
import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url));
function run(args,input){return new Promise((resolve,reject)=>{const c=spawn(process.execPath,[cli,...args],{stdio:input===undefined?'inherit':['pipe','inherit','inherit']});if(input!==undefined)c.stdin.end(input+'\n');c.on('error',reject);c.on('exit',code=>code===0?resolve():reject(new Error(`Cloudflare command failed (${code}). Fix the displayed error and rerun setup.`)));});}
try{
 console.log('\nCommonwealth Governance — free Cloudflare setup\nUse Node.js 22.13 or newer. Keep your Cloudflare account on Workers Free.\n');
 await run(['login']);
 const config=await readFile('wrangler.jsonc','utf8');
 if(!/"database_id"\s*:/.test(config)){
   console.log('Creating the persistent database and writing its real ID to wrangler.jsonc…');
   await run(['d1','create','governance-db','--binding','DB','--update-config']);
 }
 // The Worker creates missing tables and its private ballot key on first load.
 // Owner registration checks the bundled verifier of the privately supplied key.
 await run(['deploy']);
 console.log('\nSetup complete. Open the Worker URL printed above, create xKaelz with your original privately supplied owner setup key, and save your account recovery code.\nThe owner verifier is included and the ballot key is generated privately on first load. No manual setup-secret variables are required.\nCommit only wrangler.jsonc’s real database ID to GitHub before enabling automatic Worker deployments from this repository.\n');
}catch(e){console.error('\n'+e.message);process.exitCode=1;}
