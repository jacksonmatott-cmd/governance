import {forms, departments} from './content.js';

const encoder = new TextEncoder();
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const random = (size=32) => [...crypto.getRandomValues(new Uint8Array(size))].map(v=>v.toString(16).padStart(2,'0')).join('');
export const sha = async v => [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(v)))].map(v=>v.toString(16).padStart(2,'0')).join('');
export async function passwordHash(password,salt) {
 const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:100000,hash:'SHA-256'},key,256);
 return [...new Uint8Array(bits)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
export function safeEqual(a,b) { if(typeof a!=='string'||typeof b!=='string') return false; let x=a.length^b.length; for(let i=0;i<Math.max(a.length,b.length);i++)x|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return x===0; }
export function addMonths(iso,months) {
 const d=new Date(iso),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months);
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));return d.toISOString();
}
class HttpError extends Error { constructor(status,message){super(message);this.status=status;} }
const fail=(status,msg)=>{throw new HttpError(status,msg);};
const stmt=(env,sql,...args)=>env.DB.prepare(sql).bind(...args);
const one=(env,sql,...args)=>stmt(env,sql,...args).first();
const all=async(env,sql,...args)=>(await stmt(env,sql,...args).all()).results;
const run=(env,sql,...args)=>stmt(env,sql,...args).run();
const audit=(env,user,action,target,detail='')=>stmt(env,'INSERT INTO audit VALUES (?,?,?,?,?,?)',id(),user?.username||'System',action,target,detail,now());
const notify=(env,userId,body,link)=>stmt(env,'INSERT INTO notifications VALUES (?,?,?,?,0,?)',id(),userId,body,link,now());
function text(v,name,min=1,max=1000){if(typeof v!=='string'||v.trim().length<min||v.trim().length>max)fail(400,`${name} must contain ${min}–${max} characters.`);return v.trim();}
function choice(v,values,name='Selection'){if(!values.includes(v))fail(400,`Invalid ${name.toLowerCase()}.`);return v;}
function password(v){if(typeof v!=='string'||v.length<8||v.length>128)fail(400,'Use a password of 8–128 characters.');return v;}
function date(v,label){if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(v)||!Number.isFinite(Date.parse(v)))fail(400,`Enter a valid ${label} as an ISO UTC timestamp ending in Z.`);const iso=new Date(v).toISOString();if(iso.replace('.000Z','Z')!==v.replace('.000Z','Z'))fail(400,`The ${label} is not a valid calendar date.`);return iso;}
async function jsonBody(req){
 if(!req.headers.get('content-type')?.startsWith('application/json'))fail(415,'Send JSON data.');
 const reader=req.body?.getReader();let total=0,chunks=[];
 if(!reader)fail(400,'Missing request data.');
 for(;;){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>32768){await reader.cancel();fail(413,'Submission exceeds 32 KB.');}chunks.push(value);}
 try{const bytes=new Uint8Array(total);let p=0;for(const c of chunks){bytes.set(c,p);p+=c.length;}const b=JSON.parse(new TextDecoder().decode(bytes));if(!b||typeof b!=='object'||Array.isArray(b))throw Error();return b;}catch{fail(400,'Invalid JSON submission.');}
}
async function rate(env,req,scope,max=30){
 const ip=req.headers.get('CF-Connecting-IP')||'local';
 const key=await sha(`${env.BALLOT_SECRET}:${ip}:${scope}:${Math.floor(Date.now()/300000)}`);
 const row=await one(env,'INSERT INTO rate_limits VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count',key,Date.now()+300000);
 if(row.count>max)fail(429,'Too many attempts. Try again in five minutes.');
}
async function voterKey(env,userId,electionId){
 const key=await crypto.subtle.importKey('raw',encoder.encode(env.BALLOT_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(`${electionId}:${userId}`)))].map(v=>v.toString(16).padStart(2,'0')).join('');
}
async function checkBallotSecret(env){
 if(!env.BALLOT_SECRET)fail(503,'Ballot security is not configured.');
 const fingerprint=await sha(env.BALLOT_SECRET);
 await run(env,"INSERT OR IGNORE INTO settings VALUES ('ballot_key_fingerprint',?)",fingerprint);
 const stored=await one(env,"SELECT value FROM settings WHERE key='ballot_key_fingerprint'");
 if(!safeEqual(stored.value,fingerprint))fail(503,'The ballot key does not match this database. The operator must restore the original BALLOT_SECRET before voting can continue.');
}
async function userFromRequest(env,req){
 const raw=req.headers.get('cookie')?.match(/(?:^|;\s*)civic_session=([a-f0-9]{64})(?:;|$)/)?.[1];
 if(!raw)return null;
 const u=await one(env,'SELECT u.*,s.csrf,s.token_hash FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?',await sha(raw),now());
 if(!u||u.suspended)return null;
 u.governor=!!await one(env,"SELECT id FROM terms WHERE user_id=? AND office='governor' AND starts_at<=? AND ends_at>?",u.id,now(),now());
 return u;
}
const requireUser=u=>{if(!u)fail(401,'Sign in to continue.');return u;};
const owner=u=>{requireUser(u);if(u.site_role!=='admin')fail(403,'Only the site owner can do that.');};
const electoral=u=>{requireUser(u);if(!u.electoral_officer&&u.site_role!=='admin')fail(403,'Electoral Officer access is required.');};
const editor=u=>{requireUser(u);if(!u.governor&&!u.electoral_officer&&u.site_role!=='admin')fail(403,'Governor, Electoral Officer, or site administrator access is required.');};
const service=u=>{requireUser(u);if(!u.governor&&!u.electoral_officer&&!['admin','clerk'].includes(u.site_role))fail(403,'Government service staff access is required.');};
const moderator=u=>{requireUser(u);if(!u.governor&&!u.electoral_officer&&!['admin','moderator'].includes(u.site_role))fail(403,'Forum moderator access is required.');};
function publicUser(u){if(!u)return null;return {id:u.id,username:u.username,mc_name:u.mc_name,mc_uuid:u.mc_uuid,verification_code:u.verification_code,citizen_status:u.citizen_status,verified:!!u.verified,site_role:u.site_role,electoral_officer:!!u.electoral_officer,governor:!!u.governor,csrf:u.csrf};}
async function newSession(env,userId,req){
 const raw=random(),csrf=random(),expires=new Date(Date.now()+7*86400000).toISOString();
 await env.DB.batch([stmt(env,'DELETE FROM sessions WHERE expires_at<=?',now()),stmt(env,'DELETE FROM rate_limits WHERE expires_at<?',Date.now()),stmt(env,'INSERT INTO sessions VALUES (?,?,?,?)',await sha(raw),userId,csrf,expires)]);
 const secure=new URL(req.url).protocol==='https:'?'; Secure':'';
 return {csrf,cookie:`civic_session=${raw}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800${secure}`};
}
const result=(data={},status=200,headers={})=>Response.json(data,{status,headers});

export function tally(election,candidates,ballots){
 const options=election.kind==='referendum'?[{id:'yes',name:'Yes'},{id:'no',name:'No'}]:[...candidates.map(c=>({id:c.id,name:c.username})),{id:'reopen',name:'Reopen nominations'}];
 const counts=new Map(options.map(o=>[o.id,0]));
 for(const ballot of ballots)for(const c of JSON.parse(ballot.choices))if(counts.has(c))counts.set(c,counts.get(c)+1);
 const totals=options.map(o=>({...o,votes:counts.get(o.id)})).sort((a,b)=>b.votes-a.votes||a.id.localeCompare(b.id));
 let winners=[],outcome='No ballots were cast. A new election is required.';
 if(ballots.length&&election.kind==='referendum'){
   const yes=counts.get('yes'),no=counts.get('no');const passed=election.threshold==='two_thirds'?yes*3>=(yes+no)*2:yes>no;
   outcome=passed?'The referendum passed.':'The referendum did not pass.';winners=passed?['yes']:[];
 }else if(ballots.length){
   const seats=election.kind==='assembly'?election.seats:1;
   const ranked=totals.filter(o=>o.id!=='reopen'&&o.votes>0);
   const selected=ranked.slice(0,seats),cut=selected.at(-1)?.votes||0;
   const tied=selected.length===seats&&ranked[seats]?.votes===cut;
   if(!selected.length||counts.get('reopen')>=cut)outcome='Reopen nominations. No office holder is certified.';
   else if(tied)outcome='A winning tie requires a new election. No office holder is certified.';
   else {winners=selected.map(o=>o.id);outcome=`Elected: ${selected.map(o=>o.name).join(', ')}.`;}
 }
 return {totals,turnout:ballots.length,winners,outcome};
}
async function electionDetail(env,e,u){
 const candidates=await all(env,'SELECT c.id,c.platform,c.approved,u.username FROM candidates c JOIN users u ON u.id=c.user_id WHERE election_id=? ORDER BY u.username',e.id);
 const closed=now()>=e.closes_at;
 const roll=await one(env,'SELECT COUNT(*) AS count FROM electoral_roll WHERE election_id=?',e.id);
 const eligible=u?!!await one(env,'SELECT user_id FROM electoral_roll WHERE election_id=? AND user_id=?',e.id,u.id):false;
 const voted=u?!!await one(env,'SELECT id FROM ballots WHERE election_id=? AND voter_key=?',e.id,await voterKey(env,u.id,e.id)):false;
 const results=e.results?JSON.parse(e.results):closed&&e.status!=='nominations'?tally(e,candidates.filter(c=>c.approved),await all(env,'SELECT choices FROM ballots WHERE election_id=?',e.id)):null;
 return {...e,results,candidates:candidates.filter(c=>c.approved||u?.electoral_officer||u?.site_role==='admin'),eligible,voted,electorate:roll.count,phase:closed?(e.status==='nominations'?'never opened':e.status==='open'?'awaiting certification':e.status):e.status};
}
async function getRequest(env,rid,u){
 requireUser(u);const r=await one(env,'SELECT r.*,u.username FROM requests r JOIN users u ON u.id=r.user_id WHERE r.id=?',rid);
 if(!r)fail(404,'Request not found.');if(r.user_id!==u.id)service(u);
 r.answers=JSON.parse(r.answers);r.messages=await all(env,'SELECT m.id,m.body,m.created_at,u.username FROM request_messages m JOIN users u ON u.id=m.user_id WHERE m.request_id=? ORDER BY m.created_at',rid);return r;
}

async function api(req,env){
 const url=new URL(req.url),path=url.pathname,method=req.method;
 if(!env.DB)fail(503,'Database binding is missing. Run npm run setup to finish deployment.');
 let u=await userFromRequest(env,req),body={};
 if(method!=='GET'&&method!=='HEAD'){
   if(req.headers.get('origin')!==url.origin)fail(403,'This action must be submitted from this website.');
   body=await jsonBody(req);
   if(!['/api/auth/register','/api/auth/login','/api/auth/recover'].includes(path)){
     requireUser(u);if(!safeEqual(req.headers.get('x-csrf-token'),u.csrf))fail(403,'Your security token expired. Reload and try again.');
     await rate(env,req,'write',90);
   }
 }
 if(method==='GET'&&path==='/api/bootstrap'){
   const site=JSON.parse((await one(env,"SELECT value FROM settings WHERE key='site'")).value);
   const [pages,officials,threads,elections]=await Promise.all([
     all(env,'SELECT slug,title,category,summary,updated_at FROM pages ORDER BY category,title'),
     all(env,'SELECT t.*,u.username FROM terms t JOIN users u ON u.id=t.user_id WHERE ends_at>? ORDER BY starts_at',now()),
     all(env,'SELECT t.id,t.title,t.category,t.updated_at,COALESCE(u.username,\'Government\') AS username FROM threads t LEFT JOIN users u ON u.id=t.author_id WHERE t.hidden=0 ORDER BY t.pinned DESC,t.updated_at DESC LIMIT 5'),
     all(env,'SELECT id,title,kind,status,opens_at,closes_at,starts_at FROM elections ORDER BY created_at DESC LIMIT 5')
   ]);
   return result({site,pages,departments,forms,user:publicUser(u),officials,threads,elections,serverTime:now(),setup:!await one(env,"SELECT id FROM users WHERE site_role='admin'")});
 }
 if(method==='GET'&&path==='/api/me')return result({user:publicUser(u)});
 if(method==='POST'&&path==='/api/auth/register'){
   if(!env.BALLOT_SECRET||!env.BOOTSTRAP_TOKEN)fail(503,'The operator must configure the two setup secrets first.');
   await rate(env,req,'register',6);
   const username=text(body.username,'Username',3,24);if(!/^[a-zA-Z0-9_]+$/.test(username))fail(400,'Use letters, digits, or underscores in your username.');
   const mc=text(body.mc_name,'Minecraft name',3,16);if(!/^[a-zA-Z0-9_]+$/.test(mc))fail(400,'Enter a Java Minecraft name. Bedrock linking requires a staff-reviewed Java-compatible account alias.');
   const reserved=username.toLowerCase()==='xkaelz';
   if(reserved&&!safeEqual(await sha(String(body.setup_key||'')),await sha(env.BOOTSTRAP_TOKEN)))fail(403,'xKaelz is reserved. Enter your private owner setup key.');
   password(body.password);const salt=random(16),recovery=random(24),uid=id(),start=now();
   const ops=[stmt(env,'INSERT INTO users (id,username,password_hash,salt,recovery_hash,mc_name,verification_code,site_role,electoral_officer,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',uid,reserved?'xKaelz':username,await passwordHash(body.password,salt),salt,await sha(recovery),mc,random(6),reserved?'admin':'resident',reserved?1:0,start)];
   if(reserved)ops.push(stmt(env,'INSERT INTO terms VALUES (?,?,?,?,?,?,NULL)',id(),uid,'governor',start,addMonths(start,5),'Founding appointment'),audit(env,{username:'xKaelz'},'founding_governor','xKaelz','Initial five-calendar-month term created.'));
   try{await env.DB.batch(ops);}catch(e){if(/UNIQUE/i.test(e.message))fail(409,'That username is already registered.');throw e;}
   const s=await newSession(env,uid,req);return result({message:'Account created. Save your recovery code now.',recovery_code:recovery,csrf:s.csrf},201,{'Set-Cookie':s.cookie});
 }
 if(method==='POST'&&path==='/api/auth/login'){
   await rate(env,req,'login',12);const username=text(body.username,'Username',1,24);password(body.password);
   const user=await one(env,'SELECT * FROM users WHERE username=?',username);
   const hash=await passwordHash(body.password,user?.salt||'0'.repeat(32));
   if(!user||!safeEqual(hash,user.password_hash)||user.suspended)fail(401,'Username or password is incorrect, or the account is suspended.');
   const s=await newSession(env,user.id,req);return result({csrf:s.csrf},200,{'Set-Cookie':s.cookie});
 }
 if(method==='POST'&&path==='/api/auth/recover'){
   await rate(env,req,'recover',6);const username=text(body.username,'Username',1,24),code=text(body.code,'Recovery code',1,100);password(body.password);
   const user=await one(env,'SELECT * FROM users WHERE username=?',username);
   if(!user||!safeEqual(await sha(code),user.recovery_hash))fail(400,'The username and recovery code do not match.');
   const salt=random(16),newCode=random(24),oldHash=await sha(code);
   // A single guarded write consumes the old code. Concurrent reuse cannot succeed.
   const changed=await run(env,'UPDATE users SET password_hash=?,salt=?,recovery_hash=? WHERE id=? AND recovery_hash=?',await passwordHash(body.password,salt),salt,await sha(newCode),user.id,oldHash);
   if(!changed.meta.changes)fail(409,'This recovery code was already used.');
   await run(env,'DELETE FROM sessions WHERE user_id=?',user.id);return result({message:'Password reset. Save your replacement recovery code, then sign in.',recovery_code:newCode});
 }
 if(method==='POST'&&path==='/api/auth/logout'){await run(env,'DELETE FROM sessions WHERE token_hash=?',u.token_hash);return result({},200,{'Set-Cookie':'civic_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure'});}
 if(method==='GET'&&path==='/api/pages')return result(await all(env,'SELECT slug,title,category,summary,updated_at FROM pages ORDER BY category,title'));
 const pageMatch=path.match(/^\/api\/pages\/([a-z0-9-]+)$/);
 if(pageMatch){
   const p=await one(env,'SELECT * FROM pages WHERE slug=?',pageMatch[1]);if(!p)fail(404,'Page not found.');
   if(method==='GET'){const versions=await all(env,'SELECT id,title,summary,body,editor,reason,created_at FROM page_versions WHERE slug=? ORDER BY created_at DESC LIMIT 30',p.slug);return result({...p,versions});}
   if(method==='PUT'){
     editor(u);const title=text(body.title,'Title',3,140),summary=text(body.summary,'Summary',3,300),content=text(body.body,'Page content',20,24000),reason=text(body.reason,'Edit reason or enactment reference',5,500);
     if(body.updated_at!==p.updated_at)fail(409,'Another editor changed this page. Reload before saving.');
     const stamp=now();const changed=await env.DB.batch([
       stmt(env,'INSERT INTO page_versions SELECT ?,slug,title,summary,body,?,?,? FROM pages WHERE slug=? AND updated_at=?',id(),u.username,reason,stamp,p.slug,p.updated_at),
       stmt(env,'UPDATE pages SET title=?,summary=?,body=?,updated_at=?,updated_by=? WHERE slug=? AND updated_at=?',title,summary,content,stamp,u.username,p.slug,p.updated_at),
       audit(env,u,'page_updated',p.slug,reason)
     ]);if(!changed[1].meta.changes)fail(409,'This page changed while saving. Reload.');return result({message:'Page updated. The previous version is preserved.'});
   }
 }
 if(method==='GET'&&path==='/api/requests'){requireUser(u);return result(await all(env,'SELECT id,type,subject,status,created_at,updated_at FROM requests WHERE user_id=? ORDER BY created_at DESC LIMIT 100',u.id));}
 if(method==='POST'&&path==='/api/requests'){
   const spec=forms.find(f=>f.id===body.type);if(!spec)fail(400,'Choose a valid form.');
   if(spec.id==='citizenship'&&(u.citizen_status==='approved'||await one(env,"SELECT id FROM requests WHERE user_id=? AND type='citizenship' AND status NOT IN ('rejected','closed')",u.id)))fail(409,'Your citizenship is already approved or has an application in progress. Use My requests to follow it.');
   const subject=text(body.subject,'Subject',3,140),answers={};
   for(const f of spec.fields){const value=body.answers?.[f.key];if(f.type==='checkbox'){if(f.required&&value!==true)fail(400,`Please confirm: ${f.label}`);answers[f.key]=value===true;continue;}if(!f.required&&!value){answers[f.key]='';continue;}
     const v=text(value,f.label,1,3000);if(f.type==='select')choice(v,f.options,f.label);if(f.type==='url'&&!/^https:\/\//i.test(v))fail(400,'Evidence links must use https://.');if(f.type==='number'&&(!/^\d+$/.test(v)||Number(v)>100000000))fail(400,'Enter a positive amount under 100,000,001 credits.');answers[f.key]=v;
   }
   const rid=id();await env.DB.batch([stmt(env,'INSERT INTO requests VALUES (?,?,?,?,?,\'submitted\',?,?)',rid,u.id,spec.id,subject,JSON.stringify(answers),now(),now()),notify(env,u.id,`Your ${spec.name.toLowerCase()} request was received.`,`/requests/${rid}`)]);return result({id:rid},201);
 }
 const requestMatch=path.match(/^\/api\/requests\/([a-zA-Z0-9-]+)$/);
 if(requestMatch){
   const r=await getRequest(env,requestMatch[1],u);
   if(method==='GET')return result(r);
   if(method==='POST'){
     const message=text(body.body,'Reply',1,5000);await env.DB.batch([stmt(env,'INSERT INTO request_messages VALUES (?,?,?,?,?)',id(),r.id,u.id,message,now()),stmt(env,'UPDATE requests SET updated_at=? WHERE id=?',now(),r.id),...(r.user_id!==u.id?[notify(env,r.user_id,'Government staff replied to your request.',`/requests/${r.id}`)]:[])]);return result({message:'Reply sent.'});
   }
   if(method==='PATCH'){
     service(u);const status=choice(body.status,['submitted','in_review','needs_information','approved','rejected','closed']);const note=text(body.reason,'Decision reason',5,3000);
     if(r.type==='citizenship'&&status==='approved'){
       if(r.user_id===u.id&&u.site_role!=='admin')fail(403,'Ask another staff member to approve your citizenship.');
       const applicant=await one(env,'SELECT verified,mc_uuid FROM users WHERE id=?',r.user_id);if(!applicant.verified||!applicant.mc_uuid)fail(409,'Verify the applicant’s Minecraft identity in Users before approving citizenship.');
     }
     await env.DB.batch([stmt(env,'UPDATE requests SET status=?,updated_at=? WHERE id=?',status,now(),r.id),stmt(env,'INSERT INTO request_messages VALUES (?,?,?,?,?)',id(),r.id,u.id,note,now()),...(r.type==='citizenship'&&['approved','rejected'].includes(status)?[stmt(env,'UPDATE users SET citizen_status=? WHERE id=?',status,r.user_id)]:[]),notify(env,r.user_id,`Your request is now ${status.replaceAll('_',' ')}.`,`/requests/${r.id}`),audit(env,u,'request_decided',r.id,'Private service decision recorded.')]);return result({message:'Decision recorded.'});
   }
 }
 if(method==='GET'&&path==='/api/forums'){
   const categories=await all(env,'SELECT c.*,(SELECT COUNT(*) FROM threads t WHERE t.category=c.slug AND t.hidden=0) AS count FROM categories c');
   const category=url.searchParams.get('category')||'',q=(url.searchParams.get('q')||'').slice(0,100),page=Math.max(0,Math.min(10000,Number(url.searchParams.get('page'))||0));
   const threads=await all(env,"SELECT t.*,COALESCE(u.username,'Government') AS username,(SELECT COUNT(*) FROM posts p WHERE p.thread_id=t.id AND p.hidden=0) AS replies FROM threads t LEFT JOIN users u ON u.id=t.author_id WHERE t.hidden=0 AND (?='' OR t.category=?) AND (?='' OR t.title LIKE ? ESCAPE '\\' OR t.body LIKE ? ESCAPE '\\') ORDER BY t.pinned DESC,t.updated_at DESC LIMIT 25 OFFSET ?",category,category,q,'%'+q.replace(/[\\%_]/g,'\\$&')+'%','%'+q.replace(/[\\%_]/g,'\\$&')+'%',page*25);
   return result({categories,threads,page});
 }
 if(method==='POST'&&path==='/api/threads'){
   if(!u.verified)fail(403,'Ask staff to verify your Minecraft identity before posting.');
   const cat=text(body.category,'Category',1,50);if(!await one(env,'SELECT slug FROM categories WHERE slug=?',cat))fail(400,'Unknown category.');
   if(['announcements','court'].includes(cat))editor(u);
   const tid=id();await run(env,'INSERT INTO threads (id,category,author_id,title,body,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',tid,cat,u.id,text(body.title,'Title',3,140),text(body.body,'Post',5,10000),now(),now());return result({id:tid},201);
 }
 const threadMatch=path.match(/^\/api\/threads\/([a-zA-Z0-9-]+)$/);
 if(threadMatch){
   const t=await one(env,"SELECT t.*,COALESCE(u.username,'Government') AS username FROM threads t LEFT JOIN users u ON u.id=t.author_id WHERE t.id=?",threadMatch[1]);if(!t||t.hidden)fail(404,'Discussion not found.');
   if(method==='GET'){t.posts=await all(env,'SELECT p.id,p.body,p.created_at,u.username FROM posts p JOIN users u ON u.id=p.author_id WHERE p.thread_id=? AND p.hidden=0 ORDER BY p.created_at LIMIT 250',t.id);return result(t);}
   if(method==='POST'){
     if(!u.verified)fail(403,'Verify your Minecraft identity before replying.');if(t.locked)fail(409,'This discussion is locked.');
     await env.DB.batch([stmt(env,'INSERT INTO posts VALUES (?,?,?,?,0,?)',id(),t.id,u.id,text(body.body,'Reply',1,5000),now()),stmt(env,'UPDATE threads SET updated_at=? WHERE id=?',now(),t.id)]);return result({message:'Reply posted.'});
   }
   if(method==='PATCH'){
     moderator(u);const reason=text(body.reason,'Moderation reason',5,500);await env.DB.batch([stmt(env,'UPDATE threads SET pinned=?,locked=?,hidden=? WHERE id=?',body.pinned===true?1:0,body.locked===true?1:0,body.hidden===true?1:0,t.id),audit(env,u,'thread_moderated',t.id,reason)]);return result({message:'Moderation recorded.'});
   }
 }
 if(method==='POST'&&path==='/api/reports'){
   const tid=text(body.thread_id,'Discussion ID',1,60);if(!await one(env,'SELECT id FROM threads WHERE id=?',tid))fail(404,'Discussion not found.');
   await run(env,'INSERT INTO reports VALUES (?,?,?,?,0,?)',id(),tid,u.id,text(body.reason,'Report reason',5,1000),now());return result({message:'Report sent privately to moderators.'},201);
 }
 if(method==='GET'&&path==='/api/elections'){
   // Eight detailed contests remain below the Free plan's 50-query limit,
   // including authenticated roll/receipt checks and closed-election counts.
   const page=Math.max(0,Math.min(10000,Number(url.searchParams.get('page'))||0));
   const rows=await all(env,'SELECT * FROM elections ORDER BY created_at DESC LIMIT 8 OFFSET ?',Math.floor(page)*8);const elections=[];for(const e of rows)elections.push(await electionDetail(env,e,u));return result(elections);
 }
 const electionMatch=path.match(/^\/api\/elections\/([a-f0-9-]+)(?:\/(nominate|vote|open|certify|candidate))?$/);
 if(electionMatch){
   const e=await one(env,'SELECT * FROM elections WHERE id=?',electionMatch[1]);if(!e)fail(404,'Election not found.');const action=electionMatch[2];
   if(method==='GET'&&!action)return result(await electionDetail(env,e,u));
   if(method==='POST'&&action==='nominate'){
     if(e.kind==='referendum'||e.status!=='nominations'||now()>=e.nomination_ends)fail(409,'Nominations are closed.');
     if(!u.verified||u.citizen_status!=='approved')fail(403,'Candidates must be verified citizens.');
     const conflicts=await one(env,'SELECT office FROM terms WHERE user_id=? AND office<>? AND ends_at>?',u.id,e.kind,e.starts_at);if(conflicts)fail(409,'You cannot hold both Governor and Assembly office. Resolve the conflicting term before standing.');
     try{await run(env,'INSERT INTO candidates VALUES (?,?,?,?,0)',id(),e.id,u.id,text(body.platform,'Platform',20,6000));}catch(err){if(/UNIQUE/.test(err.message))fail(409,'You already filed a nomination.');throw err;}return result({message:'Nomination filed for eligibility review.'},201);
   }
   if(method==='POST'&&action==='candidate'){
     electoral(u);if(e.status!=='nominations'||now()>=e.opens_at)fail(409,'Candidate changes are frozen.');const c=await one(env,'SELECT * FROM candidates WHERE id=? AND election_id=?',body.candidate_id,e.id);if(!c)fail(404,'Candidate not found.');
     const reason=text(body.reason,'Eligibility decision reason',5,500);await env.DB.batch([stmt(env,'UPDATE candidates SET approved=? WHERE id=?',body.approved===true?1:0,c.id),audit(env,u,'candidate_reviewed',e.id,reason),notify(env,c.user_id,'Your election nomination was reviewed.',`/elections/${e.id}`)]);return result({message:'Candidate review saved.'});
   }
   if(method==='POST'&&action==='open'){
     electoral(u);const minimumHours=e.kind==='referendum'&&e.threshold==='two_thirds'?168:72;if(e.status!=='nominations'||now()<e.opens_at||now()>=e.closes_at||Date.parse(e.closes_at)-Date.now()<minimumHours*3600000)fail(409,`Open at the scheduled time with at least ${minimumHours} hours of polling remaining. If missed, create a replacement contest.`);
     await checkBallotSecret(env);
     const candidates=await all(env,'SELECT c.*,u.verified,u.citizen_status,u.suspended FROM candidates c JOIN users u ON u.id=c.user_id WHERE election_id=? AND approved=1',e.id);
     if(e.kind!=='referendum'&&(!candidates.length||candidates.some(c=>!c.verified||c.suspended||c.citizen_status!=='approved')))fail(409,'At least one eligible approved candidate is required.');
     await env.DB.batch([stmt(env,"INSERT OR IGNORE INTO electoral_roll SELECT ?,id FROM users WHERE verified=1 AND citizen_status='approved' AND suspended=0 AND EXISTS(SELECT 1 FROM elections WHERE id=? AND status='nominations')",e.id,e.id),stmt(env,"UPDATE elections SET status='open' WHERE id=? AND status='nominations'",e.id),audit(env,u,'polls_opened',e.id,'Electoral roll and candidate list frozen.')]);return result({message:'Polls open. The electoral roll is frozen.'});
   }
   if(method==='POST'&&action==='vote'){
     await checkBallotSecret(env);if(e.status!=='open'||now()<e.opens_at||now()>=e.closes_at)fail(409,'Polls are not open.');
     if(!u.verified||u.citizen_status!=='approved'||!await one(env,'SELECT user_id FROM electoral_roll WHERE election_id=? AND user_id=?',e.id,u.id))fail(403,'You were not an eligible verified citizen when this poll opened.');
     const choices=body.choices;if(!Array.isArray(choices)||!choices.length||new Set(choices).size!==choices.length||choices.length>(e.kind==='assembly'?e.seats:1))fail(400,'Choose the permitted number of distinct ballot options.');
     const valid=e.kind==='referendum'?['yes','no']:[...(await all(env,'SELECT id FROM candidates WHERE election_id=? AND approved=1',e.id)).map(c=>c.id),'reopen'];
     if(choices.some(c=>!valid.includes(c))||(choices.includes('reopen')&&choices.length!==1))fail(400,'Invalid ballot. Reopen nominations must be selected alone.');
     const receipt=random(16);try{await run(env,'INSERT INTO ballots VALUES (?,?,?,?,?)',id(),e.id,await voterKey(env,u.id,e.id),JSON.stringify(choices),receipt);}catch(err){if(/UNIQUE/.test(err.message))fail(409,'A ballot has already been accepted for your account.');throw err;}return result({message:'Your secret ballot was accepted. Keep this receipt; your choice cannot be changed.',receipt},201);
   }
   if(method==='POST'&&action==='certify'){
     electoral(u);if(e.status!=='open'||now()<e.closes_at)fail(409,'Only a closed poll can be certified.');
     const candidates=await all(env,'SELECT c.*,u.username FROM candidates c JOIN users u ON u.id=c.user_id WHERE election_id=? AND approved=1',e.id),count=tally(e,candidates,await all(env,'SELECT choices FROM ballots WHERE election_id=?',e.id));
     const ops=[stmt(env,"UPDATE elections SET status='certified',results=? WHERE id=? AND status='open'",JSON.stringify(count),e.id)];
     if(e.kind!=='referendum')for(const cid of count.winners){const c=candidates.find(c=>c.id===cid);const ends=addMonths(e.starts_at,e.kind==='governor'?5:2);if(ends<=now())fail(409,'This proposed term has already expired. Organize a new election.');ops.push(stmt(env,'INSERT OR IGNORE INTO terms VALUES (?,?,?,?,?,?,?)',`${e.id}-${c.id}`,c.user_id,e.kind,e.starts_at,ends,'Certified election',e.id));}
     ops.push(audit(env,u,'election_certified',e.id,count.outcome));await env.DB.batch(ops);return result({message:count.outcome,results:count});
   }
 }
 if(method==='POST'&&path==='/api/admin/elections'){
   electoral(u);const kind=choice(body.kind,['governor','assembly','referendum']),title=text(body.title,'Election title',5,140),question=text(body.question,'Description / question',5,5000);
   const nomination_ends=date(body.nomination_ends,'nomination deadline'),opens_at=date(body.opens_at,'poll opening'),closes_at=date(body.closes_at,'poll closing'),starts_at=date(body.starts_at,'inauguration');
   const minimumHours=kind==='referendum'&&body.threshold==='two_thirds'?169:73;
   if(nomination_ends<=now()||opens_at<nomination_ends||Date.parse(closes_at)-Date.parse(opens_at)<minimumHours*3600000||starts_at<closes_at)fail(400,`Use future nominations, opening after nominations, at least ${minimumHours} hours for polling (one hour opening window), and inauguration after closing.`);
   if(kind!=='referendum'){
     if(await one(env,"SELECT id FROM elections WHERE kind=? AND status IN ('nominations','open') AND closes_at>?",kind,now()))fail(409,'An active contest for this office already exists. Finish it first.');
     const latest=await one(env,'SELECT MAX(ends_at) AS ends FROM terms WHERE office=?',kind);
     if(latest?.ends&&latest.ends>now()&&starts_at!==latest.ends)fail(400,`The next regular term must begin exactly ${latest.ends}. Copy the timestamp from the office directory.`);
   }
   const seats=kind==='assembly'?5:1,threshold=body.threshold==='two_thirds'?'two_thirds':'majority',eid=id();
   await env.DB.batch([stmt(env,'INSERT INTO elections (id,title,kind,question,seats,threshold,nomination_ends,opens_at,closes_at,starts_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',eid,title,kind,question,seats,threshold,nomination_ends,opens_at,closes_at,starts_at,now()),audit(env,u,'election_scheduled',eid,title)]);return result({id:eid},201);
 }
 if(method==='GET'&&path==='/api/receipts'){
   const receipt=(url.searchParams.get('receipt')||'').slice(0,64);const r=await one(env,'SELECT b.receipt,e.id AS election_id,e.title FROM ballots b JOIN elections e ON e.id=b.election_id WHERE b.receipt=?',receipt);return result(r||{message:'No accepted ballot matches this receipt.'});
 }
 if(method==='GET'&&path==='/api/transparency')return result({audit:await all(env,"SELECT actor,action,target,detail,created_at FROM audit WHERE action IN ('page_updated','site_updated','election_scheduled','polls_opened','election_certified','founding_governor','ledger_added','thread_moderated') ORDER BY created_at DESC LIMIT 100"),ledger:await all(env,'SELECT * FROM ledger ORDER BY created_at DESC LIMIT 200')});
 if(method==='GET'&&path==='/api/notifications'){requireUser(u);return result(await all(env,'SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 50',u.id));}
 if(method==='POST'&&path==='/api/notifications/read'){await run(env,'UPDATE notifications SET seen=1 WHERE user_id=?',u.id);return result({});}
 if(method==='GET'&&path==='/api/admin/requests'){service(u);return result(await all(env,'SELECT r.id,r.type,r.subject,r.status,r.created_at,u.username FROM requests r JOIN users u ON u.id=r.user_id ORDER BY r.created_at DESC LIMIT 250'));}
 if(method==='GET'&&path==='/api/admin/users'){
   service(u);return result(await all(env,'SELECT id,username,mc_name,mc_uuid,verification_code,verified,citizen_status,site_role,electoral_officer,suspended,created_at FROM users ORDER BY created_at DESC LIMIT 500'));
 }
 const userMatch=path.match(/^\/api\/admin\/users\/([a-f0-9-]+)$/);
 if(method==='PATCH'&&userMatch){
   service(u);const target=await one(env,'SELECT * FROM users WHERE id=?',userMatch[1]);if(!target)fail(404,'Player not found.');const reason=text(body.reason,'Review reason',5,500);
   if(body.action==='verify'){
     if(target.verified)fail(409,'This Minecraft identity is already verified. Contact the owner for a documented identity correction.');
     if(target.id===u.id&&u.site_role!=='admin')fail(403,'Ask another reviewer to verify your identity.');
     const uuid=text(body.mc_uuid,'Minecraft UUID',32,36).replaceAll('-','').toLowerCase();if(!/^[a-f0-9]{32}$/.test(uuid))fail(400,'Enter the Minecraft account’s 32-digit hexadecimal UUID.');
     if(body.witnessed!==true)fail(400,'Witness the verification code in Minecraft before approving.');
     try{await env.DB.batch([stmt(env,'UPDATE users SET mc_uuid=?,verified=1,verification_code=? WHERE id=? AND verified=0',uuid,'Verified',target.id),audit(env,u,'identity_verified',target.id,reason),notify(env,target.id,'Your Minecraft identity is verified. You can now post and complete citizenship.','/account')]);}catch(err){if(/UNIQUE/.test(err.message))fail(409,'That Minecraft UUID is already linked to another account.');throw err;}return result({message:'Identity verified. Citizenship still requires an approved application.'});
   }
   owner(u);if(target.site_role==='admin')fail(403,'The founding owner account cannot be demoted or suspended in this portal.');
   const role=choice(body.site_role,['resident','clerk','moderator']);await env.DB.batch([stmt(env,'UPDATE users SET site_role=?,electoral_officer=?,suspended=? WHERE id=?',role,body.electoral_officer===true?1:0,body.suspended===true?1:0,target.id),...(body.suspended?[stmt(env,'DELETE FROM sessions WHERE user_id=?',target.id)]:[]),audit(env,u,'permissions_changed',target.id,reason)]);return result({message:'Account permissions updated.'});
 }
 if(method==='PUT'&&path==='/api/admin/site'){
   editor(u);const old=JSON.parse((await one(env,"SELECT value FROM settings WHERE key='site'")).value),site={};
   for(const [k,max] of Object.entries({name:70,tagline:140,welcome:240,announcement:1000,serverAddress:100,discordUrl:200})){const v=body[k];if(typeof v!=='string'||v.length>max)fail(400,`Invalid ${k}.`);site[k]=v.trim();}
   if(!site.name||!site.tagline)fail(400,'Name and tagline are required.');if(site.discordUrl&&!/^https:\/\/(?:discord\.gg|discord\.com)\//.test(site.discordUrl))fail(400,'Use a discord.gg or discord.com invite URL.');
   await env.DB.batch([stmt(env,"UPDATE settings SET value=? WHERE key='site'",JSON.stringify({...old,...site})),audit(env,u,'site_updated','site','Public site details updated.')]);return result({message:'Site details saved.'});
 }
 if(method==='POST'&&path==='/api/admin/ledger'){
   editor(u);if(!Number.isSafeInteger(body.amount)||!body.amount||Math.abs(body.amount)>100000000)fail(400,'Amount must be a nonzero integer within 100,000,000 credits.');const lid=id();await env.DB.batch([stmt(env,'INSERT INTO ledger VALUES (?,?,?,?,?,?)',lid,text(body.label,'Description',3,200),body.amount,text(body.category,'Category',3,60),text(body.reference,'Public appropriation reference',3,200),now()),audit(env,u,'ledger_added',lid,'Public treasury entry recorded.')]);return result({message:'Ledger entry published.'},201);
 }
 if(method==='GET'&&path==='/api/admin/reports'){moderator(u);return result(await all(env,'SELECT r.*,u.username FROM reports r JOIN users u ON u.id=r.user_id WHERE r.resolved=0 ORDER BY r.created_at DESC LIMIT 100'));}
 if(method==='POST'&&path==='/api/admin/reports'){
   moderator(u);if(body.post_id){const p=await one(env,'SELECT * FROM posts WHERE id=?',body.post_id);if(!p)fail(404,'Reply not found.');await env.DB.batch([stmt(env,'UPDATE posts SET hidden=1 WHERE id=?',p.id),audit(env,u,'reply_hidden',p.id,text(body.reason,'Reason',5,500))]);return result({message:'Reply hidden.'});}
   await run(env,'UPDATE reports SET resolved=1 WHERE id=?',text(body.id,'Report ID',1,60));return result({message:'Report resolved.'});
 }
 fail(404,'This endpoint does not exist.');
}

export default {async fetch(req,env){
 let response;
 try{if(!new URL(req.url).pathname.startsWith('/api/'))return env.ASSETS.fetch(req);response=await api(req,env);}
 catch(e){if(e instanceof HttpError)response=result({error:e.message},e.status);else{console.error('Government API failure',e.message);const missing=/no such table/.test(e.message);response=result({error:missing?'Database setup is incomplete. Apply the database migrations.':'The service could not complete this action. Please try again.'},503);}}
 const headers=new Headers(response.headers);headers.set('Cache-Control','no-store');headers.set('X-Content-Type-Options','nosniff');headers.set('Referrer-Policy','same-origin');headers.set('X-Frame-Options','DENY');
 return new Response(response.body,{status:response.status,headers});
}};
