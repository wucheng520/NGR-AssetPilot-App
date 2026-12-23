const fs = require('node:fs/promises');
const {createReadStream, createWriteStream, existsSync} = require('node:fs');
const {createHash, randomUUID} = require('node:crypto');
const {Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const path = require('node:path');
const {extract} = require('./updater.cjs');

const source = Object.freeze({
  version: '0.7.5-win32-x64',
  bytes: 304240177,
  sha256: '35ca7990d09b4bb2464d99ce3bcb38927e4c0ec89cab0d095897020577fd7159',
  url: 'https://github.com/907609732/lingtu-interface-finder-releases/releases/download/v0.7.5/quick-interface-finder-0.7.5-extension.zip',
});
const required = ['worker/python.exe', 'worker/main.py', 'media-tools/ffmpeg.exe', 'media-tools/ffprobe.exe'];
const installs = new Map();

class RuntimeComponents {
  constructor(root, fetcher) {
    this.root = root;
    this.fetcher = fetcher;
    this.directory = path.join(root, source.version + '-' + source.sha256);
  }
  ready() {
    return existsSync(path.join(this.directory, '.complete')) &&
      required.every(file => existsSync(path.join(this.directory, file)));
  }
  status() {
    const job = installs.get(this.directory);
    return {ready: this.ready(), busy: Boolean(job), bytes: source.bytes, phase: job?.phase, done: job?.done ?? 0};
  }
  async install(offlineArchive) {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('此组件仅支持 Windows x64');
    if (this.ready()) return this.status();
    if (installs.has(this.directory)) return installs.get(this.directory).task;
    const job = {phase: 'preparing', done: 0};
    job.task = this.stage(offlineArchive, job).finally(() => installs.delete(this.directory));
    installs.set(this.directory, job);
    return job.task;
  }
  async stage(offlineArchive, job) {
    await fs.mkdir(this.root, {recursive:true});
    const work = await fs.mkdtemp(path.join(this.root, '.install-'));
    try {
      const archive = path.join(work, 'download.zip');
      let input;
      if (offlineArchive) {
        job.phase = 'importing';
        input = createReadStream(offlineArchive);
      } else {
        job.phase = 'downloading';
        const response = await this.fetcher(source.url, {signal:AbortSignal.timeout(900000)});
        if (!response.ok || !response.body) throw Error('组件下载失败，HTTP ' + response.status);
        input = response.body;
      }
      const digest = createHash('sha256');
      let bytes = 0;
      await pipeline(input, new Transform({transform(chunk, _encoding, next) {
        bytes += chunk.length;
        if (bytes > source.bytes) return next(Error('组件包大小不符'));
        digest.update(chunk);
        job.done = bytes;
        next(null, chunk);
      }}), createWriteStream(archive, {flags:'wx'}));
      job.phase = 'verifying';
      if (bytes !== source.bytes || digest.digest('hex') !== source.sha256) {
        throw Error('组件包校验失败，请重新下载或选择官方 0.7.5 扩展 ZIP');
      }
      const unpacked = path.join(work, 'unpacked');
      const prefix = 'quick-interface-finder-0.7.5/resources/';
      job.phase = 'extracting';
      await extract(archive, unpacked, filename =>
        filename.startsWith(prefix + 'worker/') || filename.startsWith(prefix + 'media-tools/'));
      const resources = path.join(unpacked, 'quick-interface-finder-0.7.5', 'resources');
      job.phase = 'installing';
      for (const file of required) await fs.access(path.join(resources, file));
      const candidate = path.join(work, 'runtime-' + randomUUID());
      await fs.mkdir(candidate);
      for (const name of ['worker', 'media-tools']) {
        await fs.rename(path.join(resources, name), path.join(candidate, name));
      }
      await fs.writeFile(path.join(candidate, '.complete'), source.sha256, {flag:'wx'});
      try {
        await fs.rename(candidate, this.directory);
      } catch (error) {
        if (!this.ready()) throw error;
      }
      return {ready:true, busy:false, bytes:source.bytes};
    } finally {
      await fs.rm(work, {recursive:true, force:true});
    }
  }
}

module.exports = {RuntimeComponents, source};
