import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import worker,{addMonths,tally,sha} from '../src/worker.js';
import {database} from '../scripts/sqlite.mjs';
const db=database(),env={DB:db,BOOTSTRAP_TOKEN:'test-private-owner-key',BALLOT_SECRET:'test-private-ballot-key'};
after(()=>db.close());
function client(){let cookie='',csrf='';return {async call(path,method='GET',body,override={}){const headers={'cookie':cookie,...(method==='GET'?{}:{'origin':'https://government.test','content-type':'application/json','x-csrf-token':csrf}),...override};const response=await worker.fetch(new Request('https://government.test'+path,{method,headers,...(method==='GET'?{}:{body:JSON.stringify(body||{})})}),env);const json=await response.json();const set=response.headers.get('set-cookie');if(set)cookie=set.split(';')[0];if(json.csrf)csrf=json.csrf;if(json.user?.csrf)csrf=json.user.csrf;return {status:response.status,data:json,headers:response.headers};},async register(username,mc_name=username,key){return this.call('/api/auth/register','POST',{username,mc_name,password:'test-password-123',setup_key:key});}};}
const owner=client(),alice=client(),bob=client(),anon=client();let ownerId,aliceId,bobId;
test('calendar months clamp month ends, preserve time, and include leap years',()=>{
 assert.equal(addMonths('2026-11-26T16:30:00.000Z',5),'2027-04-26T16:30:00.000Z');
 assert.equal(addMonths('2026-09-30T23:59:59.000Z',5),'2027-02-28T23:59:59.000Z');
 assert.equal(addMonths('2023-09-30T00:00:00.000Z',5),'2024-02-29T00:00:00.000Z');
});
test('founding pages load publicly; no password verifiers or private forms leak',async()=>{
 const r=await anon.call('/api/bootstrap');assert.equal(r.status,200);assert.equal(r.data.pages.length,17);assert.equal(r.data.user,null);assert.equal(r.data.setup,true);assert.equal((await anon.call('/api/admin/users')).status,401);
 assert.equal((await anon.call('/api/pages/constitution')).status,200);
});
test('owner name is reserved case-insensitively; only key holder creates initial five-month term',async()=>{
 assert.equal((await anon.register('XKAELZ','xKaelz')).status,403);
 const r=await owner.register('xKaelz','xKaelz',env.BOOTSTRAP_TOKEN);assert.equal(r.status,201);assert.match(r.data.recovery_code,/^[a-f0-9]{48}$/);assert.match(r.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);assert.match(r.headers.get('set-cookie'),/Secure/);
 const b=(await owner.call('/api/bootstrap')).data;ownerId=b.user.id;assert.equal(b.user.governor,true);assert.equal(b.user.electoral_officer,true);assert.equal(b.user.site_role,'admin');assert.equal(b.officials[0].ends_at,addMonths(b.officials[0].starts_at,5));assert.equal('password_hash' in b.user,false);
});
test('registering normal users gives no government privileges and validates requests',async()=>{
 assert.equal((await alice.register('AliceMC')).status,201);assert.equal((await bob.register('BobMC')).status,201);
 aliceId=(await alice.call('/api/me')).data.user.id;bobId=(await bob.call('/api/me')).data.user.id;
 assert.equal((await alice.call('/api/admin/site','PUT',{})).status,403);
 assert.equal((await alice.call('/api/requests','POST',{type:'unknown'})).status,400);
 assert.equal((await alice.call('/api/threads','POST',{category:'community',title:'Hello community',body:'A new discussion'})).status,403);
});
test('CSRF and same-origin protections reject cross-site and missing tokens',async()=>{
 assert.equal((await owner.call('/api/admin/site','PUT',{}, {'origin':'https://attacker.test'})).status,403);
 assert.equal((await owner.call('/api/admin/site','PUT',{}, {'x-csrf-token':''})).status,403);
});
test('private requests are isolated; verified unique Minecraft identity is required for citizenship',async()=>{
 const r=await alice.call('/api/requests','POST',{type:'citizenship',subject:'Citizen application',answers:{experience:'Two weeks',rules:'Respect others and build fairly.',pledge:true}});assert.equal(r.status,201);const rid=r.data.id;
 assert.equal((await bob.call('/api/requests/'+rid)).status,403);assert.equal((await anon.call('/api/requests/'+rid)).status,401);
 assert.equal((await owner.call('/api/requests/'+rid,'PATCH',{status:'approved',reason:'Rules accepted.'})).status,409);
 assert.equal((await owner.call('/api/admin/users/'+aliceId,'PATCH',{action:'verify',mc_uuid:'a'.repeat(32),witnessed:false,reason:'Witnessed in Minecraft.'})).status,400);
 assert.equal((await owner.call('/api/admin/users/'+aliceId,'PATCH',{action:'verify',mc_uuid:'a'.repeat(32),witnessed:true,reason:'Witnessed in Minecraft.'})).status,200);
 assert.equal((await owner.call('/api/admin/users/'+bobId,'PATCH',{action:'verify',mc_uuid:'a'.repeat(32),witnessed:true,reason:'Witnessed in Minecraft.'})).status,409);
 assert.equal((await owner.call('/api/requests/'+rid,'PATCH',{status:'approved',reason:'Identity verified and pledge accepted.'})).status,200);
 assert.equal((await alice.call('/api/me')).data.user.citizen_status,'approved');
 assert.equal((await alice.call('/api/notifications')).data.length,3);
});
test('page edits preserve earlier text and reject stale editors',async()=>{
 const p=(await owner.call('/api/pages/planning-act')).data;
 assert.equal((await alice.call('/api/pages/planning-act','PUT',p)).status,403);
 const edit={title:p.title,summary:p.summary,body:p.body+'\n\nAdministrative note: public review is open.',reason:'Public launch editorial note.',updated_at:p.updated_at};
 assert.equal((await owner.call('/api/pages/planning-act','PUT',edit)).status,200);
 assert.equal((await owner.call('/api/pages/planning-act','PUT',edit)).status,409);
 const updated=(await anon.call('/api/pages/planning-act')).data;assert.equal(updated.versions[0].body,p.body);
});
test('verified users post and search safely; official categories require the Governor',async()=>{
 const r=await alice.call('/api/threads','POST',{category:'community',title:'My first public build',body:'A community market and farms.'});assert.equal(r.status,201);
 assert.equal((await alice.call('/api/threads','POST',{category:'announcements',title:'An official notice',body:'Cannot impersonate the government.'})).status,403);
 const search=(await anon.call('/api/forums?q=market')).data;assert.equal(search.threads.length,1);assert.equal(search.threads[0].id,r.data.id);
 const literal=(await anon.call('/api/forums?q=%25')).data;assert.equal(literal.threads.length,0);
 assert.equal((await bob.call('/api/threads/'+r.data.id,'POST',{body:'Unverified reply'})).status,403);
 assert.equal((await owner.call('/api/threads/'+r.data.id,'PATCH',{locked:true,pinned:false,hidden:false,reason:'Temporary discussion pause.'})).status,200);
 assert.equal((await alice.call('/api/threads/'+r.data.id,'POST',{body:'A reply after locking.'})).status,409);
});
test('staff permissions do not grant election or page powers to clerks',async()=>{
 assert.equal((await owner.call('/api/admin/users/'+bobId,'PATCH',{site_role:'clerk',suspended:false,reason:'Appointed as a service reviewer.'})).status,200);
 assert.equal((await bob.call('/api/admin/requests')).status,200);
 assert.equal((await bob.call('/api/admin/elections','POST',{})).status,403);
 assert.equal((await bob.call('/api/admin/site','PUT',{})).status,403);
});
test('elections enforce fixed term dates and nomination eligibility without term-count limits',async()=>{
 const start=db.raw.prepare("SELECT ends_at FROM terms WHERE office='governor'").get().ends_at;
 const t=Date.now();const iso=n=>new Date(t+n*3600000).toISOString();
 const data={kind:'governor',title:'First regular Governor election',question:'Choose the next Governor of the Commonwealth.',nomination_ends:iso(24),opens_at:iso(48),closes_at:iso(124),starts_at:start};
 assert.equal((await owner.call('/api/admin/elections','POST',{...data,starts_at:iso(130)})).status,400);
 const scheduled=await owner.call('/api/admin/elections','POST',data);assert.equal(scheduled.status,201);const eid=scheduled.data.id;
 assert.equal((await alice.call('/api/elections/'+eid+'/nominate','POST',{platform:'Build better public infrastructure and transparent budgets.'})).status,201);
 assert.equal((await owner.call('/api/elections/'+eid+'/open','POST',{})).status,409);
 // Move only the test clock fixtures, never a public election through the API.
 db.raw.prepare('UPDATE elections SET opens_at=?,closes_at=?,nomination_ends=? WHERE id=?').run(iso(-1),iso(73),iso(-2),eid);
 const cid=db.raw.prepare('SELECT id FROM candidates WHERE election_id=?').get(eid).id;
 assert.equal((await owner.call('/api/elections/'+eid+'/candidate','POST',{candidate_id:cid,approved:true,reason:'Approved after opening boundary.'})).status,409);
 db.raw.prepare('UPDATE candidates SET approved=1 WHERE id=?').run(cid);
 assert.equal((await owner.call('/api/elections/'+eid+'/open','POST',{})).status,200);
 assert.equal((await alice.call('/api/elections/'+eid)).data.eligible,true);
 const voted=await alice.call('/api/elections/'+eid+'/vote','POST',{choices:[cid]});assert.equal(voted.status,201);assert.match(voted.data.receipt,/^[a-f0-9]{32}$/);
 const originalSecret=env.BALLOT_SECRET;env.BALLOT_SECRET='accidentally-rotated-secret';
 assert.equal((await alice.call('/api/elections/'+eid+'/vote','POST',{choices:[cid]})).status,503);
 env.BALLOT_SECRET=originalSecret;
 assert.equal((await alice.call('/api/elections/'+eid+'/vote','POST',{choices:[cid]})).status,409);
 assert.equal((await bob.call('/api/elections/'+eid+'/vote','POST',{choices:[cid]})).status,403);
 const live=(await owner.call('/api/elections/'+eid)).data;assert.equal(live.results,null);assert.equal('ballots' in live,false);
 assert.equal((await owner.call('/api/elections/'+eid+'/certify','POST',{})).status,409);
 const receipt=(await anon.call('/api/receipts?receipt='+voted.data.receipt)).data;assert.equal(receipt.title,data.title);assert.equal('choices' in receipt,false);
 db.raw.prepare('UPDATE elections SET closes_at=? WHERE id=?').run(iso(-.1),eid);
 assert.equal((await alice.call('/api/elections/'+eid+'/vote','POST',{choices:[cid]})).status,409);
 assert.equal((await anon.call('/api/elections/'+eid)).data.results.turnout,1);
 assert.equal((await owner.call('/api/elections/'+eid+'/certify','POST',{})).status,200);
 const term=db.raw.prepare('SELECT * FROM terms WHERE election_id=?').get(eid);assert.equal(term.user_id,aliceId);assert.equal(term.starts_at,start);assert.equal(term.ends_at,addMonths(start,5));
 assert.equal((await owner.call('/api/elections/'+eid+'/certify','POST',{})).status,409);
});
test('vote counting handles ties, reopen nominations, multi-seat approval and two-thirds threshold',()=>{
 const cs=[{id:'a',username:'Alice'},{id:'b',username:'Bob'},{id:'c',username:'Carol'}],ballots=choices=>choices.map(c=>({choices:JSON.stringify(c)}));
 assert.deepEqual(tally({kind:'governor'},cs,ballots([['a'],['b']])).winners,[]);
 assert.deepEqual(tally({kind:'governor'},cs,ballots([['a'],['reopen']])).winners,[]);
 assert.deepEqual(tally({kind:'assembly',seats:2},cs,ballots([['a','b'],['a','c']])).winners,[]);
 assert.deepEqual(tally({kind:'assembly',seats:2},cs,ballots([['a','b'],['a','b'],['c']])).winners,['a','b']);
 assert.deepEqual(tally({kind:'referendum',threshold:'two_thirds'},[],ballots([['yes'],['yes'],['no']])).winners,['yes']);
 assert.deepEqual(tally({kind:'referendum',threshold:'two_thirds'},[],ballots([['yes'],['no']])).winners,[]);
});
test('recovery rotates codes, revokes sessions, and never exposes a stored plaintext code',async()=>{
 const fresh=client();const r=await fresh.register('RecoverMe');assert.equal(r.status,201);
 const uid=(await fresh.call('/api/me')).data.user.id,stored=db.raw.prepare('SELECT recovery_hash FROM users WHERE id=?').get(uid);assert.equal(stored.recovery_hash,await sha(r.data.recovery_code));
 const reset=await anon.call('/api/auth/recover','POST',{username:'RecoverMe',code:r.data.recovery_code,password:'a-new-password-123'});assert.equal(reset.status,200);assert.notEqual(reset.data.recovery_code,r.data.recovery_code);
 assert.equal((await fresh.call('/api/me')).data.user,null);
 assert.equal((await anon.call('/api/auth/recover','POST',{username:'RecoverMe',code:r.data.recovery_code,password:'another-password-123'})).status,400);
 assert.equal((await fresh.call('/api/auth/login','POST',{username:'RecoverMe',password:'a-new-password-123'})).status,200);
});
test('only xKaelz appoints Electoral Officers even out of office; officers edit pages and see confidential records',async()=>{
 const oldTerm=db.raw.prepare("SELECT * FROM terms WHERE user_id=? AND office='governor'").get(ownerId);
 db.raw.prepare('UPDATE terms SET ends_at=? WHERE id=?').run('2026-01-01T00:00:00.000Z',oldTerm.id);
 assert.equal((await owner.call('/api/me')).data.user.governor,false);
 assert.equal((await owner.call('/api/admin/users/'+bobId,'PATCH',{site_role:'resident',electoral_officer:true,suspended:false,reason:'Appointed Electoral Officer by xKaelz.'})).status,200);
 assert.equal((await bob.call('/api/me')).data.user.electoral_officer,true);
 assert.equal((await bob.call('/api/admin/users')).status,200);
 const queue=await bob.call('/api/admin/requests');assert.equal(queue.status,200);
 const confidential=await bob.call('/api/requests/'+queue.data[0].id);assert.equal(confidential.status,200);assert.ok(confidential.data.answers.rules);
 const players=(await bob.call('/api/admin/users')).data;assert.equal('password_hash' in players[0],false);assert.equal('recovery_hash' in players[0],false);
 const p=(await bob.call('/api/pages/planning-act')).data;
 assert.equal((await bob.call('/api/pages/planning-act','PUT',{...p,reason:'Electoral Officer editorial review.'})).status,200);
 assert.equal((await bob.call('/api/admin/elections','POST',{})).status,400); // passes officer access, fails validation
 assert.equal((await bob.call('/api/admin/users/'+aliceId,'PATCH',{site_role:'resident',electoral_officer:true,reason:'Unauthorized officer appointment.'})).status,403);
 assert.equal((await owner.call('/api/admin/users/'+bobId,'PATCH',{site_role:'resident',electoral_officer:false,suspended:false,reason:'Officer appointment ended by xKaelz.'})).status,200);
 assert.equal((await bob.call('/api/admin/requests')).status,403);
 assert.equal((await owner.call('/api/admin/users/'+ownerId,'PATCH',{site_role:'resident',electoral_officer:false,suspended:true,reason:'Attempt to remove permanent founding officer.'})).status,403);
 db.raw.prepare('UPDATE terms SET ends_at=? WHERE id=?').run(oldTerm.ends_at,oldTerm.id);
});
test('election pagination stays inside Cloudflare Free D1 query limits',async()=>{
 for(let i=0;i<9;i++)db.raw.prepare("INSERT INTO elections (id,title,kind,question,status,nomination_ends,opens_at,closes_at,starts_at,created_at) VALUES (?,?,'referendum','A public question','open',?,?,?,?,?)").run(crypto.randomUUID(),'Archived referendum '+i,'2025-01-01T00:00:00.000Z','2025-01-02T00:00:00.000Z','2025-01-06T00:00:00.000Z','2025-01-07T00:00:00.000Z','2026-11-26T00:00:00.000Z');
 let count=0;const monitored={...env,DB:{prepare(sql){count++;return db.prepare(sql);},batch(ops){return db.batch(ops);}}};
 const response=await worker.fetch(new Request('https://government.test/api/elections'),monitored);
 assert.equal(response.status,200);assert.equal((await response.json()).length,8);assert.ok(count<=50,`Used ${count} queries`);
 const next=await anon.call('/api/elections?page=1');assert.equal(next.data.length,2);
});
