import type {DossierRow,DossierEntity} from './dossier';
import {similarityScore,type Similarities} from './similarityScore';
export type DossierSortKey='name'|'engines'|'uiFigma'|'maintainer'|'gm'|'images'|'similarity';
export type DossierSort={id:DossierSortKey;desc:boolean}|null;
const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
export function compareValues(a:string|number|undefined,b:string|number|undefined,desc:boolean){
 const empty=(v:typeof a)=>v===undefined||(typeof v==='string'&&!v.trim());
 if(empty(a)||empty(b))return empty(a)?empty(b)?0:1:-1;
 return (typeof a==='number'&&typeof b==='number'?a-b:collator.compare(String(a),String(b)))*(desc?-1:1);
}
const startsWithChinese = /^[\p{Script=Han}]/u;
export function compareFolderNames(a: string, b: string) {
  const first = a.trim().normalize("NFKC");
  const second = b.trim().normalize("NFKC");
  const chineseFirst = Number(startsWithChinese.test(second)) - Number(startsWithChinese.test(first));
  return chineseFirst || compareValues(first, second, false);
}
export function dossierValue(row:DossierRow,key:DossierSortKey,values:(asset:DossierEntity)=>Similarities|undefined):string|number|undefined{
 if(key==='name')return row.name;
 if(key==='maintainer')return row.folder?.system?.payload.maintainer ?? row.folder?.maintainer;
 if(key==='images')return row.assets.filter(a=>a.type==='image').length;
 if(key==='similarity'){const scores=row.assets.filter(a=>a.type==='image'&&(!row.matchedAssetIds||row.matchedAssetIds.includes(a.id))).map(a=>similarityScore(values(a))).filter((s):s is number=>s!==undefined);return scores.length?Math.max(...scores):undefined;}
 return row.groups.flatMap(g=>key==='engines'?g.engines||[]:key==='gm'?(g.gm||[]).flatMap(v=>[v.name,v.description,v.command]):[g.uiFigma||'',g.stitchFigma||'',g.assemblyFigma||'']).join('\n');
}
export function compareDossierRows(a:DossierRow,b:DossierRow,sort:Exclude<DossierSort,null>,values:(asset:DossierEntity)=>Similarities|undefined){return compareValues(dossierValue(a,sort.id,values),dossierValue(b,sort.id,values),sort.desc);}
