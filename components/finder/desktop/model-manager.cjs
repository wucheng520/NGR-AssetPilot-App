// Models are data, stored outside the application. Never execute code from an imported pack.
const fs = require('node:fs/promises');
const fss = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {extract, assetURL} = require('./updater.cjs');
const RUNTIME = '1.7.1.116';
const names = ['clip-image', 'clip-text', 'dino-image'];
const helpers = ['chinese-clip/vocab.txt', 'chinese-clip/preprocessor_config.json', 'dino-preprocessor.json', 'Chinese-CLIP-LICENSE.txt', 'DINOv2-LICENSE.txt'];
async function sha(file) {
  const hash = crypto.createHash('sha256');
  for await (const bytes of fss.createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}
async function validate(dir, progress = () => {}, check = () => {}) {
  const manifestPath = path.join(dir, 'manifest.json');
  if ((await fs.stat(manifestPath)).size > 65536) throw Error('模型清单过大');
  const raw = await fs.readFile(manifestPath);
  const m = JSON.parse(raw.toString('utf8'));
  if (m.format !== 1 || m.backend !== 'tensorrt-rtx') throw Error('请选择 TensorRT for RTX 模型包，旧版 PyTorch 模型不能导入');
  if (m.runtimeVersion !== RUNTIME) throw Error(`模型运行环境不兼容，需要 TensorRT for RTX ${RUNTIME}`);
  if (!/^[\w-]{1,100}$/.test(m.id || '') || m.preprocess !== 'qif-exif-rgb-clip224-dino224-v1' || m.textLength !== 52 || m.precision !== 'fp32' || !Array.isArray(m.engines) || m.engines.length !== 3) throw Error('模型格式不受支持');
  const files = ['manifest.json', ...helpers];
  let total = 0, done = 0;
  for (const name of names) {
    const e = m.engines.find(e => e.name === name);
    if (!e || e.file !== name + '.trt' || !Number.isSafeInteger(e.size) || e.size <= 0 || e.size > 1e9 || !/^[a-f0-9]{64}$/.test(e.sha256)) throw Error('模型文件清单无效');
    files.push(e.file); total += e.size;
  }
  async function inventory(folder, prefix = '') {
    for (const item of await fs.readdir(folder, {withFileTypes:true})) {
      const relative = prefix + item.name;
      if (item.isDirectory() && relative === 'chinese-clip') await inventory(path.join(folder,item.name), relative + '/');
      else if (!item.isFile() || !files.includes(relative)) throw Error('模型包包含不支持的文件：' + relative);
    }
  }
  await inventory(dir);
  // Only known data files are copied; reject links inside the pack.
  for (const file of files) {
    check();
    let current = dir;
    for (const part of file.split('/')) {
      current = path.join(current, part);
      if ((await fs.lstat(current)).isSymbolicLink()) throw Error('模型包不能包含符号链接');
    }
    const stat = await fs.stat(current);
    if (!stat.isFile() || !stat.size) throw Error('模型文件缺失：' + file);
    if (!file.endsWith('.trt') && stat.size > 2e6) throw Error('模型辅助文件过大');
  }
  for (const e of m.engines) {
    check(); progress(done, total);
    const file = path.join(dir, e.file);
    if ((await fs.stat(file)).size !== e.size || await sha(file) !== e.sha256) throw Error('模型文件校验失败：' + e.file);
    done += e.size; progress(done, total);
  }
  return {manifest:m, files, fingerprint:crypto.createHash('sha256').update(raw).digest('hex').slice(0, 20)};
}
class ModelManager {
  constructor({root, source, onInstalled, notify = () => {}, fetcher = fetch}) {
    Object.assign(this, {root, source, onInstalled, notify, fetcher});
    this.state = {phase:'idle', done:0, total:0}; this.busy = false;
  }
  status() {return {...this.state, busy:this.busy, download:this.source, directory:this.root};}
  update(values) {
    Object.assign(this.state, values);
    if(values.phase || Date.now() - (this.lastNotification || 0) > 150) {
      this.lastNotification = Date.now(); this.notify(this.status());
    }
  }
  check() {if (this.cancelled) throw Error('操作已取消，原模型保留');}
  cancel() {if (this.busy) {this.cancelled = true; this.controller?.abort();} return this.status();}
  start(task) {
    if (this.busy) throw Error('已有模型任务正在进行');
    this.busy = true; this.cancelled = false; this.update({phase:'preparing', done:0, total:0, error:''});
    this.work = (async () => {
      let stage;
      try {
        await fs.mkdir(this.root, {recursive:true});
        stage = path.join(this.root, '.install-' + crypto.randomUUID());
        await fs.mkdir(stage);
        const afterCommit = await task(stage);
        this.check();
        this.update({phase:'verifying', done:0, total:0});
        const info = await validate(stage, (done,total) => this.update({done,total}), () => this.check());
        this.check();
        const target = path.join(this.root, info.manifest.id + '-' + info.fingerprint);
        if (await fs.stat(target).catch(() => null)) {
          try {await validate(target);}
          catch {await fs.rename(target, target + '.damaged-' + crypto.randomUUID());}
        }
        if (!await fs.stat(target).catch(() => null)) await fs.rename(stage, target);
        // Activation is committed only after the entire model is valid.
        this.check(); await this.onInstalled(target);
        if (afterCommit) await afterCommit().catch(() => {});
        this.update({phase:'ready', modelPath:target});
      } catch (e) {this.update({phase:this.cancelled ? 'cancelled' : 'error', error:e.message});}
      finally {
        // stage is always an owned UUID child of this.root, never an imported directory.
        if (stage && path.dirname(stage) === path.resolve(this.root)) await fs.rm(stage, {recursive:true, force:true}).catch(() => {});
        this.busy = false; this.controller = null; this.notify(this.status());
      }
    })();
    return this.status();
  }
  owns(directory) {
    if (!directory) return false;
    const target = path.resolve(directory);
    return path.relative(this.root, path.dirname(target)) === "" &&
      /^[\w-]+-[a-f0-9]{20}$/.test(path.basename(target));
  }
  async uninstall(directory, deactivate) {
    if (this.busy) throw Error("已有模型任务正在进行");
    if (!this.owns(directory)) throw Error("此模型不是由快速找界面安装");
    this.busy = true;
    let staged;
    const target = path.resolve(directory);
    try {
      const item = await fs.lstat(target).catch(error => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (item) {
        const root = await fs.realpath(this.root);
        const resolved = await fs.realpath(target);
        if (!item.isDirectory() || item.isSymbolicLink() || path.relative(root, path.dirname(resolved))) {
          throw Error("模型文件夹不在已安装模型目录内");
        }
        staged = path.join(root, ".uninstall-" + crypto.randomUUID());
        await fs.rename(resolved, staged);
      }
      try {
        await deactivate();
      } catch (error) {
        if (staged) await fs.rename(staged, target);
        throw error;
      }
      if (staged) await fs.rm(staged, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
      this.update({ phase: "idle", modelPath: "", done: 0, total: 0, error: "" });
    } finally {
      this.busy = false;
      this.notify(this.status());
    }
  }
  import(source, zip = false) {
    return this.start(async stage => {
      this.update({phase:zip ? 'extracting' : 'importing'});
      if (zip) {
        if ((await fs.stat(source)).size > 1.5e9) throw Error('模型压缩包过大');
        await extract(source, stage);
        // Accept the published flat archive, or a single enclosing directory.
        if (!await fs.stat(path.join(stage,'manifest.json')).catch(() => null)) {
          const items = await fs.readdir(stage, {withFileTypes:true});
          if (items.length !== 1 || !items[0].isDirectory()) throw Error('压缩包中未找到 manifest.json');
          const inner = path.join(stage, items[0].name);
          for (const entry of await fs.readdir(inner)) await fs.rename(path.join(inner, entry), path.join(stage, entry));
          await fs.rmdir(inner);
        }
      } else {
        const info = await validate(source, (done,total) => this.update({done,total}), () => this.check());
        this.update({phase:'importing', done:0, total:info.files.length});
        for (const file of info.files) {
          this.check(); await fs.mkdir(path.dirname(path.join(stage,file)), {recursive:true});
          await fs.copyFile(path.join(source,file), path.join(stage,file));
          this.update({done:this.state.done + 1});
        }
      }
    });
  }
  download() {
    const m = this.source;
    if (!m || !Number.isSafeInteger(m.bytes) || m.bytes <= 0 || m.bytes > 1.5e9 || !/^[a-f0-9]{64}$/.test(m.sha256)) throw Error('模型下载源尚未配置，请导入离线模型包');
    const url = assetURL(m.url, m.repository);
    return this.start(async stage => {
      const archive = path.join(this.root, m.sha256 + '.zip.part');
      this.controller = new AbortController();
      // A partial download is kept for retry; a corrupt full file is discarded.
      let offset = (await fs.stat(archive).catch(() => null))?.size || 0;
      if (offset >= m.bytes) {if (offset !== m.bytes || await sha(archive) !== m.sha256) {await fs.unlink(archive); offset = 0;}}
      this.update({phase:'downloading', done:offset, total:m.bytes});
      if (offset < m.bytes) {
        const response = await this.fetcher(url, {headers:offset ? {Range:`bytes=${offset}-`} : {}, signal:AbortSignal.any([this.controller.signal, AbortSignal.timeout(60*60*1000)])});
        if (!response.ok || !response.body) throw Error('模型下载失败：HTTP ' + response.status);
        if (response.status === 206) {
          if (!new RegExp(`^bytes ${offset}-\\d+/${m.bytes}$`).test(response.headers.get('content-range') || '')) throw Error('下载服务器返回的续传范围无效');
        } else {offset = 0; this.update({done:0});}
        const handle = await fs.open(archive, offset ? 'a' : 'w');
        try {
          for await (const chunk of response.body) {
            this.check();
            if (this.state.done + chunk.length > m.bytes) throw Error('模型下载大小与清单不符');
            await handle.writeFile(chunk);
            this.update({done:this.state.done + chunk.length});
          }
        } finally {await handle.close();}
      }
      this.check(); this.update({phase:'verifying'});
      if ((await fs.stat(archive)).size !== m.bytes || await sha(archive) !== m.sha256) {
        if ((await fs.stat(archive)).size >= m.bytes) await fs.unlink(archive);
        throw Error('模型下载校验失败，请重试；原模型保留');
      }
      this.update({phase:'extracting', done:0, total:0});
      await extract(archive, stage); this.check();
      // Remove only our download temporary after successful activation. Import sources are never deleted.
      return () => fs.unlink(archive);
    });
  }
}
module.exports = {ModelManager, validate, sha, RUNTIME};
