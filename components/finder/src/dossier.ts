// Presentation-only grouping. IDs and assets remain owned by the existing library.
export type DossierEntity = {
  id: string;
  name: string;
  folderId?: string;
  deleted?: boolean;
  [key: string]: any;
};
export type DossierRow = {
  id: string;
  name: string;
  folder?: DossierEntity;
  matchedAssetIds?: string[];
  sourcePath?: string;
  assets: DossierEntity[];
  groups: {
    name: string;
    screenId?: string;
    engines?: string[];
    uiFigma?: string;
    stitchFigma?: string;
    assemblyFigma?: string;
    gm?: any[];
  }[];
};

export function folderContains(
  folders: DossierEntity[],
  ancestor: string,
  child = "",
): boolean {
  return makeFolderContains(folders)(ancestor, child);
}

export function makeFolderContains(folders: DossierEntity[]) {
  const parents = new Map(folders.map((f) => [f.id, f.folderId || ""]));
  return (ancestor: string, child = ""): boolean => {
    const seen = new Set<string>();
    while (child && !seen.has(child)) {
      if (child === ancestor) return true;
      seen.add(child);
      child = parents.get(child) || "";
    }
    return false;
  };
}

export function metadataGroups(folder: DossierEntity): DossierRow["groups"] {
  if (folder.system) {
    const p = folder.system.payload;
    return [
      { name: "系统", engines: p.engines, uiFigma: p.uiFigma, stitchFigma: p.stitchFigma, assemblyFigma: p.assemblyFigma, gm: p.gm },
      ...p.screens.map((s: any) => ({ ...s, name: s.name, screenId: s.id })),
    ];
  }
  return [
    {
      name: "文件夹",
      engines: folder.engines,
      uiFigma: folder.uiFigma,
      stitchFigma: folder.stitchFigma,
      assemblyFigma: folder.assemblyFigma,
      gm: folder.gm,
    },
  ];
}

export type DuplicateProjectName = {
  id: string;
  name: string;
  entries: { id: string; path: string }[];
};

export function findDuplicateProjectNames(folders: DossierEntity[]): DuplicateProjectName[] {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const names = new Map<string, DuplicateProjectName>();
  for (const folder of folders) {
    if (folder.deleted || folder.folderType === "group") continue;
    const ancestors = [folder];
    const seen = new Set([folder.id]);
    let parentId = folder.folderId;
    while (parentId) {
      const parent = byId.get(parentId);
      if (!parent || parent.deleted || seen.has(parentId)) break;
      ancestors.unshift(parent);
      seen.add(parentId);
      parentId = parent.folderId;
    }
    if (parentId) continue;
    const scope = ancestors.length > 1 ? ancestors[0].id : "";
    const fullPath = ancestors.map(ancestor => ancestor.name).join(" / ");
    const keys = new Set<string>();
    for (const value of [folder.name, ...metadataGroups(folder).flatMap(group => group.engines || [])]) {
      const name = value.trim();
      if (!name) continue;
      const id = scope + ":" + name.normalize("NFKC").replace(/\s+/g, " ").toLowerCase();
      if (keys.has(id)) continue;
      keys.add(id);
      const match = names.get(id) || { id, name, entries: [] };
      match.entries.push({ id: folder.id, path: fullPath });
      names.set(id, match);
    }
  }
  return [...names.values()].filter(match => match.entries.length > 1);
}

export function matchesFolderMetadata(
  folder: DossierEntity,
  text: string,
  scope: string,
): boolean {
  const p = folder.system?.payload || folder;
  const groups = metadataGroups(folder);
  const names = [
    folder.name,
    ...(p.aliases || []),
    ...groups.map((g) => g.name),
  ];
  const engines = groups.flatMap((g) => g.engines || []);
  const gm = groups
    .flatMap((g) => g.gm || [])
    .flatMap((g) => [g.name, g.description, g.command]);
  const tags = [p.description, p.category, ...(p.tags || [])];
  const values =
    scope === "engine"
      ? engines
      : scope === "gm"
        ? gm
        : scope === "name"
          ? names
          : scope === "tags"
            ? tags
            : scope === "all"
              ? [...names, ...engines, ...gm, ...tags]
              : [];
  return (
    !!text.trim() &&
    values.join(" ").toLowerCase().includes(text.trim().toLowerCase())
  );
}

export function buildDossierRows({
  folders,
  assets,
  folder = "",
  filtered = false,
  metadataMatches = [],
}: {
  folders: DossierEntity[];
  assets: DossierEntity[];
  folder?: string;
  filtered?: boolean;
  metadataMatches?: string[];
}): DossierRow[] {
  const live = folders.filter((f) => !f.deleted);
  const contains = makeFolderContains(live);
  const media = assets.filter((a) => !a.deleted);
  const insideGroup = live.some(f => f.id === folder && f.folderType === "group");
  const candidates = live.filter(
    (f) => (f.id === folder && !insideGroup) || (f.folderId || "") === folder,
  );
  const output: DossierRow[] = candidates
    .map((f) => ({
      id: f.id,
      name: f.name,
      folder: f,
      assets: media.filter((a) => contains(f.id, a.folderId)),
      groups: metadataGroups(f),
    }))
    .filter(
      (r) =>
        !filtered ||
        r.assets.length ||
        metadataMatches.some((id) => contains(r.id, id)),
    );
  if (!folder || insideGroup) {
    const loose = media.filter((a) => (a.folderId || "") === folder);
    if (loose.length)
      output.push({
        id: "dossier-unfiled",
        name: "未分类素材",
        assets: loose,
        groups: [],
      });
  }
  return output;
}

// Image searches group by the actual owner only, never by an ancestor roll-up.
export function buildImageSearchRows({folders,matchedAssets,availableAssets}:{folders:DossierEntity[];matchedAssets:DossierEntity[];availableAssets:DossierEntity[]}):DossierRow[]{
  const byFolder=new Map(folders.map(f=>[f.id,f]));
  const accessible=(id:string)=>{const seen=new Set<string>();while(id){if(seen.has(id))return false;seen.add(id);const folder=byFolder.get(id);if(!folder||folder.deleted)return false;id=folder.folderId||'';}return true;};
  const media=availableAssets.filter(a=>!a.deleted&&accessible(a.folderId||''));
  const byAsset=new Map(media.map(a=>[a.id,a]));
  const direct=new Map<string,DossierEntity[]>();
  for(const asset of media){const id=asset.folderId||'';if(!direct.has(id))direct.set(id,[]);direct.get(id)!.push(asset);}
  const matches=new Map<string,DossierEntity[]>(),seen=new Set<string>();
  for(const hit of matchedAssets){const asset=byAsset.get(hit.id);if(!asset||seen.has(asset.id))continue;seen.add(asset.id);const id=asset.folderId||'';if(!matches.has(id))matches.set(id,[]);matches.get(id)!.push(asset);}
  return [...matches].map(([id,hits])=>{
    const folder=byFolder.get(id),ids=new Set(hits.map(a=>a.id)),parts:string[]=[];
    let cursor=id;while(cursor){const f=byFolder.get(cursor)!;parts.unshift(f.name);cursor=f.folderId||'';}
    return {id:id||'dossier-unfiled',name:folder?.name||'未分类素材',folder,sourcePath:parts.join(' / ')||'资料库根目录',matchedAssetIds:[...ids],assets:[...hits,...direct.get(id)!.filter(a=>!ids.has(a.id))],groups:folder?metadataGroups(folder):[]};
  });
}
