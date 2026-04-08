const { withDedicatedConnection, withDedicatedTransaction } = require("./oracle");
const { getStudentOraclePassword } = require("../services/studentOracleSession");

function isStudentRole(role) {
  return String(role || "").toLowerCase() === "student";
}

function resolveDbUsername(req) {
  return req.user?.dbUsername || req.user?.dbu || null;
}

async function runAsStudent(req, fn) {
  if (!isStudentRole(req.user?.role)) {
    const err = new Error("Internal: runAsStudent chỉ dùng cho role student");
    err.status = 500;
    throw err;
  }
  const userId = Number(req.user.sub);
  const dbUsername = resolveDbUsername(req);
  const password = getStudentOraclePassword(userId);
  if (!dbUsername || !password) {
    const err = new Error(
      "Phiên Oracle sinh viên không khả dụng hoặc đã hết hạn. Vui lòng đăng nhập lại (mật khẩu App phải trùng mật khẩu user Oracle)."
    );
    err.status = 401;
    throw err;
  }
  return withDedicatedConnection(dbUsername, password, fn);
}

async function transactionAsStudent(req, fn) {
  if (!isStudentRole(req.user?.role)) {
    const err = new Error("Internal: transactionAsStudent chỉ dùng cho role student");
    err.status = 500;
    throw err;
  }
  const userId = Number(req.user.sub);
  const dbUsername = resolveDbUsername(req);
  const password = getStudentOraclePassword(userId);
  if (!dbUsername || !password) {
    const err = new Error(
      "Phiên Oracle sinh viên không khả dụng hoặc đã hết hạn. Vui lòng đăng nhập lại."
    );
    err.status = 401;
    throw err;
  }
  return withDedicatedTransaction(dbUsername, password, fn);
}

module.exports = {
  isStudentRole,
  resolveDbUsername,
  runAsStudent,
  transactionAsStudent,
};
