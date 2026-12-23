export type GM = {
  id: string;
  name: string;
  description: string;
  command: string;
};
export type Picture = {
  id: string;
  hash: string;
  ext: "png" | "jpg" | "webp";
  name: string;
  current: boolean;
  createdAt: string;
};
export type Screen = {
  id: string;
  name: string;
  engines: string[];
  uiFigma: string;
  assemblyFigma?: string;
  stitchFigma: string;
  images: Picture[];
  coverId: string;
  gm: GM[];
};
export type System = {
  folderId?: string;
  engines?: string[];
  uiFigma?: string;
  assemblyFigma?: string;
  stitchFigma?: string;
  maintainer?: string;
  id: string;
  name: string;
  aliases: string[];
  category: string;
  tags: string[];
  description: string;
  gm: GM[];
  screens: Screen[];
  deleted: boolean;
};
export type RecordView = {
  recordId: string;
  payload: System;
  revisionId: string;
  heads: string[];
  conflict: boolean;
  editor: string;
  updatedAt: string;
  score?: number;
  screenId?: string;
  imageId?: string;
  reason?: string;
  match?: { similarities: Record<string, number> };
};
export type Revision = {
  id: string;
  parents: string[];
  createdAt: string;
  editor: string;
  payload: System;
};
export type AIState = {
  ready: boolean;
  phase: string;
  done: number;
  total: number;
  device?: string;
  errors?: number;
  indexed?: number;
};
export type LibraryState = {
  manifest: { id: string; name: string; demo: boolean; mediaLayout?: string };
  storage?: {storage:string;path:string;connected:boolean;writable:boolean;phase:string};
  root: string;
  records: RecordView[];
  warnings: string[];
  pending: number;
  missing: number;
  ai: AIState;
};
export type Settings = {
  needsSyncSetup?: boolean;
  hosted?: boolean;
  version?: string;
  editor: string;
  shortcut: string;
  shortcutActive?: boolean;
  modelPath?: string;
  libraryPath?: string;
  legacyProject?: {
    syncRoot: string;
    projectId: string;
    name: string;
  } | null;
};
declare global {
  interface Window {
    quickUI: {
      [key: string]: any;
      onEvent: (cb: (event: any) => void) => () => void;
    };
  }
}
