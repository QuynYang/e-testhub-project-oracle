const oracledb = require("oracledb");
const { execute, transaction } = require("../db/oracle");
const { parsePositiveInt, parsePositiveIntList } = require("../utils/ids");

async function fetchClass(id) {
  // Thay đổi: Dùng LEFT JOIN để lấy luôn tên Giáo viên và tên Khóa học
  const r = await execute(
    `SELECT c.id, c.class_code, c.name, c.teacher_id, c.course_id, c.academic_year, c.created_at,
            u.first_name, u.last_name, u.email,
            co.course_code AS c_code, co.course_name
     FROM classes c
     LEFT JOIN users u ON c.teacher_id = u.id
     LEFT JOIN courses co ON c.course_id = co.id
     WHERE c.id = :id`,
    { id }
  );
  
  const row = r.rows && r.rows[0];
  if (!row) return null;

  const [studentsRes, coursesRes, questionsRes] = await Promise.all([
    execute(`SELECT user_id AS student_id FROM user_classes WHERE class_id = :id`, { id }),
    execute(`SELECT course_id FROM class_courses WHERE class_id = :id`, { id }),
    execute(`SELECT question_id FROM class_questions WHERE class_id = :id`, { id }),
  ]);

  return {
    _id: row.id,
    name: row.name,
    classCode: row.class_code,
    
    // MÔ PHỎNG POPULATE FULL CHO GIÁO VIÊN
    teacherId: row.teacher_id ? { 
      _id: row.teacher_id,
      firstName: row.first_name,
      lastName: row.last_name,
      fullName: `${row.first_name || ""} ${row.last_name || ""}`.trim(),
      email: row.email
    } : null, 
    
    // MÔ PHỎNG POPULATE FULL CHO KHÓA HỌC
    courseId: row.course_id ? { 
      _id: row.course_id,
      courseCode: row.c_code,
      courseName: row.course_name
    } : null,
    
    academicYear: row.academic_year,
    createdAt: row.created_at,
    students: (studentsRes.rows || []).map((x) => x.student_id),
    courses: (coursesRes.rows || []).map((x) => x.course_id),
    questions: (questionsRes.rows || []).map((x) => x.question_id),
  };
}

exports.list = async (req, res, next) => {
  try {
    const r = await execute(`SELECT id FROM classes ORDER BY id`);
    const out = [];
    for (const row of r.rows || []) out.push(await fetchClass(row.id));
    res.json(out);
  } catch (e) {
    next(e);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const doc = await fetchClass(p.value);
    if (!doc) return res.status(404).json({ message: "Not found" });
    res.json(doc);
  } catch (e) {
    next(e);
  }
};

exports.create = async (req, res, next) => {
  try {
    const b = req.body || {};
    const name = String(b.name ?? b.className ?? "").trim();
    const classCode = String(b.classCode ?? b.class_code ?? "").trim();
    const teacherId = b.teacherId ?? b.teacher_id;
    const students = b.students;
    const courses = b.courses;
    const academicYear = String(b.academicYear ?? b.academic_year ?? "").trim();
    const courseId = b.courseId ?? b.course_id;
    const questions = b.questions;

    if (!name || !courseId || !classCode || !teacherId || !academicYear)
      return res.status(400).json({ message: "Missing required fields" });

    const tp = parsePositiveInt(teacherId);
    const cp = parsePositiveInt(courseId);
    if (!tp.ok) return res.status(400).json({ message: "Invalid teacher id" });
    if (!cp.ok) return res.status(400).json({ message: "Invalid course id" });

    let studentIds = [];
    if (students !== undefined) {
      if (!Array.isArray(students)) return res.status(400).json({ message: "Students must be an array of user ids" });
      const plist = parsePositiveIntList(students);
      if (!plist.ok) return res.status(400).json({ message: "Invalid student id" });
      studentIds = plist.value;
    }

    let courseIds = [];
    if (courses !== undefined) {
      const plist = parsePositiveIntList(Array.isArray(courses) ? courses : [courses]);
      if (!plist.ok) return res.status(400).json({ message: "Invalid course id in courses" });
      courseIds = plist.value;
    } else {
      courseIds = [cp.value];
    }

    let questionIds = [];
    if (questions !== undefined) {
      const plist = parsePositiveIntList(Array.isArray(questions) ? questions : [questions]);
      if (!plist.ok) return res.status(400).json({ message: "Invalid question id" });
      questionIds = plist.value;
    }

    const newId = { id: 0 };
    await transaction(async (conn) => {
      const dup = await conn.execute(
        `SELECT id FROM classes WHERE UPPER(class_code) = UPPER(:class_code)`,
        { class_code: String(classCode).trim() }
      );
      if ((dup.rows || []).length > 0) {
        const err = new Error(`Mã lớp "${classCode}" đã tồn tại. Vui lòng chọn mã khác.`);
        err.status = 409;
        throw err;
      }

      const ins = await conn.execute(
        `INSERT INTO classes (class_code, name, teacher_id, course_id, academic_year)
         VALUES (:class_code, :name, :teacher_id, :course_id, :academic_year)
         RETURNING id INTO :out_id`,
        {
          class_code: String(classCode).toUpperCase(),
          name: String(name).trim(),
          teacher_id: tp.value,
          course_id: cp.value,
          academic_year: academicYear,
          out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      newId.id = Number(ins.outBinds.out_id);

      const courseSet = new Set([cp.value, ...courseIds]);
      for (const cid of courseSet) {
        await conn.execute(
          `INSERT INTO class_courses (class_id, course_id) VALUES (:class_id, :course_id)`,
          { class_id: newId.id, course_id: cid }
        );
      }

      for (const sid of studentIds) {
        await conn.execute(
          `MERGE INTO user_classes uc
           USING (SELECT :p_user_id AS user_id, :p_class_id AS class_id FROM dual) s
           ON (uc.user_id = s.user_id AND uc.class_id = s.class_id)
           WHEN NOT MATCHED THEN
             INSERT (user_id, class_id) VALUES (s.user_id, s.class_id)`,
          { p_user_id: sid, p_class_id: newId.id }
        );
      }

      for (const qid of questionIds) {
        await conn.execute(
          `INSERT INTO class_questions (class_id, question_id) VALUES (:class_id, :question_id)`,
          { class_id: newId.id, question_id: qid }
        );
      }
    });

    const created = await fetchClass(newId.id);
    res.status(201).json(created);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    if (e.errorNum === 1 || (typeof e.message === "string" && e.message.includes("ORA-00001"))) {
      return res.status(409).json({ message: "Dữ liệu bị trùng (ORA-00001): thử mã lớp khác. Nếu mã chưa dùng mà vẫn lỗi, đồng bộ SEQUENCE seq_classes_id với MAX(id) của bảng classes trên Oracle." });
    }
    next(e);
  }
};

exports.update = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });

    const { name, classCode, teacherId, students, courses, academicYear, courseId, questions } = req.body;

    const existing = await execute(`SELECT id FROM classes WHERE id = :id`, { id: p.value });
    if (!existing.rows || !existing.rows.length) return res.status(404).json({ message: "Not found" });

    await transaction(async (conn) => {
      const fields = [];
      const binds = { id: p.value };
      if (name !== undefined) { fields.push("name = :name"); binds.name = name; }
      if (classCode !== undefined) {
        const dupUpd = await conn.execute(
          `SELECT id FROM classes WHERE UPPER(class_code) = UPPER(:class_code) AND id <> :id`,
          { class_code: String(classCode).trim(), id: p.value }
        );
        if ((dupUpd.rows || []).length > 0) {
          const err = new Error(`Mã lớp "${classCode}" đã tồn tại. Vui lòng chọn mã khác.`);
          err.status = 409;
          throw err;
        }
        fields.push("class_code = :class_code"); binds.class_code = String(classCode).toUpperCase();
      }
      if (teacherId !== undefined) {
        const tp = parsePositiveInt(teacherId);
        if (!tp.ok) throw Object.assign(new Error("Invalid teacher id"), { status: 400 });
        fields.push("teacher_id = :teacher_id"); binds.teacher_id = tp.value;
      }
      if (academicYear !== undefined) { fields.push("academic_year = :academic_year"); binds.academic_year = academicYear; }
      if (courseId !== undefined) {
        const cp = parsePositiveInt(courseId);
        if (!cp.ok) throw Object.assign(new Error("Invalid course id"), { status: 400 });
        fields.push("course_id = :course_id"); binds.course_id = cp.value;
      }
      if (fields.length) {
        await conn.execute(`UPDATE classes SET ${fields.join(", ")} WHERE id = :id`, binds);
      }

      if (courses !== undefined) {
        const plist = parsePositiveIntList(Array.isArray(courses) ? courses : [courses]);
        if (!plist.ok) throw Object.assign(new Error("Invalid course id"), { status: 400 });
        await conn.execute(`DELETE FROM class_courses WHERE class_id = :id`, { id: p.value });
        for (const cid of plist.value) {
          await conn.execute(
            `INSERT INTO class_courses (class_id, course_id) VALUES (:class_id, :course_id)`,
            { class_id: p.value, course_id: cid }
          );
        }
      }

      if (questions !== undefined) {
        const plist = parsePositiveIntList(Array.isArray(questions) ? questions : [questions]);
        if (!plist.ok) throw Object.assign(new Error("Invalid question id"), { status: 400 });
        await conn.execute(`DELETE FROM class_questions WHERE class_id = :id`, { id: p.value });
        for (const qid of plist.value) {
          await conn.execute(
            `INSERT INTO class_questions (class_id, question_id) VALUES (:class_id, :question_id)`,
            { class_id: p.value, question_id: qid }
          );
        }
      }

      if (students !== undefined) {
        if (!Array.isArray(students)) throw Object.assign(new Error("Students must be an array"), { status: 400 });
        const plist = parsePositiveIntList(students);
        if (!plist.ok) throw Object.assign(new Error("Invalid student id"), { status: 400 });

        const prevRows = await conn.execute(`SELECT user_id AS student_id FROM user_classes WHERE class_id = :id`, { id: p.value });
        const prev = new Set((prevRows.rows || []).map((r) => Number(r.student_id)));
        const nextSet = new Set(plist.value);

        const toAdd = [...nextSet].filter((sid) => !prev.has(sid));
        const toRemove = [...prev].filter((sid) => !nextSet.has(sid));

        for (const sid of toRemove) {
          await conn.execute(
            `DELETE FROM user_classes WHERE user_id = :p_user_id AND class_id = :p_class_id`,
            { p_user_id: sid, p_class_id: p.value }
          );
        }
        for (const sid of toAdd) {
          await conn.execute(
            `MERGE INTO user_classes uc
             USING (SELECT :p_user_id AS user_id, :p_class_id AS class_id FROM dual) s
             ON (uc.user_id = s.user_id AND uc.class_id = s.class_id)
             WHEN NOT MATCHED THEN
               INSERT (user_id, class_id) VALUES (s.user_id, s.class_id)`,
            { p_user_id: sid, p_class_id: p.value }
          );
        }
      }
    });

    const updated = await fetchClass(p.value);
    res.json(updated);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    if (e.errorNum === 1 || (typeof e.message === "string" && e.message.includes("ORA-00001"))) {
      return res.status(409).json({ message: "Dữ liệu bị trùng (ORA-00001). Kiểm tra mã lớp hoặc đồng bộ sequence trên Oracle." });
    }
    next(e);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const del = await execute(`DELETE FROM classes WHERE id = :id`, { id: p.value });
    if (!del.rowsAffected) return res.status(404).json({ message: "Not found" });
    res.json({ deleted: true });
  } catch (e) {
    next(e);
  }
};