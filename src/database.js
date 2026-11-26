import {migrations,migrationVersion} from './migrations.js';

const ready=new WeakMap();
const schemaKey='_governance_schema_version';

async function initialize(db){
 try{
  const existing=await db.prepare('SELECT value FROM settings WHERE key=?').bind(schemaKey).first();
  if(existing?.value===migrationVersion)return;
 }catch(error){if(!/no such table:\s*settings/i.test(error.message))throw error;}

 // Every operation below preserves existing records. The entire batch is a
 // transaction, including the migration history and completion marker.
 for(let attempt=0;attempt<2;attempt++){
  const ops=[db.prepare(`CREATE TABLE IF NOT EXISTS d1_migrations (
   id INTEGER PRIMARY KEY AUTOINCREMENT,
   name TEXT UNIQUE,
   applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
  )`)];
  for(const migration of migrations){
   for(let sql of migration.statements){
    if(/^PRAGMA foreign_keys\s*=/i.test(sql))continue;
    if(/^CREATE (?:TABLE|INDEX) /i.test(sql))sql=sql.replace(/^CREATE (TABLE|INDEX) (?!IF NOT EXISTS)/i,'CREATE $1 IF NOT EXISTS ');
    else if(/^INSERT INTO /i.test(sql))sql=sql.replace(/^INSERT INTO /i,'INSERT OR IGNORE INTO ');
    else if(/^ALTER TABLE /i.test(sql)){
     const add=sql.match(/^ALTER TABLE ([a-z_]+) ADD COLUMN ([a-z_]+) /i);
     if(!add)throw new Error('Unsupported automatic migration. Apply it through Wrangler.');
     const columns=await db.prepare(`PRAGMA table_info(${add[1]})`).all();
     if(columns.results.some(c=>c.name===add[2]))continue;
    }
    ops.push(db.prepare(sql));
   }
   ops.push(db.prepare('INSERT OR IGNORE INTO d1_migrations (name) VALUES (?)').bind(migration.name));
  }
  ops.push(db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(schemaKey,migrationVersion));
  try{await db.batch(ops);return;}
  catch(error){
   // Two cold Worker instances can both observe the legacy column missing.
   // A duplicate-column failure rolls back the losing batch. Recheck once.
   if(attempt===0&&/duplicate column name/i.test(error.message))continue;
   throw error;
  }
 }
}

export function ensureDatabase(db){
 let promise=ready.get(db);
 if(!promise){
  promise=initialize(db).catch(error=>{ready.delete(db);throw error;});
  ready.set(db,promise);
 }
 return promise;
}
