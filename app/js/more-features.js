(() => {
  const more = document.getElementById("moreFeaturesPopover");
  const moreEntry = document.getElementById("moreFeaturesEntry");
  const featureList = document.getElementById("moreFeaturesList");
  const pinnedDock = document.getElementById("homePinnedFeatures");
  const editor = document.getElementById("moreFeaturePinEditor");
  const editButton = document.getElementById("moreFeaturesEdit");
  const pinStatus = document.getElementById("moreFeaturePinStatus");
  const dialog = document.getElementById("figmaVariantsDialog");
  const storageKey = typeof HOME_PINNED_FEATURES_KEY === "string"
    ? HOME_PINNED_FEATURES_KEY
    : "ngr-assetpilot-home-pinned-features-v1";
  const defaultPinned = ["finder"];
  const slots = new Map([...featureList.querySelectorAll("[data-home-feature]")].map((slot) => {
    const key = slot.dataset.homeFeature;
    return [key, { key, slot, action: slot.querySelector(".more-feature-item"), label: slot.querySelector(".more-feature-item > span:nth-child(2)")?.textContent?.trim() || "" }];
  }));
  const pinIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l-1 6 3 3v2h-4v5l-1 2-1-2v-5H7v-2l3-3-1-6Z"/></svg>';
  let editing = false;

  function normalizePinned(value) {
    if (!Array.isArray(value)) return [...defaultPinned];
    return [...new Set(value.filter((key) => typeof key === "string" && slots.has(key)))];
  }

  function loadPinned() {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw === null ? [...defaultPinned] : normalizePinned(JSON.parse(raw));
    } catch {
      return [...defaultPinned];
    }
  }

  let pinned = loadPinned();

  function savePinned() {
    try { localStorage.setItem(storageKey, JSON.stringify(pinned)); } catch {}
  }

  function buildEditor() {
    for (const { key, action, label } of slots.values()) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "feature-pin-choice";
      row.dataset.pinFeature = key;
      const icon = document.createElement("span");
      icon.className = "feature-pin-choice-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = action.querySelector(":scope > span:first-child")?.textContent || "";
      const name = document.createElement("span");
      name.className = "feature-pin-choice-label";
      name.textContent = label;
      const state = document.createElement("span");
      state.className = "feature-pin-state";
      state.innerHTML = `${pinIcon}<span class="feature-pin-state-label"></span>`;
      row.append(icon, name, state);
      editor.append(row);
    }
  }

  function place(key, isPinned) {
    const { slot, action } = slots.get(key);
    action.classList.toggle("home-secondary-feature", isPinned);
    action.classList.toggle("more-feature-item", !isPinned);
    slot.classList.toggle("is-pinned", isPinned);
    if (isPinned) pinnedDock.append(slot);
    else featureList.append(slot);
  }

  function render() {
    pinnedDock.replaceChildren();
    pinned.forEach((key) => place(key, true));
    for (const key of slots.keys()) {
      if (!pinned.includes(key)) place(key, false);
    }
    featureList.hidden = editing;
    editor.hidden = !editing;
    more.classList.toggle("is-editing", editing);
    editButton.textContent = editing ? "完成" : "编辑";
    editButton.setAttribute("aria-pressed", String(editing));
    editButton.title = editing ? "完成编辑" : "编辑快捷功能";
    for (const row of editor.children) {
      const isPinned = pinned.includes(row.dataset.pinFeature);
      row.classList.toggle("is-pinned", isPinned);
      row.setAttribute("aria-pressed", String(isPinned));
      row.querySelector(".feature-pin-state-label").textContent = isPinned ? "已固定" : "固定";
      row.title = isPinned ? `取消固定${slots.get(row.dataset.pinFeature).label}` : `固定${slots.get(row.dataset.pinFeature).label}到首页`;
    }
  }

  function togglePinned(key) {
    const { label } = slots.get(key);
    if (pinned.includes(key)) {
      pinned = pinned.filter((item) => item !== key);
      pinStatus.textContent = `${label}已取消固定`;
    } else {
      pinned = [...pinned, key];
      pinStatus.textContent = `${label}已固定到首页`;
    }
    savePinned();
    render();
  }

  buildEditor();
  render();

  editButton.addEventListener("click", () => {
    editing = !editing;
    pinStatus.textContent = "";
    render();
  });
  editor.addEventListener("click", (event) => {
    const row = event.target.closest("[data-pin-feature]");
    if (row) togglePinned(row.dataset.pinFeature);
  });

  // Close before a feature handler can open a native child window and take focus.
  more.addEventListener("click", (event) => {
    if (event.target.closest(".more-feature-item") && more.matches(":popover-open")) more.hidePopover();
  }, { capture: true });
  more.addEventListener("toggle", () => {
    const open = more.matches(":popover-open");
    moreEntry.setAttribute("aria-expanded", String(open));
    if (!open && editing) {
      editing = false;
      render();
    }
  });
  document.getElementById("figmaVariantsEntry").addEventListener("click", () => dialog.showModal());
  document.getElementById("figmaVariantsClose").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    const rect = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close();
  });
  dialog.addEventListener("close", () => moreEntry.focus({ preventScroll: true }));
})();
