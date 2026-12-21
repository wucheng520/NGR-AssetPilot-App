function bindFigmaPromptLibrary() {
  const view = els.views.figmaAiSkill;
  const list = view.querySelector("#figmaPromptList");
  const add = view.querySelector("#figmaPromptAdd");
  const form = view.querySelector("#figmaPromptForm");
  const textInput = view.querySelector("#figmaPromptText");
  const workbookButtons = [...view.querySelectorAll("[data-prompt-workbook]")];
  const workbook = window.ngrDesktop?.files?.figmaPromptWorkbook;
  const localAuthor = window.NgrDesktopBridge.getInfo()
    .then((info) => info.localUserName || "本机用户", () => "本机用户");
  const builtIn = [...list.querySelectorAll("[data-copy-prompt]")].map((button) => {
    const record = {
      id: button.dataset.copyPrompt,
      text: button.textContent,
      author: list.dataset.author,
      addedAt: button.dataset.addedAt,
      modifiedAt: button.dataset.modifiedAt || button.dataset.addedAt,
    };
    setMetadata(button, record);
    return record;
  });
  let custom = [];

  function setMetadata(button, record) {
    const format = (time) => new Date(time).toLocaleString("zh-CN", { hour12: false });
    const details = [
      `编号 ${record.id}`,
      `修改人 ${record.author}`,
      `添加时间 ${format(record.addedAt)}`,
      `修改时间 ${format(record.modifiedAt)}`,
    ];
    button.title = details.join("\n");
    button.setAttribute("aria-description", details.join("，"));
  }

  function renderCustom() {
    list.querySelectorAll("[data-custom-prompt]").forEach((button) => button.remove());
    for (const record of custom) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ghost-action";
      button.dataset.copyPrompt = record.id;
      button.dataset.customPrompt = "";
      button.textContent = record.text;
      setMetadata(button, record);
      list.append(button);
    }
  }

  async function appendPrompts(prompts) {
    const author = await localAuthor;
    const existing = [...builtIn, ...custom];
    const known = new Set(existing.map((record) => record.text));
    const ids = new Set(existing.map((record) => record.id));
    const additions = [];
    const now = new Date().toISOString();
    for (const prompt of prompts) {
      if (!prompt.text || known.has(prompt.text)) continue;
      const id = prompt.id && !ids.has(prompt.id) ? prompt.id : crypto.randomUUID();
      const addedAt = prompt.addedAt || now;
      known.add(prompt.text);
      ids.add(id);
      additions.push({
        id,
        text: prompt.text,
        author: prompt.author || author,
        addedAt,
        modifiedAt: prompt.modifiedAt || addedAt,
      });
    }
    if (!additions.length) return 0;
    const next = [...custom, ...additions];
    if (builtIn.length + next.length > 5000) throw new Error("提示词总数最多为 5000 条");
    localStorage.setItem(FIGMA_PROMPTS_KEY, JSON.stringify(next));
    custom = next;
    renderCustom();
    return additions.length;
  }

  function setFormOpen(open) {
    add.setAttribute("aria-expanded", String(open));
    form.classList.toggle("hidden", !open);
    (open ? textInput : add).focus();
  }

  els.figmaAiSkillEntry.addEventListener("click", () => {
    try {
      const saved = JSON.parse(localStorage.getItem(FIGMA_PROMPTS_KEY) || "[]");
      custom = Array.isArray(saved) ? saved.filter((record) => (
        record && typeof record.id === "string" && typeof record.text === "string" && record.text.trim()
      )) : [];
    } catch {
      custom = [];
      showToast("无法读取自定义提示词");
    }
    renderCustom();
    showView("figmaAiSkill");
  });

  list.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-copy-prompt]");
    if (!button) return;
    try {
      const clipboard = window.ngrDesktop?.clipboard || navigator.clipboard;
      await clipboard.writeText(button.textContent);
      showToast("提示词已复制");
    } catch {
      showToast("复制失败，请重试");
    }
  });

  add.addEventListener("click", () => setFormOpen(form.classList.contains("hidden")));
  view.querySelector("#figmaPromptTutorialEntry").addEventListener("click", () => showView("figmaPromptTutorial"));
  view.querySelector("#figmaPromptCancel").addEventListener("click", () => {
    form.reset();
    setFormOpen(false);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = textInput.value.trim();
    if (!text) return showToast("请输入提示词");
    try {
      if (!await appendPrompts([{ text }])) return showToast("这条提示词已存在");
      form.reset();
      setFormOpen(false);
      showToast("提示词已添加");
    } catch (error) {
      showToast(error.name === "QuotaExceededError" ? "本地存储空间不足" : error.message);
    }
  });

  for (const button of workbookButtons) {
    button.disabled = !workbook;
    button.addEventListener("click", async () => {
      const action = button.dataset.promptWorkbook;
      workbookButtons.forEach((item) => { item.disabled = true; });
      try {
        const result = await workbook(action === "export" ? { action, prompts: [...builtIn, ...custom] } : { action });
        if (result.canceled) return;
        if (action === "import") {
          const added = await appendPrompts(result.prompts);
          const skipped = result.prompts.length - added;
          showToast(result.prompts.length ? `已导入 ${added} 条，跳过重复 ${skipped} 条` : "表格中没有可导入的提示词");
        } else {
          showToast(`已保存 ${result.fileName}`);
        }
      } catch (error) {
        showToast(error.name === "QuotaExceededError"
          ? "本地存储空间不足"
          : error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ""));
      } finally {
        workbookButtons.forEach((item) => { item.disabled = false; });
      }
    });
  }
}
