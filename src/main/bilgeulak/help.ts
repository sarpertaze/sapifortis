import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import type { Language, Answer } from '../../shared/bilgeulak';
import routing from '../../../assets/languages/core/help-routing.json';
import english from '../../../assets/languages/core/en-US.json';
import turkish from '../../../assets/languages/core/tr.json';
import swedish from '../../../assets/languages/core/sv.json';
import reviews from './reviews.json';

type Article = [string,string,string,string[],string];
type RecordSet = Record<string,Article>;
const sources = {en:english.help,tr:turkish.help,sv:swedish.help} as unknown as Record<string,RecordSet>;
const aliases:Record<string,string> = {
  'download-recovery':'stuck stalled stopped frozen resume failed paused durdu takıldı indirilemiyor indirmem avbröts fastnat avstannat nedladdning',
  'download-engine':'sade bandwidth',
  'bookmarks-history':'bookmark favourite favorite',
  'model-hub':'bilgeulak installation activate etkinleştir installera',
  'model-no-answer':'unavailable yanıt svarar',
  'tab-management':'reopen restore grouping',
  'themes-motion':'appearance design look dark',
};
const stop = new Set('how do i my the why is a can to in of with for where me it and has an what you about on did have this are at if from was which help'.split(' '));
function words(value:string) {
  return [...new Set(value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
    .filter(s=>s.length>2 && !stop.has(s)).slice(0,24);
}
export class HelpIndex {
  private db=new DatabaseSync(':memory:');
  private approved=new Map<string,string>();
  constructor(version:string, records:typeof reviews=reviews) {
    this.db.exec("CREATE VIRTUAL TABLE articles USING fts5(id UNINDEXED, title, keywords, detail, tokenize='unicode61')");
    const topics:Record<string,{category:string;target?:string}>=routing.helpTopics;
    const targets:Record<string,{panel:string}>=routing.helpTargets;
    const add=this.db.prepare('INSERT INTO articles VALUES(?,?,?,?)');
    for (const row of records) {
      const id=row.id, article=sources.en[id], target=topics[id]?.target;
      if (!row.reviewed || !Number.isFinite(Date.parse(row.reviewed)) || row.version!==version || !article ||
          !target || !targets[target]?.panel || targets[target].panel!==row.panel ||
          createHash('sha256').update(JSON.stringify([article,sources.tr[id],sources.sv[id],topics[id],targets[target]])).digest('hex')!==row.sha256) continue;
      this.approved.set(id,row.panel);
      add.run(id,article[0],article[2]+' '+(aliases[id]??''),article[1]);
    }
  }
  article(id:string,language:Language) {
    const panel=this.approved.get(id);
    if (!panel) return;
    const [title,summary,,steps,note]=sources[language]?.[id]??sources.en[id];
    return {id,title,panel,text:[summary,steps[0],note].filter(Boolean).join('\n\n')};
  }
  find(text:string,language:Language='en') {
    const terms=words(text);
    if (!terms.length) return [];
    const query=terms.map(term=>'"'+term+'"').join(' OR ');
    const rows=this.db.prepare('SELECT id FROM articles WHERE articles MATCH ? ORDER BY bm25(articles,0,5,3,1),id LIMIT 4').all(query);
    return rows.map(row=>this.article(String(row.id),language)!);
  }
  passages(text:string) {
    return this.find(text).slice(0,2).map(hit=>({
      id:hit.id,sha256:reviews.find(row=>row.id===hit.id)!.sha256,
      // The worker selects a reviewed summary within its 192-token reply limit.
      // The browser supplies the full localized excerpt after validating the citation.
      text:sources.en[hit.id][1],title:hit.title,
    }));
  }
  // Limit model-selected content to an exact excerpt and a retrieved citation. No generated routes.
  grounded(raw:string, passages:ReturnType<HelpIndex['passages']>,language:Language):Answer|undefined {
    if (raw.length>4096) return;
    try {
      const value=JSON.parse(raw);
      if (value.kind!=='help_answer' || value.schema_version!==1 || !Array.isArray(value.sources) ||
          value.sources.length!==1 || JSON.stringify(value)!==raw ||
          Object.keys(value).sort().join(',')!=='kind,schema_version,sources,text')return;
      const ref=value.sources[0];
      const match=passages.find(p=>p.id===ref.id && p.sha256===ref.sha256 && p.text===value.text);
      if (!match || Object.keys(ref).length!==2) return;
      const article=this.article(match.id,language);
      if (article)return {status:'help_answer',text:article.text,sources:[{id:article.id,title:article.title}]};
    } catch {return;}
  }
  answer(text:string,language:Language):Answer|undefined {
    const [hit]=this.find(text,language);
    if (!hit) return;
    return {status:'help_answer',text:hit.text,sources:[{id:hit.id,title:hit.title}]};
  }
  close(){if(this.db.isOpen)this.db.close();}
}
