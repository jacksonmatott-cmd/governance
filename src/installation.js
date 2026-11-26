// The owner explicitly authorized publishing this one-way verifier. The
// original setup code is never included in the repository or browser assets.
export const ownerKeyHash='19e373e7152f32deefb2bc8f19ba9f318f03914151c4765a591c97a00d16cd3f';
const encoder=new TextEncoder();
const ballotSecrets=new WeakMap();

export const sha=async value=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value)))].map(v=>v.toString(16).padStart(2,'0')).join('');
export function safeEqual(a,b){if(typeof a!=='string'||typeof b!=='string')return false;let difference=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)difference|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return difference===0;}

export async function ownerKeyAccepted(env,supplied){
 if(typeof supplied!=='string'||!supplied||supplied.length>256)return false;
 const fingerprint=await sha(supplied);
 if(safeEqual(fingerprint,ownerKeyHash))return true;
 const expected=env.BOOTSTRAP_TOKEN_HASH;
 if(expected&&!/^[a-f0-9]{64}$/i.test(expected))throw new InstallationError('The owner key verifier must be a SHA-256 hexadecimal hash.');
 const configuredMatch=expected?safeEqual(fingerprint,expected.toLowerCase()):false;
 const legacyMatch=env.BOOTSTRAP_TOKEN?safeEqual(fingerprint,await sha(env.BOOTSTRAP_TOKEN)):false;
 return configuredMatch||legacyMatch;
}

export class InstallationError extends Error{constructor(message){super(message);this.status=503;}}

async function databaseBallotSecret(db){
 const stored=await db.prepare("SELECT value FROM installation_secrets WHERE name='ballot_secret'").first();
 if(stored?.value)return stored.value;
 const fingerprint=await db.prepare("SELECT value FROM settings WHERE key='ballot_key_fingerprint'").first();
 const ballot=await db.prepare('SELECT id FROM ballots LIMIT 1').first();
 // An older installation may have used a Cloudflare secret. Never silently
 // replace a lost election key: that would allow different voter pseudonyms.
 if(fingerprint||ballot)throw new InstallationError('Restore this installation’s original BALLOT_SECRET in Cloudflare before continuing. Existing election records were preserved.');
 const generated=[...crypto.getRandomValues(new Uint8Array(32))].map(v=>v.toString(16).padStart(2,'0')).join('');
 await db.prepare("INSERT OR IGNORE INTO installation_secrets (name,value,created_at) VALUES ('ballot_secret',?,?)").bind(generated,new Date().toISOString()).run();
 const selected=await db.prepare("SELECT value FROM installation_secrets WHERE name='ballot_secret'").first();
 if(!selected?.value)throw new InstallationError('The private ballot key could not be saved. Please retry.');
 return selected.value;
}

export function resolveBallotSecret(env){
 if(env.BALLOT_SECRET)return Promise.resolve(env.BALLOT_SECRET);
 let secret=ballotSecrets.get(env.DB);
 if(!secret){secret=databaseBallotSecret(env.DB).catch(error=>{ballotSecrets.delete(env.DB);throw error;});ballotSecrets.set(env.DB,secret);}
 return secret;
}
