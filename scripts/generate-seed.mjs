import {writeFileSync} from 'node:fs';
import {pages,categories} from '../src/content.js';
const q=v=>"'"+String(v).replaceAll("'","''")+"'";
let sql='-- Original founding content. Preserve this migration after deployment.\n';
for(const p of pages) sql+=`INSERT INTO pages VALUES (${[p.slug,p.title,p.category,p.summary,p.body,'2026-11-26T00:00:00.000Z','Founding charter'].map(q).join(',')});\n`;
for(const c of categories) sql+=`INSERT INTO categories VALUES (${[c.slug,c.name,c.description].map(q).join(',')});\n`;
for(const [id,category,title,body] of [
 ['welcome','announcements','Welcome to the Commonwealth','A new chapter starts with you. Read the Constitution, create your account, and submit a citizenship application. The founding Governor is reserved for xKaelz. Upcoming elections will be announced here and in the Elections section.'],
 ['first-bill','assembly','How to introduce a bill','Start with a clear problem, a proposed text, and its expected effects. Give the community at least 72 hours to respond. Elected Assembly members record their roll call and enactment reference here; the Governor then signs or vetoes the proposal under the Constitution.'],
 ['introductions','community','Meet your neighbors','Tell us your Minecraft name, what you enjoy building, and one thing you would love to see in our community. Keep personal details private.']
]) sql+=`INSERT INTO threads (id,category,title,body,pinned,created_at,updated_at) VALUES (${[id,category,title,body].map(q).join(',')},1,'2026-11-26T00:00:00.000Z','2026-11-26T00:00:00.000Z');\n`;
writeFileSync(new URL('../migrations/0002_founding_content.sql',import.meta.url),sql);
console.log(`Prepared ${pages.length} pages, ${categories.length} forum categories, and 3 opening discussions.`);
