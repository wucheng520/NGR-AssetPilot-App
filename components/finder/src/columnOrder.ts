export const DEFAULT_COLUMN_ORDER=['rowNumber','name','engines','uiFigma','images','gm','maintainer'];
export function normalizeColumnOrder(value:unknown):string[]{
 const known=new Set(DEFAULT_COLUMN_ORDER),seen=new Set(['rowNumber']);const order=['rowNumber'];
 for(const id of [...(Array.isArray(value)?value:[]),...DEFAULT_COLUMN_ORDER])if(typeof id==='string'&&known.has(id)&&!seen.has(id)){seen.add(id);order.push(id);}
 return order;
}
export function moveColumn(order:string[],id:string,target:string,after:boolean):string[]{
 const normalized=normalizeColumnOrder(order);if(id==='rowNumber'||target==='rowNumber'||id===target||!normalized.includes(id)||!normalized.includes(target))return normalized;
 const next=normalized.filter(v=>v!==id),index=next.indexOf(target);next.splice(index+(after?1:0),0,id);return next;
}
