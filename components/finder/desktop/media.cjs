const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);
const { hash, atomicWrite } = require("./library.cjs");
const tool = (name) => {
  const file = path.join(
    process.resourcesPath || path.join(__dirname, ".."),
    "media-tools",
    name + ".exe",
  );
  return require("node:fs").existsSync(file) ? file : name;
};
async function inspect(file, type, cacheRoot, tools = {}) {
  const result = {};
  try {
    const { stdout } = await run(
      tools.ffprobe || tool("ffprobe"),
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        file,
      ],
      { windowsHide: true, timeout: 45000, maxBuffer: 4 * 1024 * 1024, signal:tools.signal },
    );
    const data = JSON.parse(stdout),
      v = data.streams?.find((s) => s.codec_type === "video"),
      a = data.streams?.find((s) => s.codec_type === "audio");
    result.metadata = {
      width: v?.width,
      height: v?.height,
      frameRate: v?.avg_frame_rate,
      videoCodec: v?.codec_name,
      audioCodec: a?.codec_name,
      duration: Number(data.format?.duration) || 0,
      format: data.format?.format_name,
      sampleRate: a?.sample_rate,
    };
    if (type === "video") {
      await fs.mkdir(cacheRoot, { recursive: true });
      const temp = path.join(
        cacheRoot,
        require("node:crypto").randomUUID() + ".jpg",
      );
      try {
        await run(
          tools.ffmpeg || tool("ffmpeg"),
          [
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            file,
            "-frames:v",
            "1",
            "-vf",
            "scale=640:-2",
            "-pix_fmt",
            "yuvj420p",
            "-y",
            temp,
          ],
          { windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024, signal:tools.signal },
        );
        const bytes = await fs.readFile(temp),
          digest = hash(bytes);
        await atomicWrite(path.join(cacheRoot, digest + ".jpg"), bytes);
        result.previewHash = digest;
      } finally {
        await fs.unlink(temp).catch(() => {});
      }
    }
  } catch (e) {
    result.mediaWarning =
      "媒体元数据或预览未生成：" +
      (e.code === "ENOENT"
        ? "请安装 FFmpeg 媒体组件"
        : String(e.message).slice(0, 250));
  }
  return result;
}
// A host supplies the extension resource root; never resolve tools against its own EXE.
function createInspector(resourcesRoot, {signal} = {}) {
  const root = path.resolve(resourcesRoot);
  const tools = Object.fromEntries(['ffmpeg','ffprobe'].map(name => [name,path.join(root,'media-tools',name+'.exe')]));
  return (file,type,cacheRoot) => inspect(file,type,cacheRoot,{...tools,signal});
}
module.exports = { inspect, createInspector };
