/**
 * Chỉ cho phép tên view/table dạng identifier Oracle không trích dẫn (an toàn khi ghép SQL).
 */
function oracleSimpleIdent(name, fallback) {
  const s = String(name || fallback || "X").toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,29}$/.test(s)) {
    throw new Error(`Invalid Oracle identifier: ${s}`);
  }
  return s;
}

module.exports = { oracleSimpleIdent };
