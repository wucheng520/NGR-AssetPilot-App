// A normal, independently editable file copy for browsing without the app.
// Immutable originals remain authoritative so external edits cannot corrupt history.
const fs = require('node:fs/promises');
const {createReadStream, constants} = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const lockfile = require('proper-lockfile');
const sanitize = require('sanitize-filename');
const {Library, hash, atomicWrite} = require('./library.cjs');
const {Catalog} = require('./catalog.cjs');

const VIEW = '素材';
const onDemand = manifest => manifest.readableMedia === 'on-demand';
const key = s => s.normalize('NFC').toLowerCase();
const missing = e => { if (e.code === 'ENOENT') return null; throw e; };
async function digest(file) {
  const h = crypto.createHash('sha256');
  for await (const b of createReadStream(file)) h.update(b);
  return h.digest('hex');
}
function nameFor(raw, ext = '') {
  let name = sanitize(String(raw || ''), {replacement: '_'}) || '未命名';
  // Windows also reserves superscript COM/LPT device numbers.
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) name = '_' + name;
  if (ext && !path.extname(name)) name += '.' + ext;
  return sanitize(name, {replacement: '_'});
}
function numbered(name, n, file) {
  const ext = file ? path.extname(name) : '', suffix = ` (${n})`;
  let base = ext ? name.slice(0, -ext.length) : name;
  while (Buffer.byteLength(base + suffix + ext) > 255) base = Array.from(base).slice(0, -1).join('');
  return base + suffix + ext;
}
function planTree(systems, records, previous = []) {
  const entities = new Map(), warnings = [];
  const overlays = new Map(records.map(r => [r.recordId, r.payload]));
  for (const r of records) if (r.payload.kind === 'folder') entities.set(r.recordId, {...r.payload, type: 'directory'});
  for (const r of systems) {
    const s = r.payload, folderId = 'system_' + r.recordId;
    entities.set(folderId, {id: folderId, name: s.name, folderId: '', type: 'directory', deleted: s.deleted});
    if (s.deleted) continue;
    for (const screen of s.screens) for (const im of screen.images) {
      if (!im.current) continue;
      const id = 'sys_' + im.id, p = {...im, folderId, ...overlays.get(id)};
      if (!p.deleted) entities.set(id, {id, name: p.name, folderId: p.folderId || '', type: 'file', hash: im.hash, source: 'assets/' + im.hash + '.' + im.ext, ext: im.ext});
    }
  }
  for (const r of records) {
    const p = r.payload;
    if (p.kind === 'asset' && p.file && !p.deleted) entities.set(p.id, {id: p.id, name: p.name, folderId: p.folderId || '', type: 'file', hash: p.file.split('.')[0], source: 'media/' + p.file, ext: p.file.split('.')[1]});
  }
  const children = new Map();
  for (const e of entities.values()) {
    if (e.deleted) continue;
    const parent = e.folderId || '';
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(e);
  }
  const old = new Map(previous.map(e => [e.id, e])), result = [], visited = new Set();
  function walk(parent, rel, depth = 0) {
    if (depth > 100) throw Error('文件夹层级过深，暂不能生成素材目录');
    const list = (children.get(parent) || []).sort((a,b) => a.id.localeCompare(b.id)), used = new Set(), names = new Map();
    // Keep a previous collision suffix stable when another sibling disappears.
    for (const e of list) {
      const prior = old.get(e.id);
      if (prior?.name === e.name && prior.folderId === parent && prior.type === e.type) {
        const n = prior.rel.split('/').at(-1);
        if (n === nameFor(n) && !used.has(key(n))) {names.set(e.id, n); used.add(key(n));}
      }
    }
    for (const e of list) {
      if (names.has(e.id)) continue;
      const base = nameFor(e.name, e.type === 'file' ? e.ext : '');
      let n = base, i = 2;
      while (used.has(key(n))) n = numbered(base, i++, e.type === 'file');
      used.add(key(n)); names.set(e.id, n);
    }
    for (const e of list) {
      if (visited.has(e.id)) continue;
      visited.add(e.id);
      const n = names.get(e.id), target = rel ? rel + '/' + n : n;
      result.push({...e, rel: target});
      if (n !== e.name) warnings.push(`“${e.name}”在磁盘中保存为“${n}”`);
      if (e.type === 'directory') walk(e.id, target, depth + 1);
    }
  }
  walk('', '');
  for (const e of entities.values()) if (!e.deleted && !visited.has(e.id)) warnings.push(`“${e.name}”的上级文件夹已删除、尚未同步或存在循环，暂不生成`);
  return {entries: result, warnings};
}

class ReadableTree {
  constructor(root, {guard = async()=>{}, canWrite = ()=>true, localBase} = {}) {
    this.root = path.resolve(root);
    this.localBase = localBase;
    this.view = path.join(localBase || this.root, VIEW);
    this.control = path.join(localBase || this.root, 'catalog');
    this.guard = guard; this.canWrite = canWrite;
    this.state = {path: this.view, phase: '等待整理素材目录', files: 0, warnings: []};
    this.library = new Library(this.root, '');
    this.catalog = new Catalog(this.root);
  }
  status() { return {...this.state}; }
  async openView(cache, guard = this.guard) {
    const manifest = JSON.parse(await fs.readFile(path.join(this.root, 'library.json'), 'utf8'));
    if (!onDemand(manifest)) return this.view;
    const root = await fs.realpath(this.root);
    const base = path.resolve(cache, 'readable-media');
    // Check the existing ancestor before creating anything, including through a junction.
    let ancestor = base;
    while (true) {
      const resolved = await fs.realpath(ancestor).catch(missing);
      if (resolved) {
        const relative = path.relative(root, path.resolve(resolved, path.relative(ancestor, base)));
        if (!relative || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..')) {
          throw Error('素材缓存必须位于共享项目之外');
        }
        break;
      }
      ancestor = path.dirname(ancestor);
    }
    await fs.mkdir(base, {recursive:true});
    const local = new ReadableTree(this.root, {guard, localBase:base});
    const status = await local.sync(true);
    if (status.error) throw Error(status.error);
    return status.path;
  }
  async safe(base, rel, createParents = false) {
    const parts = rel.split('/');
    if (!rel || parts.some(s => !s || s === '.' || s === '..' || s.includes('\\') || s !== nameFor(s))) throw Error('素材目录路径无效');
    const absolute = path.resolve(base, ...parts), relative = path.relative(base, absolute);
    if (relative === '..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative)) throw Error('素材目录不能越界');
    let cursor = base;
    const baseStat = await fs.lstat(base).catch(missing);
    if (baseStat?.isSymbolicLink() && path.resolve(base)!==this.root) throw Error('素材目录不能是符号链接或目录联接');
    for (let i=0; i<parts.length; i++) {
      cursor = path.join(cursor, parts[i]);
      const st = await fs.lstat(cursor).catch(missing);
      if (st?.isSymbolicLink()) throw Error('素材目录中存在符号链接或目录联接，已停止整理');
      if (i < parts.length - 1) {
        if (st && !st.isDirectory()) throw Error('素材路径被其他文件占用');
        if (!st && createParents) await fs.mkdir(cursor);
      }
    }
    return absolute;
  }
  async readState(file, projectId) {
    const raw = await fs.readFile(file, 'utf8').catch(missing);
    if (raw === null) return null;
    const {checksum, ...body} = JSON.parse(raw);
    if (checksum !== hash(JSON.stringify(body)) || body.protocol !== 1 || body.projectId !== projectId || !Array.isArray(body.entries)) throw Error('素材目录清单损坏，已停止整理，原件仍保留');
    for (const e of body.entries) {
      if (!['file','directory'].includes(e.type) || (e.type === 'file' && !/^[a-f0-9]{64}$/.test(e.hash))) throw Error('素材目录清单内容无效');
      await this.safe(this.view, e.rel);
    }
    return body;
  }
  async writeState(file, body) { await atomicWrite(file, JSON.stringify({...body, checksum: hash(JSON.stringify(body))})); }
  async sync(force = false) {
    if (this.closed) return this.status();
    if (this.running) { if(force)this.again = true; await this.running; return this.status(); }
    if (!this.canWrite()) {this.state.phase = '共享目录只读，素材目录暂停更新'; return this.status();}
    if (!force && Date.now() - (this.checked || 0) < 3000) return this.status();
    this.running = this.run(force).catch(e => {
      this.state.error = e.message;
      this.state.phase = e.code === 'ELOCKED' ? '其他电脑正在整理素材目录' : '素材目录待同步';
    }).finally(() => {this.running = null; this.checked = Date.now();});
    await this.running;
    if (this.again) {this.again = false; return this.sync(true);}
    return this.status();
  }
  async run(force = false) {
    await this.guard();
    const manifestPath = path.join(this.root, 'library.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    const retire = !this.localBase && onDemand(manifest);
    const output = this.localBase || this.root;
    await this.safe(output, 'catalog');
    const stateFile = path.join(this.control, 'readable-tree.json'), pendingFile = path.join(this.control, 'readable-tree.pending.json');
    const retired = old => {
      this.state = {...this.state, mode:'on-demand', phase:'素材在本机按需生成', error:'', files:0, warnings:old?.warnings||[]};
    };
    if (retire && !await fs.lstat(pendingFile).catch(missing)) {
      const old = await this.readState(stateFile, manifest.id);
      if (!old?.entries.length) {
        retired(old);
        return;
      }
    }
    await fs.mkdir(this.control, {recursive:true});
    let lost = false;
    const release = await lockfile.lock(path.join(this.control, 'readable-tree'), {realpath:false, stale:120000, update:10000, retries:0, onCompromised:()=>{lost=true;}});
    const check = async()=> {
      if (lost || this.closed) throw Error('素材目录任务已停止');
      await this.guard();
      const current = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
      if (current.id !== manifest.id) throw Error('项目身份改变，素材目录已停止更新');
      if (onDemand(current) !== onDemand(manifest)) throw Error('素材目录模式已变更，请重试');
    };
    try {
      await this.safe(output, VIEW);
      const old = await this.readState(stateFile, manifest.id), pending = await this.readState(pendingFile, manifest.id);
      if (!retire && !old && !pending && (await fs.readdir(this.view).catch(e=>{if(e.code==='ENOENT')return [];throw e;})).length) throw Error('已有非软件管理的“素材”目录，请先将该目录改名后重试');
      const committed = old?.entries || [];
      // A pending path may be an unrelated file that blocked publication.
      const committedPaths = new Set(committed.map(e=>e.type+':'+key(e.rel)));
      const owned = [...committed, ...(pending?.entries||[]).filter(e=>!retire || committedPaths.has(e.type+':'+key(e.rel)))];
      const mode = retire ? 'on-demand' : 'shared';
      if (retire && !owned.length && !pending) {
        retired(old);
        return;
      }
      const [lib, cat] = await Promise.all([this.library.scan(), this.catalog.scan()]);
      if (lib.warnings.length || cat.warnings.length || lib.pending || cat.pending) throw Error('有修订未完整到达，保留上次素材目录');
      const fingerprint = hash(JSON.stringify([lib.records,cat.records].map(rs=>rs.map(r=>[r.recordId,r.heads]).sort())));
      if (!retire && old?.fingerprint === fingerprint && !pending && !force && await fs.stat(this.view).catch(missing)) {this.state = {...this.state, mode, phase:'素材目录已同步', error:'', files:old.entries.filter(e=>e.type==='file').length, warnings:old.warnings||[]}; return;}
      this.state.phase = '正在按软件文件夹整理素材';
      const plan = retire ? {entries:[], warnings:old?.warnings||[]} : planTree(lib.records, cat.records, old?.entries);
      for (const entry of plan.entries) {
        if (entry.source?.startsWith("media/"))
          entry.source = path.relative(this.root, this.catalog.filePath(path.basename(entry.source))).split(path.sep).join("/");
      }
      const next = {protocol:1, projectId:manifest.id, fingerprint:retire ? '' : fingerprint, ...plan};
      // Journal claims only planned paths; recovery verifies content before touching anything.
      if (!retire) {
        await fs.mkdir(this.view, {recursive:true});
        await this.writeState(pendingFile, next);
      }
      const ownedPaths = new Map(), ownedIds = new Map(), plannedIds = new Map(plan.entries.map(e=>[e.id,e]));
      const plannedPaths = new Map(plan.entries.map(e=>[key(e.rel),e]));
      for(const e of owned) {
        if(!ownedPaths.has(key(e.rel)))ownedPaths.set(key(e.rel),[]);
        ownedPaths.get(key(e.rel)).push(e);
        if(!ownedIds.has(e.id))ownedIds.set(e.id,[]);
        ownedIds.get(e.id).push(e);
      }
      const ownedAt = rel => ownedPaths.get(key(rel))||[];
      const recovery = path.join(this.control, 'readable-recovery');
      const preserve = async(file, rel) => {
        await check();
        await this.safe(output, 'catalog/readable-recovery');
        await fs.mkdir(recovery, {recursive:true});
        const recoveryItem = path.join(recovery, crypto.randomUUID());
        await fs.mkdir(recoveryItem);
        const target = path.join(recoveryItem, path.basename(rel));
        await fs.rename(file, target);
        this.state.warnings.push(`磁盘上修改过的文件已保留至 catalog/readable-recovery：${rel}`);
      };
      this.state.warnings = [...plan.warnings];
      if (retire) {
        // The copy may be the last intact copy if an original has not synced yet.
        const verified = new Set();
        for (const entry of owned.filter(e=>e.type==='file')) {
          if (typeof entry.source !== 'string' || !/^(assets|media)\/(?:[^/]+\/)*[a-f0-9]{64}\.[a-z0-9]{1,16}$/i.test(entry.source)
              || path.basename(entry.source).split('.')[0] !== entry.hash) throw Error('素材原件路径无效：'+entry.rel);
          if (verified.has(entry.source)) continue;
          const source = await this.safe(this.root, entry.source);
          if (await digest(source).catch(missing) !== entry.hash) throw Error('原素材校验失败：'+entry.name);
          verified.add(entry.source);
        }
      }
      // Validate new content before retiring any previous, readable copy.
      // Current immutable originals are content addressed; previews and vectors are untouched.
      for (const e of plan.entries.filter(e=>e.type==='file')) {
        const prior = (ownedIds.get(e.id)||[]).find(o=>o.hash===e.hash && o.rel===e.rel);
        if (!prior) {
          const source = await this.safe(this.root, e.source);
          if (await digest(source) !== e.hash) throw Error('原素材校验失败：'+e.name);
        }
      }
      // On Windows a rename which changes only casing otherwise looks like an unchanged path.
      if (process.platform === 'win32') {
        for (const e of plan.entries) {
          const prior = (ownedIds.get(e.id)||[]).find(o=>key(o.rel)===key(e.rel) && o.rel!==e.rel);
          if (!prior) continue;
          const from = await this.safe(this.view,prior.rel), to = await this.safe(this.view,e.rel);
          if (await fs.lstat(from).catch(missing)) {await check(); await fs.rename(from,to);}
        }
      }
      // Retire old managed files first. Never recursively delete directories or unknown files.
      for (const entry of owned.filter(e=>e.type==='file')) {
        const same = plannedIds.get(entry.id);
        if (same?.rel===entry.rel && same?.hash===entry.hash) continue;
        const file = await this.safe(this.view, entry.rel), st = await fs.lstat(file).catch(missing);
        if (!st) continue;
        if (!st.isFile()) throw Error('素材文件路径被目录占用：'+entry.rel);
        const sha = await digest(file);
        // A file at this path may already be the new generation after a crash.
        if (plannedPaths.get(key(entry.rel))?.hash===sha) continue;
        await check();
        if (retire) {
          const current = await fs.lstat(file).catch(missing);
          if (!current) continue;
          if (!current.isFile() || current.ino!==st.ino || current.size!==st.size
              || current.mtimeMs!==st.mtimeMs || current.ctimeMs!==st.ctimeMs) {
            throw Error('素材副本正在被修改，请稍后重试：'+entry.rel);
          }
        }
        if (ownedAt(entry.rel).some(e=>e.hash===sha)) await fs.unlink(file);
        else await preserve(file, entry.rel);
      }
      for (const e of owned.filter(e=>e.type==='directory').sort((a,b)=>b.rel.length-a.rel.length)) {
        if (plannedPaths.get(key(e.rel))?.type==='directory') continue;
        const dir = await this.safe(this.view, e.rel);
        await check();
        await fs.rmdir(dir).catch(err=>{if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(err.code))throw err;});
      }
      for (const e of plan.entries) {
        await check();
        const dest = await this.safe(this.view, e.rel, true), st = await fs.lstat(dest).catch(missing);
        if (e.type === 'directory') {
          if (st && !st.isDirectory()) throw Error('同名文件占用素材文件夹：'+e.rel);
          if (!st) await fs.mkdir(dest);
          continue;
        }
        if (st) {
          if (!st.isFile()) throw Error('同名文件夹占用素材文件：'+e.rel);
          const previous = ownedAt(e.rel).find(o=>o.hash===e.hash && o.size===st.size && o.mtimeMs===st.mtimeMs);
          if (previous || await digest(dest) === e.hash) {e.size=st.size;e.mtimeMs=st.mtimeMs;continue;}
          if (!ownedAt(e.rel).length) throw Error('磁盘上已有不同内容的同名文件，已停止覆盖：'+e.rel);
          await preserve(dest, e.rel);
        }
        const source = await this.safe(this.root, e.source);
        const tempName = crypto.randomUUID()+'.tmp', temp = path.join(this.control,tempName);
        try {
          await fs.copyFile(source,temp,constants.COPYFILE_EXCL|constants.COPYFILE_FICLONE);
          if (await digest(temp) !== e.hash) throw Error('原素材校验失败：'+e.name);
          await check();
          await this.safe(this.view,e.rel);
          if (await fs.lstat(dest).catch(missing)) throw Error('素材目标刚被其他程序占用：'+e.rel);
          await fs.rename(temp,dest);
          const published = await fs.stat(dest);e.size=published.size;e.mtimeMs=published.mtimeMs;
        } finally {await fs.unlink(temp).catch(()=>{});}
      }
      await check();
      next.warnings = this.state.warnings;
      await this.writeState(stateFile, next);
      if (!retire || pending) await fs.unlink(pendingFile);
      if (retire && committed.length) await fs.rmdir(this.view).catch(err=>{if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(err.code))throw err;});
      this.state = {...this.state, mode, phase:retire?'素材在本机按需生成':'素材目录已同步', error:'', files:plan.entries.filter(e=>e.type==='file').length};
    } finally {await release().catch(()=>{});}
  }
  async close() {this.closed=true; await this.running;}
}
module.exports = {ReadableTree, planTree, nameFor, VIEW};
