import React, { useState, useEffect, useRef } from "react";
import {
  X,
  MousePointer2,
  MapPin,
  Pencil,
  Square,
  Undo2,
  Check,
  MessageSquare,
  Download,
} from "lucide-react";
import { AssetPreview, MediaAsset } from "./AssetPreview";
import "./review.css";

type Mark = {
  tool: "pen" | "pin" | "rect";
  color: string;
  points: [number, number][];
};
function Marks({ marks }: { marks: Mark[] }) {
  return (
    <>
      {marks.map((m, i) =>
        m.tool === "pin" ? (
          <g key={i}>
            <circle
              cx={m.points[0][0] * 1000}
              cy={m.points[0][1] * 1000}
              r={12}
              fill={m.color}
            />
            <text
              x={m.points[0][0] * 1000}
              y={m.points[0][1] * 1000 + 5}
              textAnchor="middle"
              fontSize={17}
              fill="white"
            >
              {i + 1}
            </text>
          </g>
        ) : m.tool === "rect" ? (
          <rect
            key={i}
            x={Math.min(m.points[0][0], m.points.at(-1)![0]) * 1000}
            y={Math.min(m.points[0][1], m.points.at(-1)![1]) * 1000}
            width={Math.abs(m.points[0][0] - m.points.at(-1)![0]) * 1000}
            height={Math.abs(m.points[0][1] - m.points.at(-1)![1]) * 1000}
            stroke={m.color}
            strokeWidth={3}
            vectorEffect="non-scaling-stroke"
            fill="none"
          />
        ) : (
          <polyline
            key={i}
            points={m.points
              .map((p) => p.map((n) => n * 1000).join(","))
              .join(" ")}
            stroke={m.color}
            strokeWidth={3}
            vectorEffect="non-scaling-stroke"
            fill="none"
          />
        ),
      )}
    </>
  );
}
export function Review({
  asset,
  library,
  close,
  tell,
  gateway,
}: {
  asset: MediaAsset;
  library: string;
  close: () => void;
  tell: (s: string) => void;
  gateway?: any;
}) {
  const api = gateway || window.quickUI;
  const [reviewError, setReviewError] = useState(""),
    [guestName, setGuestName] = useState("访客");
  const [rows, setRows] = useState<any[]>([]),
    [tool, setTool] = useState("pointer"),
    [color, setColor] = useState("#ffb84d"),
    [marks, setMarks] = useState<Mark[]>([]),
    [text, setText] = useState(""),
    [internal, setInternal] = useState(false),
    [replyTo, setReplyTo] = useState(""),
    [time, setTime] = useState(0),
    [busy, setBusy] = useState(false),
    [filter, setFilter] = useState("all"),
    [scale, setScale] = useState(1),
    [dimensions, setDimensions] = useState([
      asset.metadata?.width || 16,
      asset.metadata?.height || 9,
    ]),
    [area, setArea] = useState([800, 600]),
    [attachments, setAttachments] = useState<string[]>([]),
    [exportFormat, setExportFormat] = useState("xlsx");
  const media = useRef<HTMLMediaElement>(null),
    container = useRef<HTMLDivElement>(null),
    drawing = useRef(false);
  const refresh = async () => {
    setRows((await api.catalogList()).records);
  };
  useEffect(() => {
    refresh().catch((e: any) => tell(String(e)));
    const off = api.onEvent((e: any) => {
      if (e.event === "library-changed")
        refresh().catch((e: any) => tell(String(e)));
    });
    return off;
  }, [asset.id]);
  useEffect(() => {
    const resize = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      setArea([r.width, r.height]);
    });
    if (container.current) resize.observe(container.current);
    return () => resize.disconnect();
  }, []);
  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    setReviewError("");
    try {
      return await fn();
    } catch (e) {
      setReviewError(String(e));
      tell(String(e));
    } finally {
      setBusy(false);
    }
  };
  const active = {
      ...asset,
      ...rows.find(row => row.recordId === asset.id)?.payload,
      url: api.assetFile?.(asset.id, "original") || asset.url,
    },
    comments = rows.filter(
      (r) =>
        r.payload.kind === "comment" &&
        r.payload.assetId === asset.id &&
        !r.payload.deleted &&
        (filter === "all" ||
          (filter === "open" ? !r.payload.resolved : r.payload.resolved)),
    );
  const point = (e: React.PointerEvent<SVGSVGElement>): [number, number] => {
    const b = e.currentTarget.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)),
      Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)),
    ];
  };
  const aspect = dimensions[0] / dimensions[1],
    width = Math.max(100, Math.min(area[0] - 32, (area[1] - 32) * aspect)),
    height = width / aspect;
  const saveComment = () =>
    run(async () => {
      await api.catalogSave({
        payload: {
          id: crypto.randomUUID(),
          kind: "comment",
          name: text.trim(),
          assetId: asset.id,
          internal,
          resolved: false,
          parentId: replyTo || undefined,
          time: ["video", "audio"].includes(asset.type || "")
            ? time
            : undefined,
          marks,
          attachments,
          ...(api.guest ? { displayName: guestName } : {}),
        },
        parents: [],
      });
      setText("");
      setMarks([]);
      setReplyTo("");
      setAttachments([]);
      await refresh();
    });
  const updateComment = (row: any, patch: any) =>
    run(async () => {
      await api.catalogSave({
        payload: { ...row.payload, ...patch },
        parents: row.heads,
      });
      await refresh();
    });
  return (
    <div className="review-overlay" role="dialog" aria-label="素材审阅">
      <header>
        <div>
          <b>{asset.name}</b>
          <small>审阅与标注</small>
        </div>
        <div className="spacer" />
        <button aria-label="关闭审阅" onClick={close}>
          <X size={21} />
        </button>
      </header>
      <div className="review-body">
        <section className="review-workspace">
          <div className="review-toolbar">
            {[
              ["pointer", MousePointer2, "浏览"],
              ["pin", MapPin, "锚点"],
              ["pen", Pencil, "画笔"],
              ["rect", Square, "矩形"],
            ].map(([key, Icon, label]: any) => (
              <button
                key={key}
                title={label}
                className={tool === key ? "chosen" : ""}
                onClick={() => setTool(key)}
              >
                <Icon size={17} />
                {label}
              </button>
            ))}
            <input
              type="color"
              aria-label="标注颜色"
              value={color}
              onChange={(e) => setColor(e.target.value)}
            />
            <button
              title="撤销标注"
              onClick={() => setMarks(marks.slice(0, -1))}
            >
              <Undo2 size={16} />
            </button>
            <span className="spacer" />
            <select
              aria-label="缩放"
              value={scale}
              onChange={(e) => setScale(Number(e.target.value))}
            >
              <option value={1}>适合窗口</option>
              <option value={1.5}>150%</option>
              <option value={2}>200%</option>
              <option value={3}>300%</option>
            </select>
          </div>
          <div
            className="review-stage"
            ref={container}
          >
            <div className="review-canvas-scroll">
              <div
                className="review-frame"
                style={
                  ["image", "video"].includes(asset.type || "")
                    ? {
                        width: width * scale,
                        height: height * scale,
                      }
                    : { width: "100%", height: "100%" }
                }
              >
                <AssetPreview
                  asset={active}
                  onTime={setTime}
                  mediaRef={media}
                  onDimensions={(w, h) => {
                    if (w && h) setDimensions([w, h]);
                  }}
                />
                {api.watermark && (
                  <span className="review-project-watermark">
                    {api.watermark}
                  </span>
                )}
                {["image", "video"].includes(asset.type || "") && (
                  <svg
                    className={
                      "review-marks " + (tool === "pointer" ? "passive" : "")
                    }
                    viewBox="0 0 1000 1000"
                    preserveAspectRatio="none"
                    onPointerDown={(e) => {
                      if (marks.length >= 30) return;
                      tell("");
                      drawing.current = true;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      media.current?.pause();
                      setMarks([
                        ...marks,
                        {
                          tool: tool as Mark["tool"],
                          color,
                          points: [point(e)],
                        },
                      ]);
                    }}
                    onPointerMove={(e) => {
                      if (!drawing.current || tool === "pin") return;
                      const p = point(e);
                      setMarks((ms) =>
                        ms.map((m, i) =>
                          i === ms.length - 1
                            ? {
                                ...m,
                                points:
                                  tool === "rect"
                                    ? [m.points[0], p]
                                    : [...m.points.slice(-2998), p],
                              }
                            : m,
                        ),
                      );
                    }}
                    onPointerUp={() => (drawing.current = false)}
                  >
                    <Marks marks={marks} />
                  </svg>
                )}
              </div>
            </div>
          </div>
          {["video", "audio"].includes(asset.type || "") && (
            <div className="review-controls">
              <button
                onClick={() => {
                  if (media.current) {
                    media.current.pause();
                    const fps =
                      active.metadata?.frameRate
                        ?.split("/")
                        .reduce((a: number, b: number) => a / Number(b)) || 30;
                    media.current.currentTime = Math.max(
                      0,
                      media.current.currentTime - 1 / fps,
                    );
                  }
                }}
              >
                上一帧
              </button>
              <button
                onClick={() => {
                  if (media.current) {
                    media.current.pause();
                    const fps =
                      active.metadata?.frameRate
                        ?.split("/")
                        .reduce((a: number, b: number) => a / Number(b)) || 30;
                    media.current.currentTime += 1 / fps;
                  }
                }}
              >
                下一帧
              </button>
              <span>{time.toFixed(3)} 秒</span>
              <label>
                速度
                <select
                  defaultValue="1"
                  onChange={(e) => {
                    if (media.current)
                      media.current.playbackRate = Number(e.target.value);
                  }}
                >
                  {[0.25, 0.5, 1, 1.5, 2].map((n) => (
                    <option key={n} value={n}>
                      {n}×
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </section>
        <aside className="review-comments">
          {reviewError && (
            <p className="preview-error" style={{ position: "static" }}>
              {reviewError}
            </p>
          )}
          <div className="review-comment-heading">
            <h3>评论与标注</h3>
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">全部评论</option>
              <option value="open">待解决</option>
              <option value="resolved">已解决</option>
            </select>
          </div>
          {api.team && (
            <div className="review-export">
              <select
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value)}
              >
                {["xlsx", "pdf", "csv", "edl", "xml"].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              <button
                onClick={() =>
                  window.open(
                    api.commentsExportURL(asset.id, exportFormat),
                    "_blank",
                    "noopener",
                  )
                }
              >
                <Download size={14} />
                导出
              </button>
            </div>
          )}
          <div className="review-comment-list">
            {comments.map((r) => (
              <article
                className={
                  "review-comment " + (r.payload.resolved ? "resolved" : "")
                }
                key={r.recordId}
              >
                <header>
                  <b>{r.editor}</b>
                  <small>
                    {r.payload.internal ? "仅内部可见" : "可用于分享"}
                  </small>
                </header>
                {r.payload.parentId && (
                  <small>
                    回复：
                    {rows
                      .find((x) => x.recordId === r.payload.parentId)
                      ?.payload.name.slice(0, 40)}
                  </small>
                )}
                <button
                  className="review-comment-text"
                  onClick={() => {
                    setMarks(r.payload.marks || []);
                    setTool("pointer");
                    if (media.current && r.payload.time !== undefined)
                      media.current.currentTime = r.payload.time;
                  }}
                >
                  {r.payload.time !== undefined && (
                    <span>{Number(r.payload.time).toFixed(2)}s · </span>
                  )}
                  {r.payload.name}
                </button>
                {r.payload.attachments?.map((id: string) => {
                  const a = rows.find((x) => x.recordId === id)?.payload;
                  return a ? (
                    <a
                      key={id}
                      href={
                        a.url ||
                        api.assetFile?.(id) ||
                        `library://media/${a.file}?library=${library}`
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      附件：{a.name}
                    </a>
                  ) : null;
                })}
                <footer>
                  <button
                    onClick={() => {
                      setReplyTo(r.recordId);
                      setText("");
                    }}
                  >
                    回复
                  </button>
                  <button
                    disabled={api.guest && !r.payload.canEdit}
                    onClick={() =>
                      updateComment(r, { resolved: !r.payload.resolved })
                    }
                  >
                    {r.payload.resolved ? "重新打开" : "标记解决"}
                  </button>
                  <button
                    disabled={api.guest && !r.payload.canEdit}
                    onClick={() => updateComment(r, { deleted: true })}
                  >
                    删除
                  </button>
                </footer>
              </article>
            ))}
          </div>
          <div className="review-composer">
            {api.guest && (
              <label>
                你的称呼
                <input
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                />
              </label>
            )}
            {replyTo && (
              <button onClick={() => setReplyTo("")}>取消回复</button>
            )}
            <textarea
              placeholder="添加评论，或在画面上标记位置…"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="review-composer-options">
              {!api.guest && (
                <label>
                  <input
                    type="checkbox"
                    checked={internal}
                    onChange={(e) => setInternal(e.target.checked)}
                  />
                  仅团队内部可见
                </label>
              )}
              <span>{marks.length} 个标注</span>
            </div>
            {api.catalogImport && api.comments !== false && (
              <button
                onClick={() =>
                  run(async () => {
                    const assets = await api.catalogImport({ folderId: "" });
                    setAttachments(assets.map((a: any) => a.id));
                  })
                }
              >
                添加评论附件{" "}
                {attachments.length ? `(${attachments.length})` : ""}
              </button>
            )}
            <button
              className="primary"
              disabled={busy || !text.trim() || api.comments === false}
              onClick={saveComment}
            >
              <MessageSquare size={15} />
              发布评论
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
