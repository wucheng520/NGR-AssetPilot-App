const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const lockfile = require("proper-lockfile");
const {
  createLibrary,
  atomicWrite,
  hash,
  resolveRecords,
} = require("./library.cjs");
const { Catalog } = require("./catalog.cjs");
const {
  parseProjectManifest,
  parseCommitLog,
} = require("./package-protocol.cjs");
const {
  buildScopeSnapshots,
  createFolderPackage,
  inspectFolderPackage,
  fileHash,
  scopeFor,
} = require("./folder-package.cjs");

const missing = (error) => {
  if (error.code === "ENOENT") return null;
  throw error;
};
const readJSON = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
function revisionKeys(group) {
  return [
    ...group.systems.map((r) => "system:" + r.id),
    ...group.catalog.map((r) => "catalog:" + r.id),
  ];
}
function changedComponents(current, base, changed) {
  const edges = new Map([...changed].map((id) => [id, new Set([id])]));
  const connect = (a, b) => {
    if (edges.has(a) && edges.has(b)) {
      edges.get(a).add(b);
      edges.get(b).add(a);
    }
  };
  const locations = (groups) => {
    const result = new Map();
    for (const group of groups.values()) {
      for (const revision of group.catalog)
        result.set("catalog:" + revision.recordId, group.scopeId);
      for (const revision of group.systems)
        result.set("system:" + revision.recordId, group.scopeId);
    }
    return result;
  };
  const before = locations(base),
    after = locations(current);
  for (const [id, scope] of after) connect(scope, before.get(id));
  for (const [id, group] of current) {
    const prior = base.get(id);
    if (group.folderId && (!prior || prior.parentId !== group.parentId)) {
      connect(id, scopeFor(group.parentId));
      if (prior) connect(id, scopeFor(prior.parentId));
    }
    const oldChildren = new Set(prior?.childFolderIds || []);
    const children = new Set(group.childFolderIds);
    for (const child of [...oldChildren, ...children])
      if (oldChildren.has(child) !== children.has(child))
        connect(id, scopeFor(child));
  }
  return edges;
}
async function externalDirectory(candidate, other) {
  const requested = path.resolve(candidate);
  let ancestor = requested;
  while (!(await fs.lstat(ancestor).catch(missing))) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw Error("本机数据目录所在磁盘不可用");
    ancestor = parent;
  }
  const actual = path.resolve(
    await fs.realpath(ancestor),
    path.relative(ancestor, requested),
  );
  const relative = path.relative(other, actual),
    reverse = path.relative(actual, other);
  const inside = (value) =>
    !value || (!path.isAbsolute(value) && value.split(path.sep)[0] !== "..");
  if (inside(relative) || inside(reverse))
    throw Error("本机数据目录和同步目录需要分别存放");
  await fs.mkdir(actual, { recursive: true });
  return actual;
}
async function cloneGeneration(source, destination, base = source) {
  await fs.mkdir(destination, { recursive: true });
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    if (entry.name === "query-cache") continue;
    const from = path.join(source, entry.name),
      to = path.join(destination, entry.name);
    if (entry.isDirectory()) await cloneGeneration(from, to, base);
    else if (entry.isFile()) {
      const relative = path.relative(base, from).split(path.sep);
      if (
        ["assets", "media"].includes(relative[0]) &&
        relative.length === 2 &&
        /^[a-f0-9]{64}\.[a-z0-9]{1,16}$/.test(entry.name)
      ) {
        await fs.link(from, to).catch((error) => {
          if (!["EXDEV", "EPERM", "EACCES", "ENOTSUP"].includes(error.code))
            throw error;
          return fs.copyFile(from, to);
        });
      } else await fs.copyFile(from, to);
    } else throw Error("本机资料目录包含不支持的链接或文件");
  }
}
class FolderWorkspace {
  static async open({ syncRoot, dataRoot, deferSync = false }) {
    const source = await fs
      .realpath(syncRoot)
      .catch((error) =>
        error.code === "ENOENT"
          ? path.resolve(syncRoot)
          : Promise.reject(error),
      );
    const data = await externalDirectory(dataRoot, source);
    const release = await lockfile.lock(data, {
      realpath: true,
      retries: 0,
      stale: 120000,
    });
    try {
      let state = await readJSON(path.join(data, "state.json")).catch(
        (error) => (error.code === "ENOENT" ? null : Promise.reject(error)),
      );
      let project;
      try {
        project = parseProjectManifest(
          await readJSON(path.join(source, "library.json")),
        );
      } catch (error) {
        if (!state) throw error;
        project = parseProjectManifest(state.project);
      }
      if (state && state.project.id !== project.id)
        throw Error("同步目录中的项目身份已改变，请选择独立本机数据目录");
      const workspace = new FolderWorkspace(source, data, project, release);
      if (!state) {
        const generation = crypto.randomUUID(),
          root = path.join(data, "generations", generation);
        await createLibrary(root, project.name);
        await atomicWrite(
          path.join(root, "library.json"),
          JSON.stringify({
            ...project,
            format: 1,
            storage: "local",
            readableMedia: "on-demand",
          }),
        );
        state = {
          project,
          generation,
          applied: [],
          committed: [],
          logHashes: {},
          prepared: null,
        };
        await atomicWrite(path.join(data, "state.json"), JSON.stringify(state));
      }
      workspace.state = state;
      if (!deferSync) await workspace.sync();
      return workspace;
    } catch (error) {
      await release();
      throw error;
    }
  }
  static async migrate(source, syncRoot, workRoot) {
    const sourceRoot = await fs.realpath(source);
    const old = await readJSON(path.join(sourceRoot, "library.json"));
    if (![1, 2].includes(old.format))
      throw Error("请从传统资料库目录创建迁移副本");
    const sync = path.resolve(syncRoot);
    const relative = path.relative(sourceRoot, sync);
    if (
      !relative ||
      (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..")
    )
      throw Error("请选择原资料库之外的新空目录");
    const entries = await fs
      .readdir(sync)
      .catch((error) =>
        error.code === "ENOENT" ? null : Promise.reject(error),
      );
    if (entries?.length) throw Error("同步项目必须使用空目录");
    await fs.mkdir(sync, { recursive: true });
    const project = {
      format: 3,
      storage: "folder-packages",
      packageProtocol: 1,
      id: old.id,
      name: old.name,
      createdAt: new Date().toISOString(),
    };
    const local = await externalDirectory(workRoot, sync);
    const snapshots = await buildScopeSnapshots(sourceRoot, old.id);
    const descriptors = [];
    await fs.mkdir(path.join(sync, "packages"), { recursive: true });
    await fs.mkdir(path.join(sync, "commits"), { recursive: true });
    for (const snapshot of snapshots.values()) {
      const temp = path.join(local, crypto.randomUUID() + ".zip");
      const descriptor = await createFolderPackage(snapshot, sourceRoot, temp);
      descriptor.file =
        "packages/" + descriptor.scopeId + "--" + descriptor.sha256 + ".zip";
      await fs.copyFile(temp, path.join(sync, descriptor.file));
      if (
        (await fileHash(path.join(sync, descriptor.file))) !== descriptor.sha256
      )
        throw Error("迁移包复制校验失败");
      descriptors.push(descriptor);
    }
    const log = {
      protocol: 1,
      projectId: old.id,
      commitId: crypto.randomUUID(),
      parentCommitIds: [],
      author: "资料库迁移",
      createdAt: new Date().toISOString(),
      message: "初始目录包",
      packages: descriptors,
    };
    parseCommitLog(JSON.stringify(log));
    const verifiedSource = await buildScopeSnapshots(sourceRoot, old.id);
    if (
      verifiedSource.size !== snapshots.size ||
      [...snapshots].some(
        ([id, snapshot]) =>
          verifiedSource.get(id)?.fingerprint !== snapshot.fingerprint,
      )
    ) {
      throw Error("迁移期间原资料发生变化，请停止编辑后重试");
    }
    await atomicWrite(
      path.join(sync, "commits", log.commitId + ".json"),
      JSON.stringify(log),
    );
    await atomicWrite(path.join(sync, "library.json"), JSON.stringify(project));
    return project;
  }
  constructor(syncRoot, dataRoot, project, release) {
    Object.assign(this, { syncRoot, dataRoot, project, release });
    this.queue = Promise.resolve();
    this.waiting = [];
    this.connected = true;
    this.error = "";
    this.decoded = new Map();
    this.preview = null;
    this.checking = true;
  }
  get root() {
    return path.join(this.dataRoot, "generations", this.state.generation);
  }
  run(operation) {
    if (this.closed) return Promise.reject(Error("工作区已关闭"));
    const task = this.queue.catch(() => {}).then(operation);
    this.queue = task;
    return task;
  }
  async saveState() {
    await atomicWrite(
      path.join(this.dataRoot, "state.json"),
      JSON.stringify(this.state),
    );
  }
  write(operation) {
    return this.run(async () => {
      try {
        return await operation(this.root);
      } finally {
        this.preview = null;
      }
    });
  }
  async changes() {
    if (this.preview) return this.preview;
    const current = await buildScopeSnapshots(this.root, this.project.id);
    const base = await buildScopeSnapshots(
      this.root,
      this.project.id,
      new Set(this.state.committed),
    );
    const changed = new Set();
    for (const [id, group] of current)
      if (group.fingerprint !== base.get(id)?.fingerprint) changed.add(id);
    const rowsOf = (group) => [
      ...resolveRecords(group?.systems || []).records.map((row) => ({
        ...row,
        key: "system:" + row.recordId,
      })),
      ...resolveRecords(group?.catalog || []).records.map((row) => ({
        ...row,
        key: "catalog:" + row.recordId,
      })),
    ];
    const before = new Map();
    for (const [scopeId, group] of base)
      for (const row of rowsOf(group)) before.set(row.key, { row, scopeId });
    const after = new Map();
    for (const [scopeId, group] of current)
      for (const row of rowsOf(group)) after.set(row.key, { row, scopeId });
    const details = new Map();
    for (const id of changed) {
      const entries = [];
      for (const row of rowsOf(current.get(id))) {
        const prior = before.get(row.key);
        if (
          prior?.scopeId === id &&
          JSON.stringify([...prior.row.heads].sort()) ===
            JSON.stringify([...row.heads].sort())
        )
          continue;
        entries.push({
          id: row.recordId,
          name: row.payload.name,
          action: row.payload.deleted
            ? "删除"
            : !prior
              ? "新增"
              : prior.scopeId !== id
                ? "移入"
                : "修改",
        });
      }
      for (const row of rowsOf(base.get(id))) {
        if (after.get(row.key)?.scopeId !== id)
          entries.push({
            id: row.recordId,
            name: row.payload.name,
            action: "移出",
          });
      }
      const oldChildren = new Set(base.get(id)?.childFolderIds || []);
      const children = new Set(current.get(id)?.childFolderIds || []);
      for (const child of new Set([...oldChildren, ...children]))
        if (oldChildren.has(child) !== children.has(child)) {
          entries.push({
            id: child,
            name: current.get(scopeFor(child))?.name || child,
            action: children.has(child) ? "子目录加入" : "子目录移出",
          });
        }
      details.set(id, entries);
    }
    this.preview = {
      current,
      base,
      changed,
      details,
      conflicts: [...after.values()]
        .filter((item) => item.row.conflict)
        .map((item) => ({
          id: item.row.recordId,
          name: item.row.payload.name,
        })),
      edges: changedComponents(current, base, changed),
    };
    return this.preview;
  }
  status() {
    return this.run(async () => {
      const changes = await this.changes();
      return {
        mode: "folder-packages",
        projectId: this.project.id,
        syncRoot: this.syncRoot,
        dataRoot: this.dataRoot,
        connected: this.connected,
        error: this.error,
        checking: this.checking,
        waiting: this.waiting,
        pendingScopes: [...changes.changed].map((id) => ({
          id,
          name: changes.current.get(id).name,
          dependencies: [...(changes.edges.get(id) || [])],
          files: changes.current.get(id).files.length,
          changes: (changes.details.get(id) || []).slice(0, 200),
          changeCount: (changes.details.get(id) || []).length,
        })),
        conflicts: changes.conflicts,
        prepared: this.state.prepared
          ? {
              commitId: this.state.prepared.commitId,
              message: this.state.prepared.message,
            }
          : null,
        publishing: !!this.publishing,
        lastAppliedCommit: this.state.applied.at(-1) || null,
      };
    });
  }
  sync() {
    return this.run(() => this.receive());
  }
  async receive() {
    this.waiting = [];
    try {
      const project = parseProjectManifest(
        await readJSON(path.join(this.syncRoot, "library.json")),
      );
      if (project.id !== this.project.id)
        throw Error("同步目录的项目身份已改变");
      const commitNames = await fs.readdir(path.join(this.syncRoot, "commits"));
      const checkpointNames = await fs
        .readdir(path.join(this.syncRoot, "checkpoints"))
        .catch((error) =>
          error.code === "ENOENT" ? [] : Promise.reject(error),
        );
      const names = [
        ...checkpointNames.map((name) => ({ name, directory: "checkpoints" })),
        ...commitNames.map((name) => ({ name, directory: "commits" })),
      ];
      const logs = [];
      for (const { name, directory } of names.filter((item) =>
        item.name.endsWith(".json"),
      )) {
        try {
          const raw = await fs.readFile(
            path.join(this.syncRoot, directory, name),
            "utf8",
          );
          const log = parseCommitLog(raw);
          if ((log.kind === "checkpoint") !== (directory === "checkpoints"))
            throw Error("提交类型与目录不一致");
          if (
            log.projectId !== this.project.id ||
            name !== log.commitId + ".json"
          )
            throw Error("提交日志身份无效");
          if (this.state.applied.includes(log.commitId)) {
            if (this.state.logHashes[log.commitId] !== hash(raw))
              throw Error("已应用提交的内容发生改变");
          } else logs.push({ log, raw });
        } catch (error) {
          this.waiting.push({ name, error: error.message });
        }
      }
      let progress = true;
      while (progress) {
        progress = false;
        for (let index = logs.length - 1; index >= 0; index--) {
          const item = logs[index];
          if (
            item.log.kind !== "checkpoint" &&
            item.log.parentCommitIds.some(
              (id) => !this.state.applied.includes(id),
            )
          )
            continue;
          try {
            await this.apply(item.log, item.raw);
            logs.splice(index, 1);
            progress = true;
          } catch (error) {
            this.waiting.push({
              name: item.log.commitId,
              error: error.message,
            });
            logs.splice(index, 1);
          }
        }
      }
      for (const { log } of logs)
        if (!this.state.importedDraftCommits?.includes(log.commitId))
          this.waiting.push({ name: log.commitId, error: "等待前置提交同步" });
      this.connected = true;
      this.error = "";
    } catch (error) {
      this.connected = false;
      this.error = error.message;
    }
    this.checking = false;
    return {
      root: this.root,
      waiting: this.waiting,
      connected: this.connected,
    };
  }
  async decode(descriptor) {
    if (this.decoded.has(descriptor.sha256))
      return this.decoded.get(descriptor.sha256);
    const archives = path.join(this.dataRoot, "archives");
    await fs.mkdir(archives, { recursive: true });
    const file = path.join(archives, descriptor.sha256 + ".zip");
    if ((await fileHash(file).catch(() => null)) !== descriptor.sha256) {
      const source = path.join(this.syncRoot, descriptor.file);
      if ((await fs.lstat(source)).isSymbolicLink())
        throw Error("数据包不能是符号链接");
      const temp = file + "." + crypto.randomUUID() + ".tmp";
      try {
        await fs.copyFile(source, temp);
        if (
          (await fs.stat(temp)).size !== descriptor.bytes ||
          (await fileHash(temp)) !== descriptor.sha256
        )
          throw Error("数据包尚未同步完整或校验失败");
        await fs.rename(temp, file);
      } finally {
        await fs.unlink(temp).catch((error) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
    }
    const decoded = await inspectFolderPackage(
      file,
      descriptor,
      this.project.id,
      path.join(this.dataRoot, "staging"),
    );
    this.decoded.set(descriptor.sha256, decoded);
    return decoded;
  }
  async apply(log, raw, asDraft = false) {
    const packs = [];
    for (const descriptor of log.packages)
      packs.push(await this.decode(descriptor));
    const checkpoint =
      log.kind === "checkpoint"
        ? packs.find((pack) => pack.metadata.scopeId === "project")?.metadata
            .checkpoint
        : null;
    const history = [];
    if (log.kind === "checkpoint") {
      if (
        !checkpoint ||
        !Array.isArray(checkpoint.logs) ||
        checkpoint.logs.length > 50000
      )
        throw Error("检查点历史无效");
      const ids = new Set();
      for (const item of checkpoint.logs) {
        const previous = parseCommitLog(item.raw);
        if (
          previous.projectId !== this.project.id ||
          previous.commitId === log.commitId ||
          ids.has(previous.commitId) ||
          !Array.isArray(item.keys) ||
          item.keys.some((key) => typeof key !== "string")
        )
          throw Error("检查点历史身份无效");
        ids.add(previous.commitId);
        const oldHash = this.state.logHashes[previous.commitId];
        if (oldHash && oldHash !== hash(item.raw))
          throw Error("检查点历史与本机版本不一致");
        history.push({ ...item, id: previous.commitId });
      }
      if (log.parentCommitIds.some((id) => !ids.has(id)))
        throw Error("检查点缺少前置版本");
    }
    const generation = crypto.randomUUID(),
      next = path.join(this.dataRoot, "generations", generation);
    await cloneGeneration(this.root, next);
    const committed = new Set(this.state.committed);
    for (const pack of packs) {
      for (const file of pack.metadata.files) {
        const target = path.join(next, file.name);
        const existing = await fs.stat(target).catch(missing);
        if (existing && (await fileHash(target)) === file.sha256) continue;
        await fs.mkdir(path.dirname(target), { recursive: true });
        const temp = target + "." + crypto.randomUUID() + ".tmp";
        await fs.copyFile(path.join(pack.root, file.name), temp);
        await fs.rename(temp, target);
      }
      for (const [group, revisions, prefix] of [
        ["revisions", pack.metadata.systems, "system:"],
        ["catalog/revisions", pack.metadata.catalog, "catalog:"],
      ]) {
        for (const revision of revisions) {
          const target = path.join(next, group, revision.id + ".json");
          const existing = await fs.readFile(target, "utf8").catch(missing);
          if (existing && JSON.parse(existing).checksum !== revision.checksum)
            throw Error("同一修订编号出现不同内容");
          if (!existing) await atomicWrite(target, JSON.stringify(revision));
          committed.add(prefix + revision.id);
        }
      }
    }
    const catalog = await new Catalog(next).scan();
    if (catalog.warnings.length || catalog.pending)
      throw Error("数据包的修订引用尚未完整");
    // Validate directory references, system revisions and every historical original before activating.
    await buildScopeSnapshots(next, this.project.id);
    await atomicWrite(
      path.join(this.dataRoot, "logs", log.commitId + ".json"),
      raw,
    );
    for (const entry of history)
      await atomicWrite(
        path.join(this.dataRoot, "logs", entry.id + ".json"),
        entry.raw,
      );
    const keys = packs.flatMap((pack) => revisionKeys(pack.metadata));
    const state = {
      ...this.state,
      generation,
      committed: asDraft ? this.state.committed : [...committed],
      applied: asDraft
        ? this.state.applied
        : [
            ...new Set([
              ...this.state.applied,
              ...history.map((entry) => entry.id),
              log.commitId,
            ]),
          ],
      importedDraftCommits: asDraft
        ? [
            ...new Set([
              ...(this.state.importedDraftCommits || []),
              log.commitId,
            ]),
          ]
        : this.state.importedDraftCommits || [],
      historyKeys: {
        ...this.state.historyKeys,
        ...Object.fromEntries(history.map((entry) => [entry.id, entry.keys])),
        [log.commitId]: keys,
      },
      logHashes: {
        ...this.state.logHashes,
        ...Object.fromEntries(
          history.map((entry) => [entry.id, hash(entry.raw)]),
        ),
        [log.commitId]: hash(raw),
      },
    };
    await atomicWrite(
      path.join(this.dataRoot, "state.json"),
      JSON.stringify(state),
    );
    this.state = state;
    this.preview = null;
  }
  prepareSubmission(selection) {
    return this.run(() => this.prepare(selection));
  }
  async submit(selection) {
    await this.prepareSubmission(selection);
    return this.finishSubmission();
  }
  async prepare({ scopes, message, author = "本机用户" }) {
    if (this.state.prepared) return this.state.prepared.commitId;
    await this.receive();
    if (!this.connected) throw Error("同步目录不可用，修改已保存到本机");
    if (this.waiting.length) throw Error("有提交尚未同步完整，请稍后重试");
    const changes = await this.changes();
    const selected = new Set(scopes || []);
    if (!selected.size) throw Error("请选择需要提交的文件夹");
    for (const id of selected)
      if (!changes.changed.has(id)) throw Error("所选文件夹没有待提交修改");
    const visit = (id) => {
      for (const dependency of changes.edges.get(id) || [])
        if (!selected.has(dependency)) {
          selected.add(dependency);
          visit(dependency);
        }
    };
    for (const id of [...selected]) visit(id);
    const catalog = await new Catalog(this.root).scan();
    const selectedRevisions = new Set(
      [...selected].flatMap((id) =>
        changes.current.get(id).catalog.map((r) => r.recordId),
      ),
    );
    if (
      catalog.records.some(
        (r) => r.conflict && selectedRevisions.has(r.recordId),
      )
    )
      throw Error("请先处理所选目录中的资料冲突");
    const { Library } = require("./library.cjs");
    const library = new Library(this.root, "");
    await library.scan();
    try {
      if (
        library.snapshot.records.some(
          (r) => r.conflict && selected.has(scopeFor("system_" + r.recordId)),
        )
      )
        throw Error("请先处理所选系统中的资料冲突");
    } finally {
      library.close();
    }
    const taskRoot = path.join(this.dataRoot, "outgoing", crypto.randomUUID());
    await fs.mkdir(taskRoot, { recursive: true });
    const snapshots = [],
      keys = new Set();
    for (const id of selected) {
      const snapshot = changes.current.get(id);
      const base = changes.base.get(id);
      const priorKeys = new Set(base ? revisionKeys(base) : []);
      const priorFiles = new Set(
        (base?.files || []).map((file) => file.sha256),
      );
      snapshot.changes = {
        entries: changes.details.get(id) || [],
        revisionIds: revisionKeys(snapshot).filter(
          (key) => !priorKeys.has(key),
        ),
        changedImageHashes: snapshot.files
          .filter((file) => !priorFiles.has(file.sha256))
          .map((file) => file.sha256),
        removedImageHashes: (base?.files || [])
          .filter(
            (file) =>
              !snapshot.files.some((current) => current.sha256 === file.sha256),
          )
          .map((file) => file.sha256),
      };
      snapshots.push(snapshot);
      for (const key of revisionKeys(snapshot)) keys.add(key);
    }
    // Only maximal known commits are parents; wall clocks never choose a winner.
    const parents = new Set(this.state.applied);
    for (const id of this.state.applied) {
      const value = await readJSON(
        path.join(this.dataRoot, "logs", id + ".json"),
      );
      for (const parent of value.parentCommitIds) parents.delete(parent);
    }
    this.state.prepared = {
      commitId: crypto.randomUUID(),
      parentCommitIds: [...parents],
      author,
      createdAt: new Date().toISOString(),
      message: message || "更新资料",
      snapshots,
      root: this.root,
      taskRoot,
      descriptors: [],
      keys: [...keys],
    };
    await this.saveState();
    return this.state.prepared.commitId;
  }
  finishSubmission() {
    if (this.publishing) return Promise.reject(Error("已有提交正在发布"));
    this.controller = new AbortController();
    this.publishing = this.publishPrepared(this.controller.signal).finally(
      () => {
        this.publishing = null;
        this.controller = null;
      },
    );
    return this.publishing;
  }
  cancelSubmission() {
    this.controller?.abort(
      Error("已暂停发布，草稿和提交快照已保留，可继续发布"),
    );
    return { paused: true };
  }
  async discardSubmission() {
    this.cancelSubmission();
    await this.publishing?.catch(() => {});
    return this.run(async () => {
      const prepared = this.state.prepared;
      if (!prepared) return { alreadyCompleted: true };
      const directory =
        prepared.kind === "checkpoint" ? "checkpoints" : "commits";
      const published = await fs
        .readFile(
          path.join(this.syncRoot, directory, prepared.commitId + ".json"),
          "utf8",
        )
        .catch(missing);
      if (published) {
        const log = parseCommitLog(published);
        if (
          log.commitId !== prepared.commitId ||
          log.projectId !== this.project.id
        )
          throw Error("已发布日志身份异常");
        await this.apply(log, published);
      }
      this.state.prepared = null;
      await this.saveState();
      this.preview = null;
      return published ? { alreadyCompleted: true } : { discarded: true };
    });
  }
  async publishPrepared(signal) {
    const prepared = this.state.prepared;
    if (!prepared) throw Error("没有待发布的提交");
    for (const snapshot of prepared.snapshots) {
      signal.throwIfAborted();
      const prior = prepared.descriptors.find(
        (item) => item.scopeId === snapshot.scopeId,
      );
      if (
        prior &&
        (await fileHash(prior.localFile).catch(() => null)) === prior.sha256
      )
        continue;
      const file = path.join(
        prepared.taskRoot,
        snapshot.scopeId + "-" + crypto.randomUUID() + ".zip",
      );
      const descriptor = await createFolderPackage(
        snapshot,
        prepared.root,
        file,
        signal,
      );
      descriptor.file =
        "packages/" + descriptor.scopeId + "--" + descriptor.sha256 + ".zip";
      descriptor.localFile = file;
      prepared.descriptors = prepared.descriptors.filter(
        (item) => item.scopeId !== descriptor.scopeId,
      );
      prepared.descriptors.push(descriptor);
      await this.run(() => this.saveState());
    }
    const log = {
      protocol: 1,
      projectId: this.project.id,
      commitId: prepared.commitId,
      parentCommitIds: prepared.parentCommitIds,
      ...(prepared.kind === "checkpoint" ? { kind: "checkpoint" } : {}),
      author: prepared.author,
      createdAt: prepared.createdAt,
      message: prepared.message,
      packages: prepared.descriptors.map(
        ({ localFile, ...descriptor }) => descriptor,
      ),
    };
    parseCommitLog(JSON.stringify(log));
    signal.throwIfAborted();
    const project = parseProjectManifest(
      await readJSON(path.join(this.syncRoot, "library.json")),
    );
    if (project.id !== this.project.id) throw Error("同步项目身份已改变");
    await fs.mkdir(path.join(this.syncRoot, "packages"), { recursive: true });
    const logDirectory =
      prepared.kind === "checkpoint" ? "checkpoints" : "commits";
    await fs.mkdir(path.join(this.syncRoot, logDirectory), { recursive: true });
    for (const item of prepared.descriptors) {
      signal.throwIfAborted();
      const target = path.join(this.syncRoot, item.file);
      const existing = await fs.stat(target).catch(missing);
      if (existing && (await fileHash(target)) === item.sha256) continue;
      const temp = target + "." + crypto.randomUUID() + ".tmp";
      await fs.copyFile(item.localFile, temp);
      if ((await fileHash(temp)) !== item.sha256)
        throw Error("同步目录写入校验失败");
      await fs.rename(temp, target);
    }
    await fs.mkdir(path.join(this.dataRoot, "archives"), { recursive: true });
    for (const item of prepared.descriptors) {
      await fs.copyFile(
        item.localFile,
        path.join(this.dataRoot, "archives", item.sha256 + ".zip"),
      );
    }
    signal.throwIfAborted();
    const raw = JSON.stringify(log),
      logPath = path.join(this.syncRoot, logDirectory, log.commitId + ".json");
    const existing = await fs.readFile(logPath, "utf8").catch(missing);
    if (existing && existing !== raw)
      throw Error("已有同编号提交，请检查同步目录");
    if (!existing) await atomicWrite(logPath, raw);
    await this.run(async () => {
      await atomicWrite(
        path.join(this.dataRoot, "logs", log.commitId + ".json"),
        raw,
      );
      this.state = {
        ...this.state,
        applied: [...new Set([...this.state.applied, log.commitId])],
        committed: [...new Set([...this.state.committed, ...prepared.keys])],
        prepared: null,
        historyKeys: {
          ...this.state.historyKeys,
          [log.commitId]: prepared.keys,
        },
        logHashes: { ...this.state.logHashes, [log.commitId]: hash(raw) },
      };
      await this.saveState();
      this.preview = null;
    });
    return {
      commitId: log.commitId,
      scopes: log.packages.map((p) => p.scopeId),
    };
  }
  history() {
    return this.run(async () => {
      const result = [];
      for (const id of this.state.applied) {
        const raw = await fs.readFile(
          path.join(this.dataRoot, "logs", id + ".json"),
          "utf8",
        );
        const log = parseCommitLog(raw);
        result.push({
          commitId: id,
          author: log.author,
          createdAt: log.createdAt,
          message: log.message,
          scopes: log.packages.map((item) => item.scopeId),
        });
      }
      return result.reverse();
    });
  }
  importLateCommitAsDraft(commitId) {
    return this.run(async () => {
      if (!/^[a-f0-9-]{36}$/i.test(commitId)) throw Error("提交编号无效");
      const raw = await fs.readFile(
        path.join(this.syncRoot, "commits", commitId + ".json"),
        "utf8",
      );
      const log = parseCommitLog(raw);
      if (
        log.projectId !== this.project.id ||
        log.commitId !== commitId ||
        log.kind === "checkpoint"
      )
        throw Error("迟到提交身份无效");
      if (
        this.state.applied.includes(commitId) ||
        this.state.importedDraftCommits?.includes(commitId)
      )
        return { alreadyImported: true };
      await this.apply(log, raw, true);
      this.waiting = this.waiting.filter((item) => item.name !== commitId);
      return { importedAsDraft: true };
    });
  }
  async createCheckpoint() {
    await this.run(async () => {
      if (this.state.prepared) throw Error("请先完成待发布任务");
      await this.receive();
      if (!this.connected || this.waiting.length)
        throw Error("请先等待已有提交完整同步");
      const snapshots = structuredClone([
        ...(await this.changes()).base.values(),
      ]);
      const logs = [];
      for (const id of this.state.applied) {
        logs.push({
          raw: await fs.readFile(
            path.join(this.dataRoot, "logs", id + ".json"),
            "utf8",
          ),
          keys: this.state.historyKeys?.[id] || [],
        });
      }
      snapshots.find((snapshot) => snapshot.scopeId === "project").checkpoint =
        { logs };
      const parents = new Set(this.state.applied);
      for (const item of logs)
        for (const id of parseCommitLog(item.raw).parentCommitIds)
          parents.delete(id);
      const taskRoot = path.join(
        this.dataRoot,
        "outgoing",
        crypto.randomUUID(),
      );
      await fs.mkdir(taskRoot, { recursive: true });
      this.state.prepared = {
        commitId: crypto.randomUUID(),
        kind: "checkpoint",
        parentCommitIds: [...parents],
        author: "历史整理",
        createdAt: new Date().toISOString(),
        message: "同步历史检查点",
        snapshots,
        root: this.root,
        taskRoot,
        descriptors: [],
        keys: [...this.state.committed],
      };
      await this.saveState();
    });
    return this.finishSubmission();
  }
  previewCleanup(commitId) {
    return this.run(() => this.cleanupPlan(commitId));
  }
  async cleanupPlan(commitId) {
    const log = parseCommitLog(
      await fs.readFile(
        path.join(this.dataRoot, "logs", commitId + ".json"),
        "utf8",
      ),
    );
    if (log.kind !== "checkpoint") throw Error("请选择已完成的检查点");
    const project = await this.decode(
      log.packages.find((item) => item.scopeId === "project"),
    );
    const covered = new Set(
      project.metadata.checkpoint.logs.map(
        (item) => parseCommitLog(item.raw).commitId,
      ),
    );
    const protectedFiles = new Set(log.packages.map((item) => item.file));
    const candidates = new Map();
    for (const directory of ["commits", "checkpoints"]) {
      const names = await fs
        .readdir(path.join(this.syncRoot, directory))
        .catch((error) =>
          error.code === "ENOENT" ? [] : Promise.reject(error),
        );
      for (const name of names.filter((item) => item.endsWith(".json"))) {
        const raw = await fs.readFile(
          path.join(this.syncRoot, directory, name),
          "utf8",
        );
        const current = parseCommitLog(raw);
        if (
          current.projectId !== this.project.id ||
          name !== current.commitId + ".json"
        )
          throw Error("同步历史目录存在异常文件");
        if (covered.has(current.commitId)) {
          if (hash(raw) !== this.state.logHashes[current.commitId])
            throw Error("历史提交内容发生变化，整理已停止");
          candidates.set(directory + "/" + name, hash(raw));
          for (const item of current.packages)
            candidates.set(item.file, item.sha256);
        } else
          for (const item of current.packages) protectedFiles.add(item.file);
      }
    }
    for (const file of protectedFiles) candidates.delete(file);
    return [...candidates].map(([file, sha256]) => ({ file, sha256 }));
  }
  cleanupHistory(commitId) {
    return this.run(async () => {
      if (this.publishing || this.state.prepared)
        throw Error("请先完成发布任务");
      await this.receive();
      if (!this.connected || this.waiting.length)
        throw Error("请先等待提交完整同步");
      const candidates = await this.cleanupPlan(commitId);
      const checkpointPath = path.join(
        this.syncRoot,
        "checkpoints",
        commitId + ".json",
      );
      const raw = await fs.readFile(checkpointPath, "utf8");
      if (hash(raw) !== this.state.logHashes[commitId])
        throw Error("远端检查点日志校验失败");
      const checkpoint = parseCommitLog(raw);
      for (const pack of checkpoint.packages) {
        const target = path.join(this.syncRoot, pack.file);
        const stat = await fs.lstat(target).catch(missing);
        if (
          !stat?.isFile() ||
          stat.size !== pack.bytes ||
          (await fileHash(target)) !== pack.sha256
        ) {
          throw Error("远端检查点包尚未同步完整或校验失败，历史清理已停止");
        }
      }
      let removed = 0;
      for (const item of candidates) {
        const target = path.resolve(this.syncRoot, item.file);
        if (!target.startsWith(this.syncRoot + path.sep))
          throw Error("历史清理路径越界");
        const stat = await fs.lstat(target).catch(missing);
        if (!stat) continue;
        if (!stat.isFile() || (await fileHash(target)) !== item.sha256)
          throw Error("待清理文件校验失败");
        const current = await fs.lstat(target);
        if (
          current.size !== stat.size ||
          current.mtimeMs !== stat.mtimeMs ||
          current.ino !== stat.ino
        )
          throw Error("历史文件正在变化，请重试");
        await fs.unlink(target);
        removed++;
      }
      return { removed };
    });
  }
  restoreAsDraft(commitId) {
    return this.run(async () => {
      if (!this.state.applied.includes(commitId))
        throw Error("提交尚未完整应用");
      const log = parseCommitLog(
        await fs.readFile(
          path.join(this.dataRoot, "logs", commitId + ".json"),
          "utf8",
        ),
      );
      const { resolveRecords, Library } = require("./library.cjs");
      const catalog = new Catalog(this.root);
      await catalog.scan();
      const library = new Library(this.root, "");
      await library.scan();
      const restored = new Set();
      try {
        for (const descriptor of log.packages) {
          let pack;
          try {
            pack = await this.decode(descriptor);
          } catch (error) {
            const knownKeys = this.state.historyKeys?.[commitId];
            if (!knownKeys) throw error;
            const keys = new Set(knownKeys);
            pack = {
              metadata: {
                files: [],
                catalog: [...catalog.revisions.values()].filter((r) =>
                  keys.has("catalog:" + r.id),
                ),
                systems: library.revisions.filter((r) =>
                  keys.has("system:" + r.id),
                ),
              },
              root: this.root,
            };
          }
          for (const file of pack.metadata.files) {
            const target = path.join(this.root, file.name);
            await fs.mkdir(path.dirname(target), { recursive: true });
            if ((await fileHash(target).catch(() => null)) !== file.sha256)
              await fs.copyFile(path.join(pack.root, file.name), target);
          }
          for (const row of resolveRecords(pack.metadata.catalog).records) {
            if (restored.has("catalog:" + row.recordId)) continue;
            if (row.conflict) throw Error("历史提交含有冲突，请逐条恢复");
            const current = catalog.snapshot.records.find(
              (item) => item.recordId === row.recordId,
            );
            if (current?.conflict) throw Error("请先处理当前资料冲突");
            await catalog.save(row.payload, current?.heads || [], "历史恢复");
            restored.add("catalog:" + row.recordId);
          }
          for (const row of resolveRecords(pack.metadata.systems).records) {
            if (restored.has("system:" + row.recordId)) continue;
            if (row.conflict) throw Error("历史系统含有冲突，请逐条恢复");
            const current = library.snapshot.records.find(
              (item) => item.recordId === row.recordId,
            );
            if (current?.conflict) throw Error("请先处理当前系统冲突");
            await library.save(
              row.payload,
              current?.heads || [],
              "历史恢复",
              "history-restore",
            );
            restored.add("system:" + row.recordId);
          }
        }
      } finally {
        library.close();
        this.preview = null;
      }
      return { restoredAsDraft: true };
    });
  }
  copyDataTo(destination) {
    return this.run(async () => {
      if (this.state.prepared || this.publishing)
        throw Error("请先完成待发布任务再更换本机数据目录");
      const target = await externalDirectory(destination, this.syncRoot);
      const relative = path.relative(this.dataRoot, target),
        reverse = path.relative(target, this.dataRoot);
      const inside = (value) =>
        !value ||
        (!path.isAbsolute(value) && value.split(path.sep)[0] !== "..");
      if (inside(relative) || inside(reverse))
        throw Error("新旧本机目录需要分别存放");
      if ((await fs.readdir(target)).length)
        throw Error("新本机数据目录必须为空");
      for (const name of await fs.readdir(this.dataRoot)) {
        if (["queries", "staging", "outgoing"].includes(name)) continue;
        await fs.cp(path.join(this.dataRoot, name), path.join(target, name), {
          recursive: true,
          force: false,
          errorOnExist: true,
          filter: async (file) => {
            if ((await fs.lstat(file)).isSymbolicLink())
              throw Error("本机目录包含链接，请先检查");
            return true;
          },
        });
      }
      const copied = await buildScopeSnapshots(
        path.join(target, "generations", this.state.generation),
        this.project.id,
      );
      const original = (await this.changes()).current;
      if (
        copied.size !== original.size ||
        [...original].some(
          ([id, snapshot]) =>
            copied.get(id)?.fingerprint !== snapshot.fingerprint,
        )
      )
        throw Error("新本机数据目录校验失败");
      return target;
    });
  }
  async close() {
    if (this.closed) return;
    this.controller?.abort(Error("程序关闭，提交任务已保存"));
    await this.publishing?.catch(() => {});
    await this.queue.catch(() => {});
    this.closed = true;
    await this.release();
  }
}
module.exports = { FolderWorkspace };
