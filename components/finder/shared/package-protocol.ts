export type FolderScope = {
  id: string;
  name: string;
  dependencies?: string[];
  files?: number;
  changes?: { id: string; name: string; action: string }[];
  changeCount?: number;
};
export type FolderSyncStatus = {
  mode: "direct-folder" | "legacy-format3";
  syncRoot: string;
  dataRoot?: string;
  connected?: boolean;
  writable?: boolean;
  state?: "ready" | "waiting-files" | "folder-missing" | "permission-denied" | "identity-changed" | "read-error" | "legacy";
  phase?: string;
  missingFiles?: number;
  pendingRevisions?: number;
  waitingCount?: number;
  checkedAt?: string;
  checking?: boolean;
  error?: string;
  pendingScopes: FolderScope[];
  waiting: { name: string; error: string }[];
  conflicts: { id: string; name: string }[];
  prepared?: { commitId: string; message: string } | null;
  publishing?: boolean;
  lastAppliedCommit?: string;
  legacy?: {
    syncRoot: string;
    projectId: string;
    name: string;
  } | null;
};
export type FolderCommitHistory = {
  commitId: string;
  author: string;
  createdAt: string;
  message: string;
  scopes: string[];
};
