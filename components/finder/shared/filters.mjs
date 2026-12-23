export function matchesFilter(a, filter = {}, comments = []) {
  const q = filter;
  if (
    (q.type && a.type !== q.type) ||
    (q.tag && !a.tags?.some((t) => t.includes(q.tag))) ||
    (q.rating && (a.rating || 0) < q.rating) ||
    (q.status && a.status !== q.status)
  )
    return false;
  if (
    q.extension &&
    !String(a.name)
      .toLowerCase()
      .endsWith("." + q.extension.toLowerCase().replace(/^\./, ""))
  )
    return false;
  if (q.minSize && (a.size || 0) < Number(q.minSize) * 1048576) return false;
  if (
    q.text &&
    ![a.name, a.description, ...(a.tags || [])]
      .join(" ")
      .toLowerCase()
      .includes(q.text.toLowerCase())
  )
    return false;
  if (
    q.commentFilter &&
    !comments.some(
      (c) => c.assetId === a.id && c.name.includes(q.commentFilter),
    )
  )
    return false;
  if (q.color) {
    const h = q.color.replace("#", "");
    if (!/^[a-f0-9]{6}$/i.test(h)) return false;
    const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)),
      palette = a.color || [];
    if (
      !palette.some(
        (c) =>
          Array.isArray(c) &&
          Math.sqrt(c.reduce((s, n, i) => s + (n - rgb[i]) ** 2, 0)) <= 90,
      )
    )
      return false;
  }
  const conditions = q.conditions || [];
  if (!conditions.length) return true;
  const check = (c) => {
    let v = c.field.startsWith("metadata.")
      ? a.metadata?.[c.field.slice(9)]
      : a[c.field];
    if (Array.isArray(v)) v = v.join(" ");
    if (c.op === "empty") return v === undefined || v === null || v === "";
    if (c.op === "gte")
      return Number.isFinite(Number(v)) && Number(v) >= Number(c.value);
    if (c.op === "lte")
      return Number.isFinite(Number(v)) && Number(v) <= Number(c.value);
    const l = String(v ?? "").toLowerCase(),
      r = String(c.value ?? "").toLowerCase();
    if (c.op === "eq") return l === r;
    if (c.op === "not") return !l.includes(r);
    return l.includes(r);
  };
  return q.mode === "any" ? conditions.some(check) : conditions.every(check);
}
