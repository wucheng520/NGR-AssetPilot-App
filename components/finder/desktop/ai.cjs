const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const { EventEmitter } = require("node:events");
const MAX_RUNTIME_EXECUTABLE = 100;
const ascii = value => /^[\x00-\x7f]*$/.test(value);
const canonical = value => path.normalize(value.replace(/^\\\\\?\\UNC\\/i,'\\\\').replace(/^\\\\\?\\/,'')).toLowerCase();
function pathConflict(message){const error=Error(message);error.code='QIF_RUNTIME_PATH_CONFLICT';return error;}
function plainParents(directory){
  const chain=[];let cursor=directory;
  while(cursor!==path.dirname(cursor)){chain.unshift(cursor);cursor=path.dirname(cursor);}
  for(const parent of chain){
    try{const info=fs.lstatSync(parent);if(info.isSymbolicLink()||!info.isDirectory())throw pathConflict('推理缓存目录被链接或其他文件占用：'+parent);}
    catch(error){if(error.code!=='ENOENT')throw error;}
  }
}
function executablePath(file){
  // NVIDIA's DLL loader can hit MAX_PATH even when every character is ASCII.
  if(process.platform!=='win32'||(ascii(file)&&file.length<=MAX_RUNTIME_EXECUTABLE))return file;
  const source=fs.realpathSync.native(path.dirname(file));
  const name=require('node:crypto').createHash('sha256').update(canonical(source)).digest('hex').slice(0,24);
  const identity=require('node:crypto').createHash('sha256').update(process.env.USERPROFILE||process.env.USERNAME||source).digest('hex').slice(0,8);
  const candidates=[
    process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'QuickInterfaceFinder','runtime-links'),
    process.env.USERPROFILE&&path.join(process.env.USERPROFILE,'.qif-runtime'),
    path.join(require('node:os').tmpdir(),'qif-runtime'),
    path.join(process.env.PUBLIC||'C:\\Users\\Public','Documents','QIF-RT',identity),
  ].filter(Boolean);
  for(const base of [...new Set(candidates)]){
    const link=path.join(base,name),executable=path.join(link,path.basename(file));
    if(!path.isAbsolute(base)||!ascii(executable)||executable.length>MAX_RUNTIME_EXECUTABLE)continue;
    try{
      plainParents(base);fs.mkdirSync(base,{recursive:true});plainParents(base);
      try{fs.symlinkSync(source,link,'junction');}catch(error){if(error.code!=='EEXIST')throw error;}
      const info=fs.lstatSync(link);
      if(!info.isSymbolicLink()||canonical(fs.realpathSync.native(link))!==canonical(source)||!fs.statSync(link).isDirectory())throw pathConflict('推理运行时目录映射校验失败：'+link);
      return executable;
    }catch(error){if(error.code==='QIF_RUNTIME_PATH_CONFLICT')throw error;}
  }
  throw Error('RTX 运行时需要可写且长度不超过100字符的英文缓存路径；请检查用户目录或公共文档目录');
}
class AI extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.seq = 0;
    this.pending = new Map();
    this.inferenceQueue = [];
    this.activeInference = false;
    this.state = { ready: false, phase: "未加载模型", done: 0, total: 0 };
  }
  start() {
    if (this.child) return;
    const { packaged, root } = this.options;
    const resources = this.options.resolveResources?.() || this.options.resources;
    const executable = path.join(resources, "worker", "python.exe");
    if (packaged && !fs.existsSync(executable))
      throw new Error("请安装 AI 搜图运行组件");
    const workerExecutable=executablePath(packaged ? executable : this.options.python || process.env.QUICK_UI_PYTHON || "python");
    const workerEntry = path.join(root, "worker", "main.py");
    // Python cannot open Electron ASAR paths. Pass the application-owned entry
    // while resolving Python packages beside the verified portable executable.
    const args = packaged && fs.existsSync(workerEntry)
      ? ["-c", "import base64,sys; __file__=sys.argv[1]; exec(compile(base64.b64decode(sys.argv[2]), __file__, 'exec'))",
        path.join(path.dirname(workerExecutable), "main.py"), fs.readFileSync(workerEntry).toString("base64")]
      : [packaged ? path.join(path.dirname(workerExecutable), "main.py") : workerEntry];
    const child = spawn(
      workerExecutable,
      [
        "-B",
        "-u",
        ...args,
      ],
      {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...process.env,
          PYTHONIOENCODING: "utf-8",
          PYTHONDONTWRITEBYTECODE: "1",
          HF_HUB_OFFLINE: "1",
          TRANSFORMERS_OFFLINE: "1",
        },
      },
    );
    this.child = child;
    let buf = "",
      errors = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (this.child !== child) return;
      buf += chunk;
      let pos;
      while ((pos = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, pos);
        buf = buf.slice(pos + 1);
        try {
          const m = JSON.parse(line);
          if (m.id) {
            const p = this.pending.get(m.id);
            if (p) {
              clearTimeout(p.timer);
              this.pending.delete(m.id);
              m.error ? p.reject(new Error(m.error)) : p.resolve(m.result);
            }
          } else {
            if (m.event === "progress") this.state = { ...this.state, ...m };
            this.emit("event", m);
          }
        } catch {}
      }
    });
    child.stderr.on("data", (c) => {
      errors = (errors + c).slice(-3000);
    });
    child.on("error", (e) => {
      if (this.child === child) this.fail(e);
    });
    child.on("exit", (code) => {
      if (this.child !== child) return;
      this.child = null;
      this.state = { ...this.state, ready: false, phase: "推理进程已退出" };
      this.fail(new Error("AI 进程退出：" + code + " " + errors));
      this.emit("event", { event: "error", message: this.state.phase });
    });
  }
  fail(e) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(e);
    }
    this.pending.clear();
    for (const request of this.inferenceQueue.splice(0)) request.reject(e);
  }
  call(op, args = {}) {
    if (!["query", "embed", "select_index"].includes(op)) return this.send(op, args);
    return new Promise((resolve, reject) => {
      this.inferenceQueue.push({ op, args, resolve, reject });
      void this.nextInference();
    });
  }
  async nextInference() {
    if (this.activeInference || !this.inferenceQueue.length) return;
    this.activeInference = true;
    const foreground = this.inferenceQueue.findIndex(request =>
      request.op !== "embed" || request.args.background !== true);
    const [request] = this.inferenceQueue.splice(Math.max(0, foreground), 1);
    try {
      request.resolve(await this.send(request.op, request.args));
    } catch (error) {
      request.reject(error);
    } finally {
      this.activeInference = false;
      void this.nextInference();
    }
  }
  send(op, args) {
    this.start();
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(
        () => {
          this.pending.delete(id);
          reject(new Error("本地 AI 响应超时，请检查模型状态"));
        },
        ["load","feature_export","select_index"].includes(op) ? 300000 : 60000,
      );
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(
        JSON.stringify({ id, op, args }) + "\n",
        (error) => {
          if (error) {
            clearTimeout(timer);
            this.pending.delete(id);
            reject(error);
          }
        },
      );
    });
  }
  async load(root, cache) {
    this.state = { ready: false, phase: "检查模型包", done: 0, total: 1 };
    const r = await this.call("load", { root, cache });
    this.loadedSpace=require('node:crypto').createHash('sha256').update(JSON.stringify(JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8')))+'\nqif-exif-rgb-clip224-dino224-v1').digest('hex');
    this.state = { ...this.state, ...r, phase: "模型就绪" };
    this.emit("event", { event: "progress", ...this.state });
    return r;
  }
  close() {
    const old = this.child;
    this.child = null;
    if (old) old.kill();
    this.state = { ready: false, phase: "未加载模型", done: 0, total: 0 };
    this.fail(new Error("AI 已关闭"));
  }
}
module.exports = { AI, executablePath, MAX_RUNTIME_EXECUTABLE };
