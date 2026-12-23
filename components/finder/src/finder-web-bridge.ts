const methods = [
  'boot', 'list', 'projectStatus', 'refreshProject', 'taskSnapshot', 'taskAction',
  'catalogList', 'catalogSave', 'catalogPreview', 'catalogImageTrash',
  'catalogImageDelete', 'catalogImageRestore', 'save', 'history', 'restore', 'addImage', 'importBytes', 'settings',
  'models', 'loadModels', 'index', 'pauseIndex', 'rebuildIndex', 'search', 'syncStatus', 'syncCheckUpdates',
  'chooseLibrary', 'createLibrary',
];
const desktopOnly = [
  'createDemo', 'openDataFolder', 'catalogReveal', 'catalogReplace',
  'catalogExport', 'catalogCommentsExport', 'catalogImageTrashOpen', 'chooseModels', 'syncMigrate',
];

async function invoke(method: string, args?: unknown) {
  const response = await fetch('/api/finder', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, args }),
  });
  const value = await response.json().catch(() => null);
  if (!response.ok || !value || value.error) throw Error(value?.error || '无法连接快速找界面');
  return value.result;
}
function mediaUrl(url: string) {
  return url?.startsWith('library://') ? `/api/finder/media?url=${encodeURIComponent(url)}` : url;
}
function chooseFiles(accept = '') {
  return new Promise<File[]>(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = accept;
    input.hidden = true;
    const finish = (files: File[]) => { input.remove(); resolve(files); };
    input.addEventListener('change', () => finish(Array.from(input.files || [])), { once: true });
    input.addEventListener('cancel', () => finish([]), { once: true });
    document.body.append(input);
    input.click();
  });
}
function fileBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(Error('无法读取文件'));
    reader.readAsDataURL(file);
  });
}

if (!window.quickUI && /^\/finder\/?$/.test(location.pathname)) {
  const listeners = new Set<(event: any) => void>();
  let timer: number | undefined;
  let polling = false;
  let after: number | undefined;
  let stream: string | undefined;
  async function poll() {
    polling = true;
    try {
      const result = await invoke('events', { after, stream });
      after = result.cursor;
      stream = result.stream;
      for (const event of result.events) for (const listener of listeners) listener(event);
    } catch {
      // The installed Finder runtime can restart independently of this page.
    } finally {
      polling = false;
      if (listeners.size) timer = window.setTimeout(poll, 1200);
    }
  }
  const methodsByName = Object.fromEntries(methods.map(method => [method, (args?: unknown) => invoke(method, args)]));
  const desktopActions = Object.fromEntries(desktopOnly.map(method => [method, async () => {
    throw Error('请在桌面窗口执行此操作');
  }]));
  window.quickUI = {
    ...methodsByName,
    ...desktopActions,
    hostedBrowser: true,
    assetURL: (group: string, file: string, library: string) => mediaUrl(
      `library://${group}/${encodeURIComponent(file)}?library=${encodeURIComponent(library)}`,
    ),
    taskSnapshot: async (args: unknown) => {
      const result = await invoke('taskSnapshot', args);
      return { ...result, items: result.items.map((item: any) => ({ ...item, thumbnail: mediaUrl(item.thumbnail) })) };
    },
    catalogImageTrash: async () => {
      const result = await invoke('catalogImageTrash');
      return { ...result, items: result.items.map((item: any) => ({ ...item, thumbnailURL: mediaUrl(item.thumbnailURL) })) };
    },
    copy: async ({ text }: { text: string }) => navigator.clipboard.writeText(text),
    openFigma: async ({ url }: { url: string }) => {
      let link: URL;
      try { link = new URL(url); } catch { throw Error('请填写有效的 Figma 链接'); }
      if (link.protocol !== 'https:' || !['figma.com', 'www.figma.com'].includes(link.hostname) || link.username || link.password || link.port)
        throw Error('请填写 https://www.figma.com/ 开头的 Figma 链接');
      window.open(link.href, '_blank', 'noopener,noreferrer');
    },
    catalogImport: async ({ folderId, directory }: { folderId: string; directory?: boolean }) => {
      if (directory) throw Error('请在桌面窗口导入文件夹');
      const files = await chooseFiles();
      const results = [];
      for (const [done, file] of files.entries()) {
        results.push(await invoke('importBytes', { name: file.name, base64: await fileBase64(file), folderId, done, total: files.length }));
      }
      return results;
    },
    pickImages: async () => {
      const files = await chooseFiles('image/png,image/jpeg,image/webp');
      const results = [];
      for (const file of files) results.push(await invoke('addImage', { name: file.name, base64: await fileBase64(file) }));
      return results;
    },
    onEvent: callback => {
      listeners.add(callback);
      if (!polling && timer === undefined) void poll();
      return () => {
        listeners.delete(callback);
        if (!listeners.size && timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
      };
    },
  };
}
