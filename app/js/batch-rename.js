// 预览和应用使用同一份计划，按可见列表排序，按整条命名记录检查导出冲突。
function buildBatchRenamePlan(all, visible, selected, mode, rule) {
  const field = mode === "replace" ? rule.field : "finalBaseName";
  const lines = rule.names.trim() ? rule.names.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n") : [];
  const pattern = mode === "replace" && rule.search
    ? new RegExp(escapeRegExp(rule.search), rule.matchCase ? "g" : "gi") : null;
  const numbered = mode === "name" && rule.numbered;
  const start = Number(rule.start);
  let message = "";
  if (!selected.size) message = "请勾选要改名的图片";
  else if (mode === "replace" && !pattern) message = "请输入要查找的文字";
  else if (mode === "name" && !rule.base.trim()) message = "请输入统一名称";
  else if (numbered && (!rule.start || !Number.isInteger(start) || start < 0 || start > 99999999)) message = "起始序号应为 0 到 99999999 的整数";
  else if (mode === "affix" && !rule.prefix.trim() && !rule.suffix.trim()) message = "请填写前缀或后缀";
  else if (mode === "list" && lines.length !== selected.size) message = "已选 " + selected.size + " 张，已填 " + lines.length + " 行，请保持数量一致";

  const changes = new Map();
  let index = 0;
  const rows = visible.map(asset => {
    const checked = selected.has(asset);
    const original = asset.originalBase + asset.extension;
    const before = asset.finalBaseName ? buildExportName(asset) : original;
    const row = { asset, original, before, after: before, checked, status: checked ? "未变化" : "未选中" };
    if (checked) row.order = ++index;
    if (!checked || message) return row;
    const position = row.order - 1;
    const prefix = buildAssetPrefix(asset);
    const stripPrefix = value => value.startsWith(prefix) ? value.slice(prefix.length) : value;
    let source = asset.finalBaseName || stripPrefix(asset.originalBase);
    if (field === "customProjectName") source = buildAssetProjectName(asset);
    if (field === "customViewName") source = buildAssetViewName(asset);
    let raw;
    if (mode === "replace") {
      raw = source.replace(pattern, () => rule.replacement);
      if (raw === source) return row;
    } else if (mode === "name") {
      raw = rule.base.trim() + (numbered ? "_" + String(start + position).padStart(Number(rule.digits), "0") : "");
    } else if (mode === "affix") {
      raw = compactParts([rule.prefix.trim(), source, rule.suffix.trim()]);
    } else {
      raw = lines[position].trim();
      if (raw.toLowerCase().endsWith(asset.extension.toLowerCase())) raw = raw.slice(0, -asset.extension.length);
      raw = stripPrefix(raw);
    }
    if (/[\\/:*?"<>|\u0000-\u001f]/.test(raw)) return { ...row, error: "含非法字符" };
    const value = field === "finalBaseName" ? formatNamingName(raw) : sanitizeName(raw);
    if (!value || /^\.+$/.test(value)) return { ...row, error: "名称为空" };
    if (field !== "finalBaseName" && asset.customPrefix) return { ...row, error: "请先解除自定义前缀" };
    if (value === (field === "finalBaseName" ? asset.finalBaseName : source)) return row;
    const next = { ...asset, [field]: value };
    row.after = next.finalBaseName ? buildExportName(next) : buildAssetPrefix(next) + "〈待命名〉" + asset.extension;
    if (row.after.length > 240) return { ...row, error: "文件名过长" };
    row.status = "将修改";
    changes.set(asset, next);
    return row;
  });
  if (changes.size) {
    const groups = buildDuplicateExportGroups(all.map(asset => changes.get(asset) || asset));
    for (const row of rows) {
      const next = changes.get(row.asset);
      if (next && groups.get(buildExportPathKey(next))?.length > 1) row.error = "同工程重名";
    }
  }
  const errors = rows.filter(row => row.error);
  return { rows, changes, errors, field, message };
}

const batchRename = (() => {
  const get = id => document.getElementById("rename" + id);
  const open = document.getElementById("openBatchRename");
  const form = get("Rules");
  const pageSize = 80;
  const selected = new Set();
  let visible = [];
  let mode = "replace";
  let page = 0;
  let sessionId;
  let plan;
  let scrollTop = 0;

  function refreshAssets() {
    visible = getVisibleAssets();
    selected.clear();
    const checked = assets.some(asset => asset.checked);
    visible.forEach(asset => { if (!checked || asset.checked) selected.add(asset); });
    get("Scope").textContent = [getActiveNamingSession()?.name, showProblemOnly ? "仅问题图片" : "当前列表",
      visible.length + " 张", els.listSortModeSelect.selectedOptions[0]?.textContent].filter(Boolean).join(" · ");
    get("Empty").hidden = visible.length > 0;
    get("Table").hidden = !visible.length;
    get("Folder").hidden = get("Files").hidden = assets.length > 0;
    get("Empty").querySelector("strong").textContent = assets.length
      ? "没有符合筛选条件的图片，请返回调整筛选" : "还没有待改名的图片";
    setMode(mode);
  }

  function setMode(next) {
    mode = next;
    for (const button of form.querySelectorAll("[data-mode]")) {
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    }
    for (const panel of form.querySelectorAll("[data-rule]")) panel.hidden = panel.dataset.rule !== mode;
    page = 0;
    get("Table").scrollTop = 0;
    preview();
  }

  function preview() {
    const rule = Object.fromEntries(new FormData(form));
    get("Number").hidden = !rule.numbered;
    const useOriginal = mode === "affix" || (mode === "replace" && rule.field === "finalBaseName");
    get("Note").textContent = (useOriginal ? "最终名称为空时使用原文件名。" : "")
      + "按当前方案生成文件名，保留图片扩展名。";
    plan = buildBatchRenamePlan(assets, visible, selected, mode, rule);
    const { message, changes, errors } = plan;
    const summary = get("Summary");
    const result = errors.length ? errors.length + " 张需处理" : changes.size ? "将修改 " + changes.size + " 张" : "没有可应用的更改";
    summary.textContent = !visible.length ? "" : message || ("已选 " + selected.size + " 张 · " + result);
    summary.classList.toggle("has-error", errors.length > 0);
    get("Locate").hidden = !errors.length;
    get("Apply").disabled = Boolean(message || errors.length || !changes.size);
    get("All").checked = selected.size > 0 && selected.size === visible.length;
    get("All").indeterminate = selected.size > 0 && selected.size < visible.length;
    drawPage();
  }

  function drawPage() {
    const start = page * pageSize;
    const fragment = document.createDocumentFragment();
    plan.rows.slice(start, start + pageSize).forEach((row, offset) => {
      const tr = document.createElement("tr");
      tr.dataset.state = row.error ? "error" : plan.changes.has(row.asset) ? "change" : "idle";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = row.checked;
      check.setAttribute("aria-label", "选择 " + row.original);
      check.addEventListener("change", () => {
        if (check.checked) selected.add(row.asset);
        else selected.delete(row.asset);
        preview();
        get("Rows").rows[offset]?.querySelector("input").focus({ preventScroll: true });
      });
      const selection = tr.insertCell();
      selection.append(check);
      if (mode === "list" && row.checked) {
        const number = document.createElement("small");
        number.textContent = row.order;
        selection.append(number);
      }
      const image = document.createElement("img");
      image.alt = "";
      image.loading = "lazy";
      image.src = getAssetPreviewUrl(row.asset);
      tr.insertCell().append(image);
      const before = tr.insertCell();
      before.textContent = row.before;
      if (row.before !== row.original) {
        const original = document.createElement("small");
        original.textContent = "原图 " + row.original;
        before.append(original);
      }
      tr.insertCell().textContent = row.after;
      tr.insertCell().textContent = row.error || row.status;
      fragment.append(tr);
    });
    get("Rows").replaceChildren(fragment);
    const pages = Math.ceil(visible.length / pageSize);
    get("Pager").hidden = pages < 2;
    get("Page").textContent = (page + 1) + " / " + pages;
    get("Prev").disabled = !page;
    get("Next").disabled = page + 1 >= pages;
  }

  function close() {
    get("Rows").replaceChildren();
    selected.clear();
    visible = [];
    plan = null;
    showView("work");
    window.scrollTo(0, scrollTop);
    open.focus({ preventScroll: true });
  }

  function apply() {
    if (sessionId !== activeNamingSessionId || els.runSelectedNaming.disabled) {
      close();
      showToast("命名记录或任务状态已变化，请重新预览");
      return;
    }
    const previous = plan;
    preview();
    if (get("Apply").disabled || previous.rows.some((row, i) => row.after !== plan.rows[i].after)) {
      showToast("预览已更新，请重新确认");
      return;
    }
    const { field, changes } = plan;
    const edits = [];
    for (const [asset, next] of changes) {
      const before = { [field]: asset[field] };
      const after = { [field]: next[field] };
      if (field === "finalBaseName") {
        Object.assign(before, { namingStatus: asset.namingStatus, statusMessage: asset.statusMessage });
        Object.assign(after, { namingStatus: "done", statusMessage: "已批量改名" });
      }
      edits.push({ asset, before, after });
      Object.assign(asset, after);
    }
    const appliedSession = sessionId;
    saveCurrentNamingSession();
    renderAssetList();
    close();
    showToastAction("已修改 " + edits.length + " 张图片的命名", "撤销", () => {
      const current = new Set(assets);
      if (currentViewName !== "work" || activeNamingSessionId !== appliedSession || els.runSelectedNaming.disabled
        || edits.some(({ asset, after }) => !current.has(asset) || Object.keys(after).some(key => asset[key] !== after[key]))) {
        showToast("记录已变化，无法撤销本次改名");
        return;
      }
      edits.forEach(({ asset, before }) => Object.assign(asset, before));
      saveCurrentNamingSession();
      renderAssetList();
      showToast("已撤销批量改名");
    });
  }

  open.addEventListener("click", () => {
    if (els.runSelectedNaming.disabled) return showToast("请等待当前命名任务完成");
    sessionId = activeNamingSessionId;
    scrollTop = window.scrollY;
    form.reset();
    mode = "replace";
    showView("batchRename");
    window.scrollTo(0, 0);
    refreshAssets();
    form.elements.search.focus({ preventScroll: true });
  });
  form.addEventListener("click", event => {
    if (event.target.dataset.mode) setMode(event.target.dataset.mode);
  });
  form.addEventListener("input", preview);
  form.addEventListener("submit", event => event.preventDefault());
  get("Reset").addEventListener("click", () => {
    form.reset();
    setMode("replace");
  });
  get("Folder").addEventListener("click", () => els.folderInput.click());
  get("Files").addEventListener("click", () => els.singleInput.click());
  get("Cancel").addEventListener("click", close);
  get("Apply").addEventListener("click", apply);
  get("All").addEventListener("change", event => {
    selected.clear();
    if (event.target.checked) visible.forEach(asset => selected.add(asset));
    preview();
  });
  function goToPage(next) {
    page = next;
    get("Table").scrollTop = 0;
    drawPage();
  }
  get("Prev").addEventListener("click", () => goToPage(page - 1));
  get("Next").addEventListener("click", () => goToPage(page + 1));
  get("Locate").addEventListener("click", () => {
    goToPage(Math.floor(plan.rows.indexOf(plan.errors[0]) / pageSize));
    get("Rows").querySelector('[data-state="error"]').scrollIntoView({ block: "center" });
  });
  return { close, refreshAssets };
})();
