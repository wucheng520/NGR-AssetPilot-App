(() => {
  const dialog = document.getElementById("figmaSync");
  const get = id => document.getElementById("fs" + id);
  const call = request => window.ngrDesktop.figmaSync(request);
  let key;
  let timer;
  let snapshot;
  let busy = false;

  function reset() {
    get("Config").hidden = true;
    get("Pages").replaceChildren();
    get("Status").textContent = "";
    key = null;
  }

  function showPages(file) {
    key = file.key;
    get("Name").textContent = file.name;
    get("Minutes").value = file.minutes || 60;
    get("Folder").textContent = file.folder || "请选择 PNG 保存目录";
    const pages = get("Pages");
    pages.replaceChildren();
    const selected = new Set(file.selection);
    function option(node, title, className) {
      const row = document.createElement("label");
      row.className = className;
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = node.id;
      box.checked = selected.has(node.id);
      row.append(box, title);
      pages.append(row);
      return box;
    }
    for (const page of file.pages) {
      const parent = option(page, page.name + "（" + page.frames.length + "）", "fsPage");
      const children = page.frames.map(frame => option(frame, frame.name, "fsFrame"));
      function update() {
        for (const child of children) child.disabled = parent.checked;
        parent.indeterminate = !parent.checked && children.some(child => child.checked);
      }
      parent.onchange = () => {
        for (const child of children) child.checked = parent.checked;
        update();
      };
      for (const child of children) child.onchange = update;
      if (parent.checked) parent.onchange();
      else update();
    }
    get("Config").hidden = false;
  }

  async function run(request, callback) {
    if (busy) return;
    busy = true;
    dialog.querySelector("fieldset").disabled = true;
    get("Jobs").inert = true;
    get("Status").textContent = "正在处理…";
    try {
      const result = await call(request);
      if (!result.error) callback?.(result);
      get("Status").textContent = result.error || result.status || "";
      await refresh();
    } catch {
      get("Status").textContent = "操作失败，请重新打开采集窗口";
    } finally {
      busy = false;
      dialog.querySelector("fieldset").disabled = false;
      get("Jobs").inert = false;
    }
  }

  async function refresh() {
    const { jobs, progress, error } = await call({ action: "list" });
    if (error) {
      get("Status").textContent = error;
      return;
    }
    const state = JSON.stringify([jobs, progress]);
    if (snapshot === state) return;
    snapshot = state;
    get("Jobs").replaceChildren();
    for (const job of jobs) {
      const card = document.createElement("article");
      const title = document.createElement("strong");
      title.textContent = job.name + (job.enabled ? " · 每 " + job.minutes + " 分钟" : " · 已暂停");
      const desc = document.createElement("p");
      desc.textContent = [job.checked && new Date(job.checked).toLocaleString(), job.status, job.folder + "\\Figma_" + job.key].filter(Boolean).join(" · ");
      const row = document.createElement("div");
      row.className = "fsRow";
      function button(text, action) {
        const button = document.createElement("button");
        button.className = "ghost-action";
        button.textContent = text;
        button.onclick = action;
        row.append(button);
      }
      button("立即检查", () => run({ action: "check", key: job.key }));
      button("重新导出", () => run({ action: "export", key: job.key }));
      button(job.enabled ? "暂停" : "恢复", () => run({ action: "toggle", key: job.key }));
      button("编辑", () => {
        reset();
        get("Url").value = "https://www.figma.com/design/" + job.key;
        get("Token").value = "";
        get("Read").click();
      });
      button("移除", () => {
        if (confirm("移除「" + job.name + "」的订阅？已下载的图片会保留。")) {
          run({ action: "remove", key: job.key }, () => { if (key === job.key) reset(); });
        }
      });
      card.append(title, desc, row);
      get("Jobs").append(card);
    }
    if (progress) get("Jobs").append(progress);
  }

  get("Url").oninput = get("Token").oninput = reset;
  get("Read").onclick = () => {
    reset();
    run({ action: "preview", url: get("Url").value.trim(), token: get("Token").value.trim() }, file => {
      get("Token").value = "";
      showPages(file);
    });
  };
  get("Choose").onclick = () => run({ action: "choose" }, result => {
    if (result.folder) get("Folder").textContent = result.folder;
  });
  get("Save").onclick = () => {
    const selection = Array.from(get("Pages").querySelectorAll("input:checked:enabled"), box => box.value);
    run({ action: "save", key, selection, minutes: Number(get("Minutes").value) }, () => {
      reset();
      get("Url").value = "";
      dialog.scrollTop = 0;
    });
  };
  document.getElementById("figmaSyncEntry").onclick = () => {
    dialog.showModal();
    refresh();
    timer = setInterval(refresh, 2000);
  };
  dialog.querySelector("header button").onclick = () => dialog.close();
  dialog.onclose = () => {
    clearInterval(timer);
    get("Token").value = "";
  };
})();
