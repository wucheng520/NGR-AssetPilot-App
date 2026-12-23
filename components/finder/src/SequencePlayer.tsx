import React, { useState, useEffect } from "react";
import { Play, Pause, X, ChevronLeft, ChevronRight } from "lucide-react";
import { AssetPreview, MediaAsset } from "./AssetPreview";
export function SequencePlayer({
  assets,
  close,
}: {
  assets: MediaAsset[];
  close: () => void;
}) {
  const frames = [...assets].sort((a, b) =>
      a.name.localeCompare(b.name, "zh-CN", { numeric: true }),
    ),
    [frame, setFrame] = useState(0),
    [fps, setFPS] = useState(12),
    [playing, setPlaying] = useState(false),
    [loop, setLoop] = useState(true);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(
      () =>
        setFrame((n) => {
          if (n + 1 < frames.length) return n + 1;
          if (loop) return 0;
          setPlaying(false);
          return n;
        }),
      1000 / fps,
    );
    return () => clearInterval(timer);
  }, [playing, fps, loop, frames.length]);
  return (
    <div className="review-overlay" role="dialog" aria-label="图片序列">
      <header>
        <b>图片序列 · {frames.length} 帧</b>
        <div className="spacer" />
        <button aria-label="关闭序列" onClick={close}>
          <X />
        </button>
      </header>
      <div style={{ flex: 1, minHeight: 0, padding: 20 }}>
        <AssetPreview asset={frames[frame]} />
      </div>
      <div className="review-controls">
        <button
          onClick={() => {
            setPlaying(false);
            setFrame(Math.max(0, frame - 1));
          }}
        >
          <ChevronLeft size={16} />
        </button>
        <button onClick={() => setPlaying(!playing)}>
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button
          onClick={() => {
            setPlaying(false);
            setFrame(Math.min(frames.length - 1, frame + 1));
          }}
        >
          <ChevronRight size={16} />
        </button>
        <input
          aria-label="序列进度"
          type="range"
          min={0}
          max={frames.length - 1}
          value={frame}
          onChange={(e) => setFrame(Number(e.target.value))}
        />
        <span>
          {frame + 1} / {frames.length} · {(frame / fps).toFixed(2)}s
        </span>
        <select
          aria-label="序列帧率"
          value={fps}
          onChange={(e) => setFPS(Number(e.target.value))}
        >
          {[1, 6, 12, 24, 25, 30, 60].map((n) => (
            <option key={n} value={n}>
              {n} fps
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={loop}
            onChange={(e) => setLoop(e.target.checked)}
          />
          循环
        </label>
      </div>
    </div>
  );
}
