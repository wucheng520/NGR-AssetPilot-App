(() => {
  if (window.ngrDesktop || location.protocol !== "http:" || location.hostname !== "127.0.0.1") return;

  const storageKey = "ngr-browser-naming-jobs";
  const running = new Set(["queued", "running"]);
  const routeViews = { "#naming": "work", "#slice": "detect", "#finder": "browserFinder", "": "home" };
  const connection = document.getElementById("browserConnection");
  const finderView = document.getElementById("browserFinderView");
  const finderFrame = document.getElementById("browserFinderFrame");
  let connected = false;
  let choosing = false;
  let activeJobId;
  let activeRun = false;
  let jobs = {};

  try { jobs = JSON.parse(sessionStorage.getItem(storageKey) || "{}"); } catch {}

  function setConnection(value) {
    connected = value;
    connection.hidden = value;
    connection.textContent = "与桌面软件的连接已断开，请从 AI资源领航重新打开本机网页。";
  }

  async function request(path, body, binary = false) {
    let response;
    try {
      response = await fetch(path, body === undefined ? undefined : {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      setConnection(false);
      throw Error(connection.textContent);
    }
    if (response.status === 401 || response.status === 404 && path === "/api/session") setConnection(false);
    if (response.ok && binary) return response.blob();
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw Error(result?.error || "无法连接桌面软件");
    return result.result ?? result;
  }

  const invoke = (method, args) => request("/api/assets", { method, args });
  const showDesktop = finder => request("/api/show-desktop", { finder });

  function report(error) {
    showToast(error?.message || "操作未完成，请重试");
  }

  function checkConnected() {
    if (!connected) throw Error(connection.textContent);
  }

  function setJobs(sessionId, records) {
    jobs[sessionId] = records;
    sessionStorage.setItem(storageKey, JSON.stringify(jobs));
  }

  async function choose(kind, detection) {
    if (choosing || activeRun) return;
    choosing = true;
    try {
      checkConnected();
      showToast("请在桌面软件中选择文件");
      const grant = await invoke("grant_sources", { kind });
      if (grant.canceled) {
        showToast("已取消选择");
        return;
      }
      const { sourceId, name: sourceName } = grant.sources[0];
      const files = [];
      let offset = 0;
      let total = 0;
      do {
        const page = await invoke("list_sources", { sourceId, offset, limit: 50 });
        total = page.total;
        offset += page.files.length;
        if (!page.files.length) break;
        const entries = detection ? page.files : page.files.filter(({ relativePath }) => isSupportedImage({ name: relativePath }));
        for (const batch of Array.from({ length: Math.ceil(entries.length / 4) }, (_, i) => entries.slice(i * 4, i * 4 + 4))) {
          const results = await Promise.allSettled(batch.map(async ({ relativePath, image, size }) => {
            const query = new URLSearchParams({ sourceId, relativePath });
            const blob = image ? await request("/api/assets/file?" + query, undefined, true) : null;
            const file = new File(blob ? [blob] : [], relativePath.split("/").at(-1), { lastModified: 0 });
            if (!blob) Object.defineProperty(file, "size", { value: size });
            const displayPath = kind === "directory" ? sourceName + "/" + relativePath : relativePath;
            Object.defineProperty(file, "webkitRelativePath", { value: displayPath });
            file.browserSource = { sourceId, relativePath };
            return file;
          }));
          for (const result of results) {
            if (result.status === "fulfilled") files.push(result.value);
            else report(result.reason);
          }
        }
      } while (offset < total && connected);
      if (!files.length) {
        showToast("所选位置没有可读取的文件");
        return;
      }
      if (detection) await addDetectionFiles(files);
      else {
        await addFiles(files);
        for (const asset of assets) {
          if (asset.file?.browserSource) asset.browserSource = asset.file.browserSource;
        }
        saveCurrentNamingSession();
      }
    } catch (error) {
      report(error);
    } finally {
      choosing = false;
    }
  }

  function selectedGroups() {
    const groups = new Map();
    for (const asset of assets) {
      const source = asset.browserSource;
      if (!source) throw Error("请使用「上传切图」从桌面重新选择图片");
      if (!groups.has(source.sourceId)) groups.set(source.sourceId, new Map());
      groups.get(source.sourceId).set(source.relativePath, asset);
    }
    return groups;
  }

  async function follow(record, group, sessionId) {
    activeJobId = record.jobId;

    try {
      for (;;) {
        const job = await invoke("get_asset_job", { jobId: record.jobId });
        if (running.has(job.status)) {
          setRunButtonLoading(true, job.mode === "ai" && !job.processed
            ? "等待确认或处理 0/" + job.total
            : "命名中 " + job.processed + "/" + job.total);
          await new Promise(resolve => setTimeout(resolve, 500));
          continue;
        }
        if (job.status === "failed") throw Error(job.error || "命名失败");
        if (job.status === "cancelled") {
          showToast("命名已取消");
          return;
        }
        if (record.applied || sessionId !== activeNamingSessionId) return;
        for (const result of job.results) {
          const asset = group.get(result.relativePath);
          if (!asset) continue;
          asset.recommendations = result.baseNames || [];
          asset.finalBaseName ||= asset.recommendations[0] || "";
          asset.namingStatus = result.status === "done" ? "done" : "failed";
          asset.statusMessage = result.message || "";
        }
        saveCurrentNamingSession();
        await saveNamingWorkspaceNow();
        record.applied = true;
        setJobs(sessionId, jobs[sessionId]);
        renderAssetList();
        showToast("命名完成");
        return;
      }
    } finally {
      activeJobId = null;
    }
  }

  async function runNaming(mode) {
    if (activeRun || choosing) return;
    checkConnected();
    if (!assets.length) return showToast("请先上传切图文件");
    if (!["local", "ai"].includes(mode)) throw Error("请使用桌面端运行翻译命名");
    if (mode === "local" && assets.some(asset => !asset.browserSource)) return runLocalNaming();
    const sessionId = activeNamingSessionId;
    const groups = selectedGroups();
    const records = [];
    activeRun = true;
    stopRequested = false;
    setRunButtonLoading(true, "正在提交命名…");
    try {
      await saveNamingWorkspaceNow();
      setJobs(sessionId, records);
      for (const [sourceId, group] of groups) {
        const paths = [...group.keys()];
        for (let start = 0; start < paths.length; start += 200) {
          if (stopRequested || sessionId !== activeNamingSessionId) return;
          const relativePaths = paths.slice(start, start + 200);
          const { jobId } = await invoke("start_naming", { mode, sourceId, relativePaths });
          const record = { sourceId, jobId, relativePaths };
          records.push(record);
          setJobs(sessionId, records);
          if (stopRequested) await invoke("cancel_asset_job", { jobId });
          await follow(record, group, sessionId);
        }
      }
    } finally {
      activeRun = false;
      setRunButtonLoading(false);
    }
  }

  async function restoreJobs() {
    const sessionId = activeNamingSessionId;
    const records = jobs[sessionId];
    if (!assets.length || !records?.length || activeRun) return;
    activeRun = true;
    try {
      const groups = selectedGroups();
      for (const record of records) {
        if (groups.has(record.sourceId)) await follow(record, groups.get(record.sourceId), sessionId);
      }
    } catch (error) {
      report(error);
    } finally {
      activeRun = false;
      setRunButtonLoading(false);
    }
  }

  async function stopNaming() {
    if (activeJobId) await invoke("cancel_asset_job", { jobId: activeJobId }).catch(report);
  }

  async function exportCopies() {
    checkConnected();
    if (assets.some(asset => !asset.browserSource)) return exportAssetsAsZip();
    const groups = selectedGroups();
    const batches = [];
    for (const record of jobs[activeNamingSessionId] || []) {
      const group = groups.get(record.sourceId);
      if (!group) continue;
      const edits = [];
      for (const relativePath of record.relativePaths || group.keys()) {
        const asset = group.get(relativePath);
        if (!asset) continue;
        edits.push({ relativePath, name: buildExportName(asset), projectFolder: buildExportProjectFolderName(asset) });
        group.delete(relativePath);
      }
      if (edits.length) batches.push({ jobId: record.jobId, edits, relativePaths: edits.map(edit => edit.relativePath) });
    }
    if ([...groups.values()].some(group => group.size)) throw Error("请先运行命名，再导出副本");
    let copied = 0;
    let failed = 0;
    for (const batch of batches) {
      const result = await invoke("export_named_copies", batch);
      if (result.canceled) break;
      copied += result.files.filter(file => file.status === "copied").length;
      failed += result.files.filter(file => file.status !== "copied").length;
    }
    showToast(copied || failed ? "已导出 " + copied + " 张" + (failed ? "，" + failed + " 张未导出" : "") : "已取消导出");
  }

  function navigate() {
    const view = routeViews[location.hash] ?? "home";
    showView(view);
    if (view === "browserFinder") {
      if (connected && !finderFrame.getAttribute("src")) finderFrame.src = "/finder/";
    }
  }

  async function start() {
    const url = new URL(location.href);
    const ticket = new URLSearchParams(url.hash.slice(1)).get("ticket");
    if (ticket) history.replaceState(null, "", url.pathname + url.search);
    setConnection(false);
    finderView.hidden = false;
    els.views.browserFinder = finderView;
    for (const [input, kind, detection] of [
      [els.folderInput, "directory", false], [els.singleInput, "files", false],
      [els.detectionFolderInput, "directory", true], [els.detectionSingleInput, "files", true],
    ]) {
      input.addEventListener("click", event => {
        event.preventDefault();
        closeCompactActionMenu(els.uploadSourceMenu);
        void choose(kind, detection);
      });
    }
    for (const [button, hash] of [
      [els.workEntry, "#naming"], [els.detectEntry, "#slice"],
      [document.getElementById("finderExtensionEntry"), "#finder"], [els.backButton, ""],
    ]) {
      button.addEventListener("click", event => {
        if (button === els.backButton && !["work", "detect", "browserFinder"].includes(currentViewName)) return;
        event.stopImmediatePropagation();
        location.hash = hash;
      }, true);
    }
    document.getElementById("browserFinderDesktop").addEventListener("click", () => showDesktop(true).catch(report));
    for (const id of ["externalAppPrimary", "localImageSearchEntry", "tapdReportEntry", "figmaSyncEntry", "figmaPluginHealthEntry"]) {
      const button = document.getElementById(id);
      if (!button) continue;
      button.title = "在桌面端打开";
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        void showDesktop(false).catch(report);
      }, true);
    }
    for (const option of els.namingModeSelect.options) {
      if (option.value.startsWith("translate")) option.disabled = true;
    }
    els.namingModeSelect.value = "local";
    updateNamingRunButton();

    window.addEventListener("hashchange", navigate);
    try {
      if (ticket) await request("/api/pair", { ticket });
      await request("/api/session");
      setConnection(true);
      if (!localStorage.getItem(ACTIVE_DETECTION_PROFILE_KEY)) {
        const settings = await request("/api/detection-settings");
        detectionProfiles = settings.profiles;
        activeDetectionProfileId = settings.activeId;
        renderDetectionProfileSelect();
        fillDetectionProfileForm();
      }
    } catch (error) {
      report(error);
    }
    navigate();
    if (connected) void restoreJobs();
    window.setInterval(() => request("/api/session").then(() => {
      if (!connected) {
        setConnection(true);
        navigate();
      }
    }).catch(() => {}), 5000);
  }

  window.NgrBrowserWorkspace = { start, runNaming, stopNaming, exportCopies };
})();
