import { useEffect, useState } from 'react';
import { Download, Upload } from 'lucide-react';

const api = window.quickUI;
const labels: Record<string, string> = {
  preparing: '正在准备', downloading: '正在下载模型', importing: '正在导入模型',
  extracting: '正在解压', verifying: '正在校验',
};
const runtimeLabels: Record<string, string> = {
  preparing: '正在准备组件', downloading: '正在下载推理与媒体组件', importing: '正在读取组件 ZIP',
  verifying: '正在校验组件', extracting: '正在解压组件', installing: '正在安装组件',
};
const size = (bytes: number) => (bytes / 1048576).toFixed(1) + ' MiB';

export function ModelSettings({ onChanged }: { onChanged: () => Promise<void> }) {
  const [state, setState] = useState<any>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const next = await api.models({ action: 'status' });
        if (alive) setState(next);
      } catch (error) {
        if (alive) setError((error as Error).message);
      }
    };
    void refresh();
    const timer = setInterval(refresh, 1000);
    const off = api.onEvent(event => {
      if (event.event !== 'model-task' || !alive) return;
      setState((previous: any) => ({ ...previous, ...event }));
      if (event.phase === 'ready' && !event.busy) void onChanged();
    });
    return () => { alive = false; clearInterval(timer); off(); };
  }, []);

  async function run(action: string) {
    setError('');
    setPending(true);
    try {
      const next = await api.models({ action });
      if (next) setState(next);
      if (action === 'uninstall' && !next?.modelPath) await onChanged();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setPending(false);
    }
  }

  const busy = pending || state?.busy || state?.runtime?.busy || state?.uninstalling;
  const runtime = state?.runtime;
  const phase = runtime?.busy ? runtime.phase : state?.phase;
  const reading = ['downloading', 'importing'].includes(phase);
  const total = runtime?.busy ? (reading ? runtime.bytes : 0) : state?.busy ? state.total : 0;
  const done = Math.min(total || 0, runtime?.busy ? runtime.done ?? 0 : state?.done ?? 0);
  const installed = Boolean(state?.modelPath && state?.runtime?.ready);
  const bytes = (state?.runtime?.ready ? 0 : state?.runtime?.bytes || 0) +
    (state?.modelPath ? 0 : state?.download?.bytes || 0);

  return <section aria-label="AI 搜图与媒体">
    <h3>AI 搜图与媒体</h3>
    <p className="muted">AI 搜图支持 NVIDIA RTX 30／40／50 系列。</p>
    <p role="status">{state?.uninstalling ? '正在卸载模型…' : runtime?.busy ? (runtimeLabels[phase] || '正在安装组件…') :
      state?.busy ? (labels[phase] || '正在安装模型…') :
      busy ? '正在准备安装…' : installed ? '已安装' : state ? '未安装完整' : '正在读取…'}</p>
    {busy && !state?.uninstalling && <div className="ai-progress">
      {total > 0 ? <>
        <progress aria-label="安装进度" value={done} max={total} />
        <small>{size(done)} / {size(total)}（{Math.floor(done / total * 100)}%）</small>
      </> : <progress aria-label="安装进度" />}
      {state?.busy && !runtime?.busy && <button onClick={() => run('cancel')}>取消</button>}
    </div>}
    <div className="button-row">
      {!installed && <button className="primary" disabled={!state || busy}
        onClick={() => run('download-all')}><Download size={15} />
        在线下载{bytes ? `（${size(bytes)}）` : ''}
      </button>}
      <button disabled={!state || busy} onClick={() => run('import-zip')}>
        <Upload size={15} />导入 ZIP
      </button>
      {state?.canUninstall && <button disabled={busy} onClick={() => run('uninstall')}>
        卸载模型
      </button>}
    </div>
    {(error || state?.error) && <p className="notice" role="alert">{error || state.error}</p>}
  </section>;
}
