// Local development/test adapter only. Production uses Cloudflare D1.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
export function database(path=':memory:',options={}) {
 const db=new DatabaseSync(path);db.exec('PRAGMA foreign_keys=ON;');
 db.exec('CREATE TABLE IF NOT EXISTS local_migrations(name TEXT PRIMARY KEY);');
 for(const name of options.migrate===false?[]:readdirSync(new URL('../migrations/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort()){
   if(db.prepare('SELECT name FROM local_migrations WHERE name=?').get(name))continue;
   db.exec('BEGIN');try{db.exec(readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8'));db.prepare('INSERT INTO local_migrations VALUES (?)').run(name);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 }
 function prepare(sql){let args=[];return {bind(...values){args=values;return this;},async first(column){const r=db.prepare(sql).get(...args);return column?r?.[column]??null:r??null;},async all(){return {results:db.prepare(sql).all(...args)};},async run(){const r=db.prepare(sql).run(...args);return {success:true,meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}};}};}
 return {prepare,async batch(ops){db.exec('BEGIN');try{const out=[];for(const op of ops)out.push(await op.run());db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}},raw:db,close(){db.close();}};
}
