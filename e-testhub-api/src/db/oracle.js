const oracledb = require("oracledb");
const { sanitizeBinds } = require("../utils/oracleBinds");

let pool;

function normalizeRowKeys(row) {
  if (row === null || row === undefined) return row;
  if (typeof row !== "object") return row;
  if (row instanceof Date) return row;
  if (Array.isArray(row)) return row.map(normalizeRowKeys);
  if (Buffer.isBuffer(row)) return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k.toLowerCase()] = v;
  }
  return out;
}

function normalizeOutBinds(outBinds) {
  if (!outBinds || typeof outBinds !== "object") return outBinds;
  const out = {};
  for (const [k, v] of Object.entries(outBinds)) {
    let val = v;
    if (Array.isArray(val) && val.length === 1) val = val[0];
    out[k.toLowerCase()] = val;
  }
  return out;
}

function normalizeExecuteResult(result) {
  if (!result || typeof result !== "object") return result;
  if (Array.isArray(result.rows)) {
    result.rows = result.rows.map(normalizeRowKeys);
  }
  if (result.outBinds && typeof result.outBinds === "object") {
    result.outBinds = normalizeOutBinds(result.outBinds);
  }
  return result;
}

function wrapConnection(conn) {
  return {
    execute: async (sql, bindParams, options) => {
      const binds = sanitizeBinds(bindParams);
      // node-oracledb: nếu truyền tham số thứ 3 là undefined thì vẫn coi là 3 args → NJS-005
      const r =
        options === undefined
          ? await conn.execute(sql, binds)
          : await conn.execute(sql, binds, options);
      return normalizeExecuteResult(r);
    },
    executeMany: async (sql, bindsList, options) => {
      const list = Array.isArray(bindsList)
        ? bindsList.map((row) => sanitizeBinds(row))
        : bindsList;
      const r =
        options === undefined
          ? await conn.executeMany(sql, list)
          : await conn.executeMany(sql, list, options);
      return normalizeExecuteResult(r);
    },
  };
}

function getConnectString() {
  // Preferred: EZCONNECT
  // ORACLE_CONNECT_STRING=host:1521/XEPDB1
  if (process.env.ORACLE_CONNECT_STRING) return process.env.ORACLE_CONNECT_STRING;

  const host = process.env.ORACLE_HOST;
  const port = process.env.ORACLE_PORT || "1521";
  const service = process.env.ORACLE_SERVICE_NAME || process.env.ORACLE_SID;
  if (!host || !service) {
    throw new Error(
      "Missing Oracle connection env. Set ORACLE_CONNECT_STRING or (ORACLE_HOST + ORACLE_SERVICE_NAME)."
    );
  }
  return `${host}:${port}/${service}`;
}

async function initPool() {
  if (pool) return pool;

  const user = process.env.ORACLE_USER;
  const password = process.env.ORACLE_PASSWORD;
  if (!user || !password) {
    throw new Error("Missing ORACLE_USER / ORACLE_PASSWORD");
  }

  oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
  oracledb.autoCommit = false;
  // Tránh trả CLOB/BLOB dạng object Lob (có vòng tham chiếu → JSON.stringify lỗi trên res.json)
  oracledb.fetchAsString = [oracledb.CLOB];
  oracledb.fetchAsBuffer = [oracledb.BLOB];

  pool = await oracledb.createPool({
    user,
    password,
    connectString: getConnectString(),
    poolMin: Number(process.env.ORACLE_POOL_MIN || 1),
    poolMax: Number(process.env.ORACLE_POOL_MAX || 10),
    poolIncrement: Number(process.env.ORACLE_POOL_INCREMENT || 1),
  });

  return pool;
}

async function closePool() {
  if (!pool) return;
  await pool.close(10);
  pool = undefined;
}

async function withConnection(fn) {
  const p = await initPool();
  const conn = await p.getConnection();
  try {
    return await fn(conn);
  } finally {
    try {
      await conn.close();
    } catch {
      // ignore
    }
  }
}

async function execute(sql, binds = [], options = {}) {
  return withConnection(async (conn) => {
    const result = await conn.execute(sql, sanitizeBinds(binds), {
      autoCommit: true,
      ...options,
    });
    return normalizeExecuteResult(result);
  });
}

async function executeMany(sql, bindsList, options = {}) {
  return withConnection(async (conn) => {
    const list = Array.isArray(bindsList)
      ? bindsList.map((row) => sanitizeBinds(row))
      : bindsList;
    const result = await conn.executeMany(sql, list, {
      autoCommit: true,
      bindDefs: options.bindDefs,
    });
    return normalizeExecuteResult(result);
  });
}

async function transaction(fn) {
  return withConnection(async (conn) => {
    const wrapped = wrapConnection(conn);
    try {
      const result = await fn(wrapped);
      await conn.commit();
      return result;
    } catch (e) {
      try {
        await conn.rollback();
      } catch {
        // ignore
      }
      throw e;
    }
  });
}

/**
 * Kết nối độc lập (không lấy từ pool app) — dùng cho user Oracle của sinh viên / tài khoản chuyên biệt.
 * Gọi initPool() trước để áp dụng cấu hình global của oracledb (OUT_FORMAT_OBJECT, fetchAsString, ...).
 */
async function withDedicatedConnection(user, password, fn) {
  await initPool();
  const connectString = getConnectString();
  let conn;
  try {
    conn = await oracledb.getConnection({ user, password, connectString });
    const wrapped = wrapConnection(conn);
    return await fn(wrapped);
  } finally {
    if (conn) {
      try {
        await conn.close();
      } catch {
        // ignore
      }
    }
  }
}

async function withDedicatedTransaction(user, password, fn) {
  await initPool();
  const connectString = getConnectString();
  let conn;
  try {
    conn = await oracledb.getConnection({ user, password, connectString });
    const wrapped = wrapConnection(conn);
    try {
      const result = await fn(wrapped);
      await conn.commit();
      return result;
    } catch (e) {
      try {
        await conn.rollback();
      } catch {
        // ignore
      }
      throw e;
    }
  } finally {
    if (conn) {
      try {
        await conn.close();
      } catch {
        // ignore
      }
    }
  }
}

module.exports = {
  initPool,
  closePool,
  execute,
  executeMany,
  transaction,
  withConnection,
  withDedicatedConnection,
  withDedicatedTransaction,
};
