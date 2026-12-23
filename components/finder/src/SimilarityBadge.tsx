import {similarityScore} from "./similarityScore";
export type {Similarities} from "./similarityScore";
import type {Similarities} from "./similarityScore";

export function SimilarityBadge({ values }: { values?: Similarities }) {
  const parts = ([['clip', 1], ['dino', 1.2]] as const)
    .filter(([key]) => typeof values?.[key] === 'number' && Number.isFinite(values[key]));
  if (!parts.length) return null;
  const percentage = (similarityScore(values)! * 100).toFixed(1);
  const details = parts.map(([key]) => `${key === 'clip' ? 'Chinese-CLIP' : 'DINOv2'}：${(values![key]! * 100).toFixed(1)}%`).join('；');
  return <span className="seek-similarity" title={`综合余弦相似度（CLIP 权重 1，DINOv2 权重 1.2），负值按 0 显示；不是识别正确率。${details}。可通过表头或排序菜单调整显示顺序。`}>
    相似度 {percentage}%
  </span>;
}
