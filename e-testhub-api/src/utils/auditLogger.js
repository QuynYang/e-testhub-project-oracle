const { execute } = require("../db/oracle");
const { parsePositiveInt } = require("./ids");

/**
 * Helper function to get client IP address from request
 */
const getClientIp = (req) => {
  return (
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.headers["x-real-ip"] ||
    req.connection?.remoteAddress ||
    req.socket?.remoteAddress ||
    req.ip ||
    "unknown"
  );
};

/**
 * Helper function to get user agent from request
 */
const getUserAgent = (req) => {
  return req.headers["user-agent"] || "unknown";
};

const createAuditLog = async ({
  req,
  action,
  description,
  status = "success",
  metadata = {},
  requestBody,
  responseStatus,
  errorMessage,
  userId,
  userEmail,
  userRole,
}) => {
  try {
    let finalUserId = userId;
    let finalUserEmail = userEmail;
    let finalUserRole = userRole;

    if (req && req.user) {
      finalUserId = finalUserId || req.user.sub || req.user.id;
      finalUserRole = finalUserRole || req.user.role;
      if (!finalUserEmail && req.user.email) finalUserEmail = req.user.email;
    }

    const uidNum =
      finalUserId === undefined || finalUserId === null || finalUserId === ""
        ? null
        : Number(finalUserId);

    if (!Number.isFinite(uidNum)) {
      // Audit log requires a user_id in Oracle schema; skip if we can't resolve it.
      return;
    }

    const ipAddress = req ? getClientIp(req) : "unknown";
    const userAgent = req ? getUserAgent(req) : "unknown";
    const method = req ? req.method : undefined;
    const endpoint = req ? req.originalUrl || req.path : undefined;

    const safeStringify = (v) => {
      try {
        return JSON.stringify(v);
      } catch {
        return "[unserializable]";
      }
    };

    const metadataStr =
      metadata && Object.keys(metadata).length ? safeStringify(metadata) : null;
    const requestBodyStr =
      requestBody === undefined
        ? null
        : typeof requestBody === "string"
          ? requestBody
          : safeStringify(requestBody);

    // Fire-and-forget: do not block request path
    execute(
      `INSERT INTO audit_logs (
          user_id, user_email, user_role, action, description,
          ip_address, status, user_agent, req_method, endpoint,
          request_body, response_status, error_message, metadata
        ) VALUES (
          :user_id, :user_email, :user_role, :action, :description,
          :ip_address, :status, :user_agent, :req_method, :endpoint,
          :request_body, :response_status, :error_message, :metadata
        )`,
      {
        user_id: uidNum,
        user_email: finalUserEmail || "unknown",
        user_role: finalUserRole || "unknown",
        action,
        description,
        ip_address: ipAddress,
        status,
        user_agent: userAgent,
        req_method: method,
        endpoint,
        request_body: requestBodyStr,
        response_status: responseStatus ?? null,
        error_message: errorMessage ?? null,
        metadata: metadataStr,
      }
    ).catch((err) => {
      console.error("Error creating audit log:", err);
    });
  } catch (error) {
    console.error("Error in createAuditLog:", error);
  }
};

module.exports = {
  createAuditLog,
  getClientIp,
  getUserAgent,
};
