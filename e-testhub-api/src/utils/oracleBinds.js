/**
 * undefined / NaN trong bind làm node-oracledb báo NJS-005.
 * Giữ nguyên bind OUT (dir).
 */
function isOutBind(v) {
  return (
    v !== null &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    Object.prototype.hasOwnProperty.call(v, "dir") &&
    v.dir !== undefined
  );
}

function sanitizeBinds(binds) {
  if (binds === undefined || binds === null) return binds;
  if (Array.isArray(binds)) {
    if (binds.length === 0) return binds;
    return binds.map((v) => {
      if (isOutBind(v)) return v;
      if (v === undefined) return null;
      if (typeof v === "number" && Number.isNaN(v)) return null;
      return v;
    });
  }
  if (typeof binds !== "object") return binds;
  const out = {};
  for (const [k, v] of Object.entries(binds)) {
    if (isOutBind(v)) {
      out[k] = v;
    } else if (v === undefined) {
      out[k] = null;
    } else if (typeof v === "number" && Number.isNaN(v)) {
      out[k] = null;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function returningId(outBinds, key = "out_id") {
  if (!outBinds || outBinds[key] == null) return NaN;
  let v = outBinds[key];
  if (Array.isArray(v)) v = v.length ? v[0] : null;
  if (v == null) return NaN;
  return Number(v);
}

module.exports = { sanitizeBinds, returningId, isOutBind };
