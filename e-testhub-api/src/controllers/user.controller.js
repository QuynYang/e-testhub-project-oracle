const bcrypt = require("bcryptjs");
const oracledb = require("oracledb");
const { execute, transaction } = require("../db/oracle");
const { parsePositiveInt, parsePositiveIntList } = require("../utils/ids");

function mapUserRow(row) {
  if (!row) return null;
  let info = row.info;
  if (typeof info === "string") {
    try { info = JSON.parse(info); } catch { }
  }
  return {
    _id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    fullName: `${row.first_name || ""} ${row.last_name || ""}`.trim(),
    role: row.role,
    isActive: Number(row.is_active) === 1,
    classId: row.primary_class_id,
    dateOfBirth: row.date_of_birth,
    avatar: row.avatar,
    personalInfo: row.personal_info,
    info,
    dbUsername: row.db_username,
  };
}

async function fetchUserDetail(id) {
  const u = await execute(
    `SELECT id, email, first_name, last_name, role, is_active, primary_class_id,
            date_of_birth, avatar, personal_info, info, db_username
     FROM users WHERE id = :id`,
    { id }
  );
  const base = u.rows && u.rows[0];
  if (!base) return null;

  // GIẢ LẬP POPULATE: Tự động join để lấy full thông tin Lớp học, Khóa học, Giáo viên
  const classRes = await execute(
    `SELECT c.id, c.class_code, c.name, c.teacher_id, c.course_id, c.academic_year, c.created_at,
            u.first_name, u.last_name, u.email,
            co.course_code AS c_code, co.course_name
     FROM classes c
     LEFT JOIN users u ON c.teacher_id = u.id
     LEFT JOIN courses co ON c.course_id = co.id
     WHERE c.teacher_id = :id
     UNION
     SELECT c.id, c.class_code, c.name, c.teacher_id, c.course_id, c.academic_year, c.created_at,
            u.first_name, u.last_name, u.email,
            co.course_code AS c_code, co.course_name
     FROM classes c
     JOIN user_classes uc ON c.id = uc.class_id
     LEFT JOIN users u ON c.teacher_id = u.id
     LEFT JOIN courses co ON c.course_id = co.id
     WHERE uc.user_id = :id`,
    { id }
  );
  
  const teachingRes = await execute(
    `SELECT subject_id FROM user_subjects WHERE user_id = :id ORDER BY subject_id`,
    { id }
  );

  const mapped = mapUserRow(base);

  // Ép kiểu mảng classIds thành Mảng Object để Frontend đọc được .name và .classCode
  mapped.classIds = (classRes.rows || []).map((r) => ({
    _id: r.id,
    name: r.name,
    classCode: r.class_code,
    academicYear: r.academic_year,
    createdAt: r.created_at,
    teacherId: r.teacher_id ? {
      _id: r.teacher_id,
      firstName: r.first_name,
      lastName: r.last_name,
      fullName: `${r.first_name || ""} ${r.last_name || ""}`.trim(),
      email: r.email
    } : null,
    courseId: r.course_id ? {
      _id: r.course_id,
      courseCode: r.c_code,
      courseName: r.course_name
    } : null
  }));
  
  if (mapped.classIds.length > 0 && !mapped.classId) {
      mapped.classId = mapped.classIds[0]._id;
  }
  
  mapped.teachingSubjects = (teachingRes.rows || []).map((r) => r.subject_id);
  return mapped;
}

exports.list = async (req, res, next) => {
  try {
    const r = await execute(
      `SELECT id, email, first_name, last_name, role, is_active, primary_class_id,
              date_of_birth, avatar, personal_info, info, db_username
       FROM users
       ORDER BY id`
    );
    const users = [];
    for (const row of r.rows || []) {
      users.push(await fetchUserDetail(row.id));
    }
    res.json(users);
  } catch (e) {
    next(e);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const doc = await fetchUserDetail(p.value);
    if (!doc) return res.status(404).json({ message: "Not found" });
    res.json(doc);
  } catch (e) {
    next(e);
  }
};

exports.create = async (req, res, next) => {
  try {
    const {
      email, password, firstName, lastName, fullName, role,
      classId, classIds, teachingSubjects, isActive, dbUsername,
    } = req.body;

    if (!email || !password) return res.status(400).json({ message: "Thiếu email hoặc mật khẩu" });
    if (!firstName && !lastName && !fullName) return res.status(400).json({ message: "Thiếu thông tin họ và tên" });
    if (!role) return res.status(400).json({ message: "Thiếu vai trò" });

    let fn = String(firstName ?? "").trim();
    let ln = String(lastName ?? "").trim();
    if (!fn && !ln && fullName) {
      const parts = String(fullName).trim().split(/\s+/);
      ln = parts.length ? parts.pop() : "";
      fn = parts.length ? parts.join(" ") : ln;
    }
    if (!fn || !ln) return res.status(400).json({ message: "Thiếu họ hoặc tên (firstName / lastName)" });

    const dup = await execute(`SELECT id FROM users WHERE LOWER(email) = LOWER(:email)`, { email });
    if (dup.rows && dup.rows.length) return res.status(409).json({ message: "Email đã tồn tại" });

    let normalizedClassIds;
    if (classIds !== undefined) {
      normalizedClassIds = Array.isArray(classIds) ? classIds : [classIds];
    } else if (classId) {
      normalizedClassIds = [classId];
    }

    if (normalizedClassIds) {
      // FIX: Trích xuất _id nếu Frontend gửi Object lên
      normalizedClassIds = normalizedClassIds.map(c => (typeof c === 'object' && c !== null) ? c._id : c);
      const plist = parsePositiveIntList(normalizedClassIds);
      if (!plist.ok) return res.status(400).json({ message: "Invalid class id" });
      normalizedClassIds = plist.value;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const isActiveNum = isActive === undefined || isActive === null ? 1 : isActive ? 1 : 0;
    const primaryClassId = normalizedClassIds && normalizedClassIds.length ? normalizedClassIds[0] : null;

    const newId = { id: 0 };
    const roleStr = String(role).trim();

    await transaction(async (conn) => {
      const ins = await conn.execute(
        `INSERT INTO users (
            email, password, first_name, last_name, role, is_active, primary_class_id, db_username
          ) VALUES (
            :email, :password, :first_name, :last_name, :role, :is_active, :primary_class_id, :db_username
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
          db_username: dbUsername != null && String(dbUsername).trim() !== "" ? String(dbUsername).trim() : null,
          out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      newId.id = Number(ins.outBinds.out_id);

      if (normalizedClassIds && normalizedClassIds.length && roleStr === 'student') {
        for (const cid of normalizedClassIds) {
          await conn.execute(
            `MERGE INTO user_classes uc
             USING (SELECT :uid AS user_id, :cid AS class_id FROM dual) s
             ON (uc.user_id = s.user_id AND uc.class_id = s.class_id)
             WHEN NOT MATCHED THEN
               INSERT (user_id, class_id) VALUES (s.user_id, s.class_id)`,
            { uid: newId.id, cid }
          );
        }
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

    const created = await fetchUserDetail(newId.id);
    res.status(201).json(created);
  } catch (e) {
    next(e);
  }
};

exports.update = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });

    const {
      firstName, lastName, email, role, password, classId, classIds,
      teachingSubjects, avatar, info, isActive, dbUsername,
    } = req.body;

    const existing = await execute(`SELECT id, role FROM users WHERE id = :id`, { id: p.value });
    const ex = existing.rows && existing.rows[0];
    if (!ex) return res.status(404).json({ message: "Not found" });

    let normalizedClassIds;
    if (classIds !== undefined) {
      normalizedClassIds = Array.isArray(classIds) ? classIds : [classIds];
    } else if (classId !== undefined) {
      normalizedClassIds = classId ? [classId] : [];
    }

    if (normalizedClassIds) {
      // FIX: Trích xuất _id nếu Frontend gửi Object lên
      normalizedClassIds = normalizedClassIds.map(c => (typeof c === 'object' && c !== null) ? c._id : c);
      const plist = parsePositiveIntList(normalizedClassIds);
      if (!plist.ok) return res.status(400).json({ message: "Invalid class id" });
      normalizedClassIds = plist.value;
    }

    const passwordHash = password !== undefined && password !== null && password !== ""
        ? await bcrypt.hash(password, 10) : null;

    const existingRole = role !== undefined ? role : ex.role;

    await transaction(async (conn) => {
      const fields = [];
      const binds = { id: p.value };

      if (firstName !== undefined) { fields.push("first_name = :first_name"); binds.first_name = firstName; }
      if (lastName !== undefined) { fields.push("last_name = :last_name"); binds.last_name = lastName; }
      if (email !== undefined) { fields.push("email = :email"); binds.email = email; }
      if (role !== undefined) { fields.push("role = :role"); binds.role = role; }
      if (isActive !== undefined) { fields.push("is_active = :is_active"); binds.is_active = isActive ? 1 : 0; }
      if (avatar !== undefined) { fields.push("avatar = :avatar"); binds.avatar = avatar; }
      if (info !== undefined) {
        fields.push("info = :info");
        binds.info = info === null || info === undefined ? null : typeof info === "string" ? info : JSON.stringify(info);
      }
      if (dbUsername !== undefined) { fields.push("db_username = :db_username"); binds.db_username = dbUsername; }
      if (passwordHash) { fields.push("password = :password"); binds.password = passwordHash; }
      if (normalizedClassIds) {
        fields.push("primary_class_id = :primary_class_id");
        binds.primary_class_id = normalizedClassIds.length > 0 ? normalizedClassIds[0] : null;
      }

      if (fields.length) {
        await conn.execute(`UPDATE users SET ${fields.join(", ")} WHERE id = :id`, binds);
      }

      if (normalizedClassIds && existingRole === 'student') {
        const prevRows = await conn.execute(`SELECT class_id FROM user_classes WHERE user_id = :id`, { id: p.value });
        const prev = new Set((prevRows.rows || []).map((r) => Number(r.class_id)));
        const nextSet = new Set(normalizedClassIds.map(Number));

        const toAdd = [...nextSet].filter((cid) => !prev.has(cid));
        const toRemove = [...prev].filter((cid) => !nextSet.has(cid));

        for (const cid of toRemove) {
          await conn.execute(`DELETE FROM user_classes WHERE user_id = :uid AND class_id = :cid`, { uid: p.value, cid });
        }
        for (const cid of toAdd) {
          await conn.execute(`INSERT INTO user_classes (user_id, class_id) VALUES (:uid, :cid)`, { uid: p.value, cid });
        }
      }

      if (teachingSubjects !== undefined) {
        await conn.execute(`DELETE FROM user_subjects WHERE user_id = :id`, { id: p.value });
        if (Array.isArray(teachingSubjects) && teachingSubjects.length) {
          for (const sid of teachingSubjects) {
            await conn.execute(`INSERT INTO user_subjects (user_id, subject_id) VALUES (:uid, :sid)`, { uid: p.value, sid: Number(sid) });
          }
        }
      }
    });

    const updated = await fetchUserDetail(p.value);
    if (!updated) return res.status(404).json({ message: "Not found" });
    res.json(updated);
  } catch (e) {
    next(e);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });

    const del = await execute(`DELETE FROM users WHERE id = :id`, { id: p.value });
    if (!del.rowsAffected) return res.status(404).json({ message: "Not found" });
    res.json({ deleted: true });
  } catch (e) {
    next(e);
  }
};

exports.getStatistics = async (req, res, next) => {
  try {
    const byRole = await execute(`SELECT role, COUNT(*) AS cnt FROM users GROUP BY role`);
    const totalRow = await execute(`SELECT COUNT(*) AS cnt FROM users`);
    const activeRow = await execute(`SELECT COUNT(*) AS cnt FROM users WHERE is_active = 1`);

    res.json({
      byRole: (byRole.rows || []).map((r) => ({ _id: r.role, count: r.cnt })),
      total: totalRow.rows[0].cnt,
      active: activeRow.rows[0].cnt,
    });
  } catch (e) {
    next(e);
  }
};