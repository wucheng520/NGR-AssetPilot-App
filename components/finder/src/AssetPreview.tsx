import React, { useEffect, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import "./review.css";
export type MediaAsset = {
  id: string;
  name: string;
  type?: string;
  url?: string;
  proxy?: string;
  previewHash?: string;
  previewExt?: string;
  document?: string;
  waveform?: number[];
  metadata?: any;
  [key: string]: any;
};
const api = new Proxy({} as any, {
  get: (_, key) => window.quickUI?.[key as string],
});
const fileURL = (a: MediaAsset, field: string) =>
  api.assetURL?.("preview", field) || a.url;
export const playableURL = (a: MediaAsset) =>
  a.proxy ? fileURL(a, a.proxy) : a.url;
function PDFView({ url }: { url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    [page, setPage] = useState(1),
    [pages, setPages] = useState(0),
    [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false,
      document: any,
      task: import("pdfjs-dist").PDFDocumentLoadingTask | undefined,
      render: any;
    void (async () => {
      try {
        const pdf = await import("pdfjs-dist");
        pdf.GlobalWorkerOptions.workerSrc = (
          await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
        ).default;
        if (cancelled) return;
        task = pdf.getDocument({ url, useSystemFonts: true });
        document = await task.promise;
        if (cancelled) {
          await task.destroy();
          return;
        }
        setPages(document.numPages);
        const p = await document.getPage(page),
          viewport = p.getViewport({
            scale: Math.min(1.5, 1000 / p.getViewport({ scale: 1 }).width),
          }),
          c = canvas.current;
        if (!c) return;
        c.width = viewport.width;
        c.height = viewport.height;
        render = p.render({ canvas: c, viewport });
        await render.promise;
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
    })();
    return () => {
      cancelled = true;
      render?.cancel();
      void task?.destroy().catch(() => {});
    };
  }, [url, page]);
  return (
    <div className="preview-pdf">
      <div className="review-controls">
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>
          上一页
        </button>
        <span>
          {page} / {pages}
        </span>
        <button disabled={page >= pages} onClick={() => setPage(page + 1)}>
          下一页
        </button>
      </div>
      {error ? <p>{error}</p> : <canvas ref={canvas} />}
    </div>
  );
}
function ModelView({ url, ext }: { url: string; ext: string }) {
  const node = useRef<HTMLDivElement>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let disposed = false,
      cleanup = () => {};
    void (async () => {
      try {
        const THREE = await import("three"),
          { OrbitControls } =
            await import("three/addons/controls/OrbitControls.js");
        if (disposed) return;
        const host = node.current!;
        const scene = new THREE.Scene();
        scene.background = new THREE.Color("#191d22");
        const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 10000),
          renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        host.appendChild(renderer.domElement);
        const controls = new OrbitControls(camera, renderer.domElement);
        cleanup = () => {
          controls.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        };
        controls.enableDamping = true;
        scene.add(new THREE.HemisphereLight(0xffffff, 0x4c5770, 3));
        const light = new THREE.DirectionalLight(0xffffff, 3);
        light.position.set(3, 5, 4);
        scene.add(light);
        const manager = new THREE.LoadingManager();
        manager.setURLModifier((value) => {
          if (
            value === url ||
            value.startsWith("data:") ||
            value.startsWith("blob:")
          )
            return value;
          throw Error("模型引用了外部纹理/文件，请打包为 GLB 或嵌入资源后上传");
        });
        const data = await fetch(url).then((r) => {
          if (!r.ok) throw Error("模型读取失败");
          return r.arrayBuffer();
        });
        let object: any;
        if (["glb", "gltf"].includes(ext)) {
          const { GLTFLoader } =
            await import("three/addons/loaders/GLTFLoader.js");
          object = (await new GLTFLoader(manager).parseAsync(data, "")).scene;
        } else if (ext === "obj") {
          const { OBJLoader } =
            await import("three/addons/loaders/OBJLoader.js");
          object = new OBJLoader(manager).parse(new TextDecoder().decode(data));
        } else if (ext === "stl") {
          const { STLLoader } =
            await import("three/addons/loaders/STLLoader.js");
          object = new THREE.Mesh(
            new STLLoader(manager).parse(data),
            new THREE.MeshStandardMaterial({ color: "#bac5d3" }),
          );
        } else if (ext === "fbx") {
          const { FBXLoader } =
            await import("three/addons/loaders/FBXLoader.js");
          object = new FBXLoader(manager).parse(data, "");
        } else if (ext === "3ds") {
          const { TDSLoader } =
            await import("three/addons/loaders/TDSLoader.js");
          object = new TDSLoader(manager).parse(data, "");
        } else {
          const { ThreeMFLoader } =
            await import("three/addons/loaders/3MFLoader.js");
          object = new ThreeMFLoader(manager).parse(data);
        }
        scene.add(object);
        const box = new THREE.Box3().setFromObject(object),
          center = box.getCenter(new THREE.Vector3()),
          size = box.getSize(new THREE.Vector3()).length() || 1;
        object.position.sub(center);
        camera.position.set(size * 0.7, size * 0.5, size * 0.9);
        camera.near = size / 1000;
        camera.far = size * 100;
        camera.updateProjectionMatrix();
        controls.target.set(0, 0, 0);
        const resize = new ResizeObserver(() => {
          const w = host.clientWidth,
            h = host.clientHeight;
          renderer.setSize(w, h);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        });
        resize.observe(host);
        renderer.setAnimationLoop(() => {
          controls.update();
          renderer.render(scene, camera);
        });
        cleanup = () => {
          resize.disconnect();
          controls.dispose();
          renderer.setAnimationLoop(null);
          renderer.dispose();
          object.traverse((o: any) => {
            o.geometry?.dispose();
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) {
              if (!m) continue;
              Object.values(m).forEach((v: any) => {
                if (v?.isTexture) v.dispose();
              });
              m.dispose();
            }
          });
          renderer.domElement.remove();
        };
        if (disposed) cleanup();
      } catch (e) {
        cleanup();
        if (!disposed) setError(String(e));
      }
    })();
    return () => {
      disposed = true;
      cleanup();
    };
  }, [url, ext]);
  return (
    <div className="preview-model" ref={node}>
      {error && <p className="preview-error">{error}</p>}
      <small>拖动旋转 · 滚轮缩放 · 右键平移</small>
    </div>
  );
}
function FontView({ url }: { url: string }) {
  const [font, setFont] = useState("sans-serif"),
    [text, setText] = useState("快速找界面\nThe quick brown fox 0123456789"),
    [size, setSize] = useState(42),
    [error, setError] = useState("");
  useEffect(() => {
    const face = new FontFace(
      "preview-" + Math.random().toString(36).slice(2),
      `url("${url}")`,
    );
    let gone = false;
    face
      .load()
      .then((f) => {
        if (!gone) {
          document.fonts.add(f);
          setFont(f.family);
        }
      })
      .catch((e) => setError(String(e)));
    return () => {
      gone = true;
      document.fonts.delete(face);
    };
  }, [url]);
  return (
    <div className="preview-font">
      <label>
        字号
        <input
          type="range"
          min={14}
          max={100}
          value={size}
          onChange={(e) => setSize(Number(e.target.value))}
        />
      </label>
      <textarea
        style={{ fontFamily: font, fontSize: size }}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && <p>{error}</p>}
    </div>
  );
}
function TextView({ url }: { url: string }) {
  const [text, setText] = useState("读取文本…");
  useEffect(() => {
    let gone = false;
    fetch(url)
      .then(async (r) => {
        if (!r.ok) throw Error("无法读取文件");
        const reader = r.body!.getReader();
        let bytes = 0,
          chunks: Uint8Array[] = [];
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          chunks.push(value);
          if (bytes > 2 * 1024 * 1024) {
            await reader.cancel();
            break;
          }
        }
        const buffer = new Uint8Array(bytes);
        let pos = 0;
        for (const c of chunks) {
          buffer.set(c, pos);
          pos += c.length;
        }
        return (
          new TextDecoder().decode(buffer) +
          (bytes > 2 * 1024 * 1024 ? "\n…预览截断，下载查看完整文件" : "")
        );
      })
      .then((t) => {
        if (!gone) setText(t);
      })
      .catch((e) => {
        if (!gone) setText(String(e));
      });
    return () => {
      gone = true;
    };
  }, [url]);
  return <pre className="preview-text">{text}</pre>;
}
export function AssetPreview({
  asset,
  onTime,
  mediaRef,
  onDimensions,
}: {
  asset: MediaAsset;
  onTime?: (n: number) => void;
  mediaRef?: React.RefObject<HTMLMediaElement | null>;
  onDimensions?: (w: number, h: number) => void;
}) {
  const localRef = useRef<HTMLMediaElement>(null),
    ref = mediaRef || localRef,
    wave = useRef<HTMLDivElement>(null),
    [error, setError] = useState("");
  const ext =
      asset.previewFormat || asset.name?.split(".").pop()?.toLowerCase() || "",
    url = playableURL(asset) || "";
  useEffect(() => {
    setError("");
    if (!asset.waveform?.length || !ref.current || !wave.current) return;
    const player = WaveSurfer.create({
      container: wave.current,
      media: ref.current,
      peaks: [asset.waveform],
      duration: asset.metadata?.duration || 1,
      height: 60,
      waveColor: "#536a87",
      progressColor: "#6ba4f0",
      cursorColor: "#c7ddff",
      barWidth: 2,
      barGap: 1,
    });
    return () => player.destroy();
  }, [asset.id, url, asset.waveform]);
  if (asset.lut && asset.previewHash)
    return (
      <img
        className="preview-image"
        src={fileURL(asset, asset.previewHash + ".png")}
        alt="LUT 色彩预览"
      />
    );
  if (asset.document)
    return <PDFView url={fileURL(asset, asset.document) || ""} />;
  if (ext === "pdf") return <PDFView url={url} />;
  if (["glb", "gltf", "obj", "stl", "fbx", "3ds", "3mf"].includes(ext))
    return <ModelView url={url} ext={ext} />;
  if (["ttf", "otf", "ttc", "woff", "woff2"].includes(ext))
    return <FontView url={url} />;
  if (asset.type === "image")
    return (
      <img
        className="preview-image"
        src={
          asset.previewHash && !["gif", "apng", "webp"].includes(ext)
            ? fileURL(
                asset,
                asset.previewHash + "." + (asset.previewExt || "jpg"),
              )
            : url
        }
        alt={asset.name}
        draggable={false}
        onLoad={(e) =>
          onDimensions?.(
            e.currentTarget.naturalWidth,
            e.currentTarget.naturalHeight,
          )
        }
        onError={() => setError("预览尚未生成，可在处理任务中重试")}
      />
    );
  if (asset.type === "video")
    return (
      <div className="preview-av">
        <video
          ref={ref as React.RefObject<HTMLVideoElement>}
          controls
          src={url}
          onTimeUpdate={(e) => onTime?.(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            onDimensions?.(
              e.currentTarget.videoWidth,
              e.currentTarget.videoHeight,
            );
            if (asset.initialTime !== undefined)
              e.currentTarget.currentTime = asset.initialTime;
          }}
          onError={() => setError("视频暂不能播放，请生成代理预览或下载原文件")}
        />
        <div ref={wave} />
        {error && <p className="preview-error">{error}</p>}
      </div>
    );
  if (asset.type === "audio")
    return (
      <div className="preview-av audio">
        <div className="audio-symbol">♫</div>
        <div ref={wave} />
        <audio
          ref={ref as React.RefObject<HTMLAudioElement>}
          controls
          src={url}
          onTimeUpdate={(e) => onTime?.(e.currentTarget.currentTime)}
          onError={() => setError("音频暂不能播放，请生成代理预览")}
        />
        {error && <p className="preview-error">{error}</p>}
      </div>
    );
  if (
    /^(txt|md|json|xml|yaml|yml|csv|ini|log|js|ts|tsx|jsx|py|cs|cpp|c|h|shader|hlsl|html|css|sql|cube|3dl|lut|look)$/.test(
      ext,
    )
  )
    return <TextView url={url} />;
  return (
    <div className="preview-attachment">
      <strong>{ext.toUpperCase()}</strong>
      <p>{asset.name}</p>
      <p>原文件附件 · 此格式未生成浏览器预览</p>
      <a href={url} target="_blank" rel="noreferrer">
        下载原文件
      </a>
    </div>
  );
}
