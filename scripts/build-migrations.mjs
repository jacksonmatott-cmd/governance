import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

// Split trusted migration files without splitting semicolons in law text,
// quoted JSON, escaped SQL strings, or comments.
export function splitSql(source){
 const statements=[];let statement='',quote='',lineComment=false,blockComment=false;
 for(let i=0;i<source.length;i++){
  const c=source[i],next=source[i+1];
  if(lineComment){if(c==='\n'){lineComment=false;statement+='\n';}continue;}
  if(blockComment){if(c==='*'&&next==='/'){blockComment=false;i++;statement+=' ';}continue;}
  if(quote){statement+=c;if(c===quote){if(next===quote){statement+=next;i++;}else quote='';}continue;}
  if(c==='-'&&next==='-'){lineComment=true;i++;continue;}
  if(c==='/'&&next==='*'){blockComment=true;i++;continue;}
  if(c==="'"||c==='"'||c==='`'){quote=c;statement+=c;continue;}
  if(c===';'){if(statement.trim())statements.push(statement.trim());statement='';continue;}
  statement+=c;
 }
 if(quote||blockComment)throw new Error('Unterminated SQL quote or comment.');
 if(statement.trim())statements.push(statement.trim());return statements;
}

export function bundledMigrations(){
 const root=new URL('../migrations/',import.meta.url);
 return readdirSync(root).filter(n=>n.endsWith('.sql')).sort().map(name=>({name,statements:splitSql(readFileSync(new URL(name,root),'utf8'))}));
}
export function moduleSource(){
 const migrations=bundledMigrations();
 const version=createHash('sha256').update(JSON.stringify(migrations)).digest('hex');
 return `// Generated from immutable migrations/*.sql by npm run build:migrations.\nexport const migrationVersion = ${JSON.stringify(version)};\nexport const migrations = ${JSON.stringify(migrations,null,2)};\n`;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const target=new URL('../src/migrations.js',import.meta.url),source=moduleSource();
 if(process.argv.includes('--check')){
  if(readFileSync(target,'utf8')!==source)throw new Error('Bundled migrations are stale. Run npm run build:migrations.');
 }else{writeFileSync(target,source);console.log('Bundled database migrations for automatic first-load setup.');}
}
