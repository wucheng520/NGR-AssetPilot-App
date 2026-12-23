export type Similarities={clip?:number;dino?:number};
export function similarityScore(values?:Similarities):number|undefined{
 const parts=([['clip',1],['dino',1.2]] as const).filter(([key])=>typeof values?.[key]==='number'&&Number.isFinite(values[key]));
 if(!parts.length)return undefined;
 const score=parts.reduce((sum,[key,weight])=>sum+values![key]!*weight,0)/parts.reduce((sum,[,weight])=>sum+weight,0);
 return Math.max(0,Math.min(1,score));
}
