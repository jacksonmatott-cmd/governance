import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {ensureDatabase} from '../src/database.js';
import {ownerKeyHash,ownerKeyAccepted,resolveBallotSecret,sha} from '../src/installation.js';
import {database} from '../scripts/sqlite.mjs';

const wrapped=db=>({prepare(sql){return db.prepare(sql);},batch(ops){return db.batch(ops);}});
const request=(url,body)=>new Request('https://government.test'+url,{method:'POST',headers:{Origin:'https://government.test','Content-Type':'application/json'},body:JSON.stringify(body)});

test('owner verification accepts the original value against a one-way verifier, not the verifier itself',async()=>{
 const key='a-private-owner-key-for-this-test-only',hash=await sha(key),env={BOOTSTRAP_TOKEN_HASH:hash};
 assert.match(hash,/^[a-f0-9]{64}$/);
 assert.equal(await ownerKeyAccepted(env,key),true);
 assert.equal(await ownerKeyAccepted(env,hash),false);
 assert.equal(await ownerKeyAccepted(env,'a-wrong-owner-key'),false);
 assert.equal(await ownerKeyAccepted(env,undefined),false);
 assert.equal(await ownerKeyAccepted({},key),false);
 assert.equal(await ownerKeyAccepted({BOOTSTRAP_TOKEN:'legacy-private-key'},'legacy-private-key'),true);
});

test('the bundled owner verifier needs no configuration and cannot itself be used as the setup code',async()=>{
 assert.match(ownerKeyHash,/^[a-f0-9]{64}$/);
 assert.equal(await ownerKeyAccepted({},ownerKeyHash),false);
 assert.equal(await ownerKeyAccepted({},'an-incorrect-setup-code'),false);
});

test('accounts and reserved owner registration work without two Cloudflare setup secrets',async()=>{
 const db=database(':memory:',{migrate:false}),key='private-owner-registration-test',env={DB:db,BOOTSTRAP_TOKEN_HASH:await sha(key)};
 try{
  const normal=await worker.fetch(request('/api/auth/register',{username:'NewCitizen',mc_name:'NewCitizen',password:'private-password-for-test'}),env);assert.equal(normal.status,201);
  const denied=await worker.fetch(request('/api/auth/register',{username:'xKaelz',mc_name:'xKaelz',password:'private-password-for-test',setup_key:'wrong-key'}),env);assert.equal(denied.status,403);
  const allowed=await worker.fetch(request('/api/auth/register',{username:'xKaelz',mc_name:'xKaelz',password:'private-password-for-test',setup_key:key}),env);assert.equal(allowed.status,201);
  const owner=db.raw.prepare("SELECT site_role,electoral_officer FROM users WHERE username='xKaelz'").get();assert.equal(owner.site_role,'admin');assert.equal(owner.electoral_officer,1);
  const ballotKey=db.raw.prepare("SELECT value FROM installation_secrets WHERE name='ballot_secret'").get().value;assert.match(ballotKey,/^[a-f0-9]{64}$/);assert.notEqual(ballotKey,key);assert.notEqual(ballotKey,await sha(key));
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM terms WHERE office='governor'").get().n,1);
 }finally{db.close();}
});

test('automatic ballot secret survives fresh Worker bindings and is never returned by bootstrap',async()=>{
 const db=database();
 try{
  await ensureDatabase(db);const secret=await resolveBallotSecret({DB:db});
  assert.equal(await resolveBallotSecret({DB:wrapped(db)}),secret);
  const response=await worker.fetch(new Request('https://government.test/api/bootstrap'),{DB:wrapped(db)});assert.equal(response.status,200);const body=await response.text();
  assert.equal(body.includes(secret),false);assert.equal(body.includes('installation_secrets'),false);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM installation_secrets').get().n,1);
 }finally{db.close();}
});

test('concurrent Worker instances settle on the same persisted ballot secret',async()=>{
 const db=database();
 try{
  await ensureDatabase(db);
  const secrets=await Promise.all(Array.from({length:8},()=>resolveBallotSecret({DB:wrapped(db)})));
  assert.equal(new Set(secrets).size,1);assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM installation_secrets').get().n,1);
 }finally{db.close();}
});

test('existing election keys are preserved and a missing legacy key cannot be silently replaced',async()=>{
 const db=database();
 try{
  await ensureDatabase(db);
  assert.equal(await resolveBallotSecret({DB:db,BALLOT_SECRET:'existing-election-key'}),'existing-election-key');
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM installation_secrets').get().n,0);
  db.raw.prepare("INSERT INTO settings VALUES ('ballot_key_fingerprint',?)").run(await sha('existing-election-key'));
  await assert.rejects(resolveBallotSecret({DB:wrapped(db)}),/original BALLOT_SECRET/);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM installation_secrets').get().n,0);
  assert.equal(await resolveBallotSecret({DB:wrapped(db),BALLOT_SECRET:'existing-election-key'}),'existing-election-key');
 }finally{db.close();}
});
