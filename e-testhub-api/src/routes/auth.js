const router = require("express").Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const oracledb = require("oracledb");
const { execute, transaction, withDedicatedConnection } = require("../db/oracle");
const { authenticate } = require("../middlewares/auth");
const { rememberStudentOraclePassword } = require("../services/studentOracleSession");
const { isStudentRole } = require("../db/studentContext");

function mapUserRowFromOracle(row) {
  if (!row) return null;
  const pick = (a, b) => (a !== undefined && a !== null ? a : b);
  return {
    id: pick(row.id, row.ID),
    email: pick(row.email, row.EMAIL),
    password: pick(row.password, row.PASSWORD),
    first_name: pick(row.first_name, row.FIRST_NAME),
    last_name: pick(row.last_name, row.LAST_NAME),
    role: pick(row.role, row.ROLE),
    is_active: pick(row.is_active, row.IS_ACTIVE),
    db_username: pick(row.db_username, row.DB_USERNAME),
  };
}

async function verifyPassword(plain, stored) {
  if (stored === undefined || stored === null || stored === "") {
    return false;
  }
  const s = String(stored);
  if (s.startsWith("$2a$") || s.startsWith("$2b$") || s.startsWith("$2y$")) {
    return bcrypt.compare(plain, s);
  }
  return plain === s;
}

// Route khôi phục phiên đăng nhập (F5 trang)
router.get("/me", authenticate, async (req, res, next) => {
  try {
    const found = await execute(
      `SELECT id, email, first_name, last_name, role, is_active 
       FROM users WHERE id = :id`,
      { id: req.user.sub }
    );
    const user = mapUserRowFromOracle(found.rows && found.rows[0]);
    if (!user) return res.status(404).json({ message: "User không tồn tại" });

    return res.json({
      _id: user.id,
      email: user.email,
      role: user.role,
      firstName: user.first_name,
      lastName: user.last_name,
      fullName: `${user.first_name || ""} ${user.last_name || ""}`.trim()
    });
  } catch (err) {
    next(err);
  }
});

// Register user
router.post("/register", async (req, res, next) => {
  try {
    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({
        message: "Dữ liệu không hợp lệ",
        error: "JSON không hợp lệ hoặc thiếu dữ liệu. Vui lòng kiểm tra lại định dạng JSON",
      });
    }

    const {
      email,
      password,
      firstName,
      lastName,
      role,
      classId,
      classIds,
      teachingSubjects,
      isActive,
    } = req.body;

    const missingFields = [];
    if (!email) missingFields.push("email");
    if (!password) missingFields.push("password");
    if (!role) missingFields.push("role");
    if (!firstName) missingFields.push("firstName");
    if (!lastName) missingFields.push("lastName");

    if (missingFields.length > 0) {
      return res.status(400).json({
        message: "Thiếu các trường bắt buộc",
        error: `Vui lòng điền đầy đủ các trường: ${missingFields.join(", ")}`,
        missingFields: missingFields,
      });
    }

    const dup = await execute(
      `SELECT id FROM users WHERE LOWER(email) = LOWER(:email)`,
      { email }
    );
    if (dup.rows && dup.rows.length) {
      return res.status(409).json({
        message: "Email đã tồn tại",
        error: "Email này đã được sử dụng. Vui lòng chọn email khác",
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const isActiveNum = isActive === undefined || isActive === null ? 1 : isActive ? 1 : 0;

    let primaryClassId = null;
    if (classIds !== undefined) {
      const list = Array.isArray(classIds) ? classIds : [classIds];
      primaryClassId = list.length ? Number(list[0]) : null;
    } else if (classId !== undefined && classId !== null && classId !== "") {
      primaryClassId = Number(classId);
    }
    if (primaryClassId !== null && Number.isNaN(primaryClassId)) {
      primaryClassId = null;
    }

    const fn = String(firstName ?? "").trim();
    const ln = String(lastName ?? "").trim();
    const roleStr = String(role ?? "").trim();

    const newId = { id: 0 };
    await transaction(async (conn) => {
      const ins = await conn.execute(
        `INSERT INTO users (
            email, password, first_name, last_name, role, is_active, primary_class_id
          ) VALUES (
            :email, :password, :first_name, :last_name, :role, :is_active, :primary_class_id
          )
          RETURNING id INTO :out_id`,
        {
          email: String(email).trim(),
          password: passwordHash,
          first_name: fn,
          last_name: ln,
          role: roleStr,
          is_active: isActiveNum,
          primary_class_id: primaryClassId,
          out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      newId.id = Number(ins.outBinds.out_id);

      const classList = classIds !== undefined ? (Array.isArray(classIds) ? classIds : [classIds])
          : classId !== undefined && classId !== null && classId !== "" ? [classId] : [];

      for (const cid of classList) {
        await conn.execute(
          `INSERT INTO user_classes (user_id, class_id) VALUES (:uid, :cid)`,
          { uid: newId.id, cid: Number(cid) }
        );
      }

      if (Array.isArray(teachingSubjects) && teachingSubjects.length) {
        for (const sid of teachingSubjects) {
          await conn.execute(
            `INSERT INTO user_subjects (user_id, subject_id) VALUES (:uid, :sid)`,
            { uid: newId.id, sid: Number(sid) }
          );
        }
      }
    });

    return res.status(201).json({
      _id: newId.id,
      email,
      role: roleStr,
      firstName: fn,
      lastName: ln,
      fullName: `${fn || ""} ${ln || ""}`.trim(),
      isActive: Boolean(isActiveNum),
    });
  } catch (err) {
    next(err);
  }
});

// Login
router.post("/login", async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: "Thiếu thông tin đăng nhập" });
    }

    const found = await execute(
      `SELECT id, email, password, first_name, last_name, role, is_active, db_username
       FROM users WHERE LOWER(email) = LOWER(:email)`,
      { email }
    );
    const user = mapUserRowFromOracle(found.rows && found.rows[0]);

    if (!user || Number(user.is_active) === 0) {
      return res.status(401).json({ message: "Tài khoản không hợp lệ hoặc bị khóa" });
    }

    // Dùng hàm tự viết để tương thích cả tài khoản test (Plain) và tài khoản thật (Bcrypt)
    const ok = await verifyPassword(password, user.password); 
    if (!ok) return res.status(401).json({ message: "Mật khẩu không đúng" });

    let dbUsername;
    if (isStudentRole(user.role)) {
      const raw = user.db_username != null ? String(user.db_username).trim() : "";
      if (!raw) {
        return res.status(403).json({
          message: "Tài khoản sinh viên chưa gán db_username (user Oracle). Liên hệ quản trị.",
        });
      }
      dbUsername = raw;
      const skipVerify = String(process.env.ORACLE_SKIP_STUDENT_CONN_VERIFY || "").toLowerCase() === "1";
      if (!skipVerify) {
        try {
          await withDedicatedConnection(dbUsername, password, async (conn) => {
            await conn.execute("SELECT 1 FROM dual");
          });
        } catch (e) {
          console.warn("[login] Oracle student connection failed:", e.message || e);
          return res.status(401).json({
            message:
              "Không đăng nhập được Oracle bằng user sinh viên. Dùng cùng mật khẩu với user Oracle (CREATE USER ... IDENTIFIED BY ...) hoặc kiểm tra db_username.",
          });
        }
      }
      rememberStudentOraclePassword(user.id, password);
    }

    const token = jwt.sign(
      { sub: user.id, role: user.role, dbUsername: dbUsername || undefined },
      process.env.JWT_SECRET,
      { expiresIn: "12h" }
    );

    return res.json({
      token,
      user: {
        _id: user.id,
        email: user.email,
        role: user.role,
        firstName: user.first_name,
        lastName: user.last_name,
        fullName: `${user.first_name || ""} ${user.last_name || ""}`.trim()
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;