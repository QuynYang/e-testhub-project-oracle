const { execute } = require("../db/oracle");
const { parsePositiveInt } = require("../utils/ids");

function parseMetadata(meta) {
  if (meta === null || meta === undefined) return undefined;
  if (typeof meta === "string") {
    try {
      const parsed = JSON.parse(meta);
      return sanitizeForJson(parsed);
    } catch {
      return meta;
    }
  }
  return sanitizeForJson(meta);
}

/** Đảm bảo không gửi object có vòng tham chiếu / Lob ra JSON. */
function sanitizeForJson(value) {
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  try {
    JSON.stringify(value);
    return value;
  } catch {
    return String(value);
  }
}

function mapAudit(row) {
  if (!row) return null;
  const desc =
    typeof row.description === "string"
      ? row.description
      : row.description != null
        ? String(row.description)
        : "";
  const errMsg =
    row.error_message == null
      ? undefined
      : typeof row.error_message === "string"
        ? row.error_message
        : String(row.error_message);
  return {
    _id: row.id,
    timestamp: row.log_timestamp,
    userId: row.user_id,
    userEmail: row.user_email,
    userRole: row.user_role,
    action: row.action,
    description: desc,
    ipAddress: row.ip_address,
    status: row.status,
    userAgent: row.user_agent,
    method: row.req_method,
    endpoint: row.endpoint,
    requestBody: parseMetadata(row.request_body),
    responseStatus: row.response_status,
    errorMessage: errMsg,
    metadata: parseMetadata(row.metadata),
  };
}

exports.list = async (req, res, next) => {
  try {
    const {
      dateFrom,
      dateTo,
      role,
      action,
      userId,
      status,
      limit = 50,
      skip = 0,
      sort = "-timestamp",
    } = req.query;

    const where = [];
    const binds = {};

    if (dateFrom || dateTo) {
      if (dateFrom) {
        where.push("log_timestamp >= :dateFrom");
        binds.dateFrom = new Date(dateFrom);
      }
      if (dateTo) {
        const endDate = new Date(dateTo);
        endDate.setHours(23, 59, 59, 999);
        where.push("log_timestamp <= :dateTo");
        binds.dateTo = endDate;
      }
    }

    if (role) {
      where.push("user_role = :role");
      binds.role = role;
    }

    if (action) {
      where.push("action = :action");
      binds.action = action;
    }

    if (userId) {
      const p = parsePositiveInt(userId);
      if (!p.ok) return res.status(400).json({ message: "Invalid userId" });
      where.push("user_id = :userId");
      binds.userId = p.value;
    }

    if (status) {
      where.push("status = :status");
      binds.status = status;
    }

    const limitNum = parseInt(limit, 10);
    const skipNum = parseInt(skip, 10);

    if (isNaN(limitNum) || limitNum < 1 || limitNum > 1000) {
      return res.status(400).json({
        message: "Invalid limit. Must be between 1 and 1000",
      });
    }

    if (isNaN(skipNum) || skipNum < 0) {
      return res.status(400).json({
        message: "Invalid skip. Must be >= 0",
      });
    }

    let sortField = "log_timestamp";
    let sortDir = "DESC";
    if (sort) {
      const field = sort.startsWith("-") ? sort.slice(1) : sort;
      sortDir = sort.startsWith("-") ? "DESC" : "ASC";
      if (field === "timestamp") sortField = "log_timestamp";
      else sortField = field;
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const dataSql = `
      SELECT *
      FROM audit_logs
      ${whereSql}
      ORDER BY ${sortField} ${sortDir}
      OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY
    `;

    const data = await execute(dataSql, {
      ...binds,
      offset: skipNum,
      limit: limitNum,
    });

    const transformedLogs = (data.rows || []).map((row) => {
      const mapped = mapAudit(row);
      return {
        ...mapped,
        createdAt: mapped.timestamp,
      };
    });

    res.json(transformedLogs);
  } catch (e) {
    next(e);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: "Invalid id" });

    const r = await execute(`SELECT * FROM audit_logs WHERE id = :id`, {
      id: p.value,
    });
    const log = mapAudit(r.rows && r.rows[0]);
    if (!log) return res.status(404).json({ message: "Not found" });

    res.json({
      ...log,
      createdAt: log.timestamp,
    });
  } catch (e) {
    next(e);
  }
};
