import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../src/worker.js';
import {ensureDatabase} from '../src/database.js';
import {database} from '../scripts/sqlite.mjs';
import {splitSql,moduleSource} from '../scripts/build-migrations.mjs';

const bootstrap=env=>worker.fetch(new Request('https://government.test/api/bootstrap'),env);
function binding(db){return {prepare(sql){return db.prepare(sql);},batch(ops){return db.batch(ops);}};}

test('the public portal initializes an empty bound database without a manual migration command',async()=>{
 const db=database(':memory:',{migrate:false});
 try{
  const response=await bootstrap({DB:db});assert.equal(response.status,200);
  const data=await response.json();assert.equal(data.pages.length,17);assert.equal(data.forms.length,11);assert.equal(data.threads.length,3);assert.equal(data.setup,true);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM users').get().n,0);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM terms').get().n,0);
  assert.deepEqual(db.raw.prepare('SELECT name FROM d1_migrations ORDER BY name').all().map(r=>r.name),['0001_schema.sql','0002_founding_content.sql','0003_electoral_officers.sql','0004_installation_secrets.sql']);
  // A fresh Worker instance can load the same database without reseeding it.
  assert.equal((await bootstrap({DB:binding(db)})).status,200);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM threads').get().n,3);
  // Automatic table creation must never bypass private owner provisioning.
  const register=await worker.fetch(new Request('https://government.test/api/auth/register',{method:'POST',headers:{'Origin':'https://government.test','Content-Type':'application/json'},body:JSON.stringify({username:'xKaelz',mc_name:'xKaelz',password:'a-test-password'})}),{DB:db});
  assert.equal(register.status,403);
 }finally{db.close();}
});

test('automatic setup preserves edited pages, settings, accounts, confidential requests, terms, and ballot records',async()=>{
 const db=database();
 try{
  await ensureDatabase(db);
  db.raw.prepare("UPDATE settings SET value=? WHERE key='site'").run(JSON.stringify({name:'Our existing server',tagline:'Keep this branding'}));
  db.raw.prepare("UPDATE pages SET body='Our enacted amendment',updated_by='Existing Governor' WHERE slug='constitution'").run();
  db.raw.prepare("INSERT INTO settings VALUES ('ballot_key_fingerprint','existing-key-fingerprint')").run();
  db.raw.prepare("INSERT INTO users (id,username,password_hash,salt,recovery_hash,mc_name,verification_code,electoral_officer,created_at) VALUES ('existing-user','ExistingPlayer','existing-hash','existing-salt','existing-recovery','ExistingPlayer','existing-code',1,'2026-01-01T00:00:00.000Z')").run();
  db.raw.prepare("INSERT INTO terms VALUES ('existing-term','existing-user','governor','2026-11-01T00:00:00.000Z','2027-04-01T00:00:00.000Z','Earlier election',NULL)").run();
  db.raw.prepare("INSERT INTO requests VALUES ('private-request','existing-user','support','A confidential request','{\"details\":\"Keep this private\"}','submitted','2026-11-01','2026-11-01')").run();
  db.raw.prepare("INSERT INTO elections (id,title,kind,question,nomination_ends,opens_at,closes_at,starts_at,created_at) VALUES ('earlier-election','Earlier vote','governor','Choose governor','2026-01-01','2026-01-02','2026-01-05','2026-01-06','2026-01-01')").run();
  db.raw.prepare("INSERT INTO ballots VALUES ('existing-ballot','earlier-election','existing-pseudonym','[\"reopen\"]','existing-receipt')").run();
  // Replaying safe setup after an older deployment must leave every record intact.
  db.raw.prepare("DELETE FROM settings WHERE key='_governance_schema_version'").run();
  await ensureDatabase(binding(db));
  assert.equal(JSON.parse(db.raw.prepare("SELECT value FROM settings WHERE key='site'").get().value).name,'Our existing server');
  assert.equal(db.raw.prepare("SELECT body FROM pages WHERE slug='constitution'").get().body,'Our enacted amendment');
  assert.equal(db.raw.prepare("SELECT value FROM settings WHERE key='ballot_key_fingerprint'").get().value,'existing-key-fingerprint');
  const u=db.raw.prepare("SELECT * FROM users WHERE id='existing-user'").get();assert.equal(u.password_hash,'existing-hash');assert.equal(u.electoral_officer,1);
  assert.equal(db.raw.prepare("SELECT ends_at FROM terms WHERE id='existing-term'").get().ends_at,'2027-04-01T00:00:00.000Z');
  assert.equal(db.raw.prepare("SELECT answers FROM requests WHERE id='private-request'").get().answers,'{"details":"Keep this private"}');
  assert.equal(db.raw.prepare("SELECT voter_key FROM ballots WHERE id='existing-ballot'").get().voter_key,'existing-pseudonym');
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM d1_migrations').get().n,4);
 }finally{db.close();}
});

test('partially applied legacy schema is completed without dropping existing users',async()=>{
 const db=database(':memory:',{migrate:false});
 try{
  db.raw.exec(readFileSync(new URL('../migrations/0001_schema.sql',import.meta.url),'utf8'));
  db.raw.prepare("INSERT INTO users (id,username,password_hash,salt,recovery_hash,mc_name,verification_code,site_role,created_at) VALUES ('owner','xKaelz','keep-hash','keep-salt','keep-recovery','xKaelz','keep-code','admin','2026-01-01')").run();
  const response=await bootstrap({DB:db});assert.equal(response.status,200);
  const u=db.raw.prepare("SELECT * FROM users WHERE id='owner'").get();assert.equal(u.electoral_officer,1);assert.equal(u.password_hash,'keep-hash');
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM pages').get().n,17);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM terms').get().n,0);
 }finally{db.close();}
});

test('a failed initialization rolls back and can be retried on the same binding',async()=>{
 const db=database(':memory:',{migrate:false});let fail=true;
 const proxy={prepare(sql){return db.prepare(sql);},batch(ops){return db.batch(fail?[...ops,db.prepare('SELECT * FROM missing_test_table')]:ops);}};
 try{
  await assert.rejects(ensureDatabase(proxy),/missing_test_table/);
  assert.equal(db.raw.prepare("SELECT name FROM sqlite_master WHERE name='users'").get(),undefined);
  assert.equal(db.raw.prepare("SELECT name FROM sqlite_master WHERE name='d1_migrations'").get(),undefined);
  fail=false;await ensureDatabase(proxy);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM pages').get().n,17);
 }finally{db.close();}
});

test('concurrent first requests share one initialization transaction',async()=>{
 const db=database(':memory:',{migrate:false});let batches=0;
 const proxy={prepare(sql){return db.prepare(sql);},batch(ops){batches++;return db.batch(ops);}};
 try{await Promise.all(Array.from({length:8},()=>ensureDatabase(proxy)));assert.equal(batches,1);}
 finally{db.close();}
});

test('migration packaging preserves SQL strings and stays synchronized with the source files',()=>{
 assert.deepEqual(splitSql("-- comment;\nINSERT INTO pages VALUES ('a; b','it''s fine'); /* comment; */ SELECT 1;"),["INSERT INTO pages VALUES ('a; b','it''s fine')",'SELECT 1']);
 assert.equal(readFileSync(new URL('../src/migrations.js',import.meta.url),'utf8'),moduleSource());
});
