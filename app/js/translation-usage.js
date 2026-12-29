// 2026 年 11 月 25 日的月内快照只能证明调用下限，不能当作历史总数。
const translationUsage = (() => {
  const knownMinimum = 1027;
  const key = "ngr-translation-usage-v1";
  const counters = document.querySelectorAll("[data-translation-count]");
  const tip = document.getElementById("translationUsageTip");
  let additional = 0;
  let snapshot = null;

  function validSnapshot(value) {
    return Number.isSafeInteger(value?.count) && value.count >= 0
      && typeof value.asOf === "string" && Number.isFinite(Date.parse(value.asOf));
  }

  function render() {
    const count = snapshot ? snapshot.count : knownMinimum + additional;
    const label = count.toLocaleString("zh-CN") + (snapshot ? " 次" : "+ 次");
    const detail = snapshot
      ? `NGR 云翻译累计调用次数，截至 ${new Date(snapshot.asOf).toLocaleDateString("zh-CN")}。后台定期更新。`
      : "“+”表示已知下限。2026 年 11 月 25 日的月内记录为 1,027 次，含健康检查和失败请求。另计本机自更新后收到响应的云翻译请求，未包含完整历史。";
    for (const counter of counters) {
      counter.textContent = label;
      counter.title = detail;
    }
    tip.textContent = detail;
  }

  function save() {
    try {
      localStorage.setItem(key, JSON.stringify({ additional, snapshot }));
    } catch {
      // 无法持久化时仍显示本次运行的统计。
    }
    render();
  }

  async function refresh() {
    try {
      const latest = await window.ngrDesktop?.localTools?.action({ action: "translationUsage" });
      if (!validSnapshot(latest) || (snapshot && Date.parse(latest.asOf) < Date.parse(snapshot.asOf))) return;
      snapshot = latest;
      save();
    } catch {
      // 离线时沿用最近一次有效快照。
    }
  }

  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Number.isSafeInteger(saved?.additional) && saved.additional >= 0) additional = saved.additional;
    if (validSnapshot(saved?.snapshot)) snapshot = saved.snapshot;
  } catch {
    // 忽略损坏的缓存。
  }
  render();
  void refresh();

  return {
    recordResponse() {
      // 后台累计值已包含多台设备的请求，不能与本机计数相加。
      if (snapshot) return;
      additional += 1;
      save();
    },
  };
})();
