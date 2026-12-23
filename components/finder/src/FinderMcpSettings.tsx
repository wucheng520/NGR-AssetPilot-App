import { useEffect, useState } from 'react';

type McpStatus = { enabled: boolean; address: string };

export function FinderMcpSettings() {
  const [status, setStatus] = useState<McpStatus>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const run = async (action: string) => {
    setBusy(true);
    setMessage('');
    try {
      setStatus(await window.quickUI.localMcp({ action }));
      if (action === 'copyToken') setMessage('已复制访问令牌');
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { void run('status'); }, []);
  return (
    <section className="modal-body settings">
      <p>允许本机 MCP 客户端查询资料，以及发起新建和修改请求。每次写入都需在桌面确认。</p>
      {status && (
        <>
          <p role="status">{status.enabled ? '已开启' : '已关闭'}</p>
          <button disabled={busy} onClick={() => void run(status.enabled ? 'disable' : 'enable')}>
            {status.enabled ? '关闭 MCP' : '开启 MCP'}
          </button>
          {status.enabled && (
            <>
              <label>Streamable HTTP 地址<input value={status.address} readOnly onFocus={event => event.currentTarget.select()} /></label>
              <button disabled={busy} onClick={() => void run('copyToken')}>复制访问令牌</button>
              <p>在客户端设置 Bearer 令牌。重新开启后需更新令牌。</p>
            </>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
