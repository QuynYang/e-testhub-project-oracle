/**
 * Lưu mật khẩu đăng nhập App của sinh viên (đồng bộ với Oracle user) trong bộ nhớ process.
 * Cần cho kết nối Oracle 1-1 sau khi đăng nhập; JWT không chứa mật khẩu.
 * Khi chạy nhiều instance / restart server, sinh viên cần đăng nhập lại.
 */

const sessions = new Map();

function rememberStudentOraclePassword(userId, password, ttlMs) {
  const id = Number(userId);
  const ttl = ttlMs || Number(process.env.STUDENT_ORACLE_SESSION_TTL_MS || 12 * 60 * 60 * 1000);
  sessions.set(id, { password: String(password), expires: Date.now() + ttl });
}

function getStudentOraclePassword(userId) {
  const id = Number(userId);
  const s = sessions.get(id);
  if (!s || Date.now() > s.expires) {
    sessions.delete(id);
    return null;
  }
  return s.password;
}

function forgetStudentOraclePassword(userId) {
  sessions.delete(Number(userId));
}

module.exports = {
  rememberStudentOraclePassword,
  getStudentOraclePassword,
  forgetStudentOraclePassword,
};
