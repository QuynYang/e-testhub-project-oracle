function parsePositiveInt(value, { required = true } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) return { ok: false, error: "Missing id" };
    return { ok: true, value: null };
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) {
    return { ok: false, error: "Invalid id" };
  }
  return { ok: true, value: n };
}

function parsePositiveIntList(value) {
  if (!value) return { ok: true, value: [] };
  const arr = Array.isArray(value) ? value : [value];
  const out = [];
  for (const v of arr) {
    const p = parsePositiveInt(v, { required: true });
    if (!p.ok) return p;
    out.push(p.value);
  }
  return { ok: true, value: out };
}

module.exports = {
  parsePositiveInt,
  parsePositiveIntList,
};
