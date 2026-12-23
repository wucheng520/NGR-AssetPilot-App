import {useEffect,useState} from 'react';
import {normalizeColumnOrder} from './columnOrder';
export type DossierLayout={order:string[];columns:Record<string,number>;rowHeight:number|null;rowHeights:Record<string,number>};
export const emptyLayout=():DossierLayout=>({order:normalizeColumnOrder(null),columns:{},rowHeight:null,rowHeights:{}});
export function useDossierLayout(project:string){
 const key='quick-interface.table-size.'+project;
 const [layout,setLayout]=useState<DossierLayout>(()=>{try{const raw=JSON.parse(localStorage.getItem(key)||'null');if(!raw)return emptyLayout();const numbers=(v:any,min:number,max:number):Record<string,number>=>Object.fromEntries(Object.entries(v||{}).filter(([k,n])=>k.length<200&&typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max)) as Record<string,number>;return {order:normalizeColumnOrder(raw.order),columns:numbers(raw.columns,42,2400),rowHeight:typeof raw.rowHeight==='number'&&raw.rowHeight>=64&&raw.rowHeight<=800?raw.rowHeight:null,rowHeights:numbers(raw.rowHeights,64,800)};}catch{return emptyLayout();}});
 useEffect(()=>{const timer=setTimeout(()=>{try{localStorage.setItem(key,JSON.stringify(layout));}catch{}},150);return()=>clearTimeout(timer);},[key,layout]);
 return [layout,setLayout] as const;
}
