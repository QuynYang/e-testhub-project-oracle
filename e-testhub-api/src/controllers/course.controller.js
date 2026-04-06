const oracledb = require("oracledb");
const { execute, transaction } = require("../db/oracle");
const { parsePositiveInt, parsePositiveIntList } = require("../utils/ids");

function mapCourseRow(row) {
  if (!row) return null;
  return {
    _id: row.id,
    courseCode: row.course_code,
    courseName: row.course_name,
    startYear: row.start_year,
    endYear: row.end_year,
    createdAt: row.created_at,
  };
}

async function fetchCourse(id) {
  const r = await execute(
    `SELECT id, course_code, course_name, start_year, end_year, created_at
     FROM courses WHERE id = :id`,
    { id }
  );
  const base = mapCourseRow(r.rows && r.rows[0]);
  if (!base) return null;

  const cls = await execute(
    `SELECT class_id FROM class_courses WHERE course_id = :id ORDER BY class_id`,
    { id }
  );
  base.classes = (cls.rows || []).map((x) => x.class_id);
  return base;
}

exports.list = async (req, res, next) => {
  try {
    const r = await execute(
      `SELECT id FROM courses ORDER BY id`
    );
    const out = [];
    for (const row of r.rows || []) {
      out.push(await fetchCourse(row.id));
    }
    res.json(out);
  } catch (e) {
    next(e);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const doc = await fetchCourse(p.value);
    if (!doc) return res.status(404).json({ message: "Not found" });
    res.json(doc);
  } catch (e) {
    next(e);
  }
};

exports.create = async (req, res, next) => {
  try {
    const b = req.body || {};
    const courseCode = String(b.courseCode ?? b.course_code ?? "").trim();
    const courseName = String(b.courseName ?? b.course_name ?? "").trim();
    const startYear = parseInt(String(b.startYear ?? b.start_year ?? ""), 10);
    const endYear = parseInt(String(b.endYear ?? b.end_year ?? ""), 10);
    const { classes } = b;

    if (!courseCode || !courseName || !Number.isFinite(startYear) || !Number.isFinite(endYear)) {
      return res.status(400).json({
        message: "Thiếu các trường bắt buộc",
        error: "Vui lòng điền đầy đủ: courseCode, courseName, startYear, endYear",
      });
    }

    if (startYear >= endYear) {
      return res.status(400).json({
        message: "Năm bắt đầu phải nhỏ hơn năm kết thúc",
        error: "startYear phải nhỏ hơn endYear",
      });
    }

    const dup = await execute(
      `SELECT id FROM courses WHERE course_code = :courseCode`,
      { courseCode }
    );
    if (dup.rows && dup.rows.length) {
      return res.status(409).json({
        message: "Mã khóa học đã tồn tại",
        error: "courseCode này đã được sử dụng. Vui lòng chọn mã khác",
      });
    }

    let classIds = [];
    if (classes !== undefined) {
      const plist = parsePositiveIntList(classes);
      if (!plist.ok) return res.status(400).json({ message: "Invalid class id" });
      classIds = plist.value;
    }

    const newId = { id: 0 };
    await transaction(async (conn) => {
      const ins = await conn.execute(
        `INSERT INTO courses (course_code, course_name, start_year, end_year)
         VALUES (:course_code, :course_name, :start_year, :end_year)
         RETURNING id INTO :out_id`,
        {
          course_code: courseCode,
          course_name: courseName,
          start_year: Math.floor(startYear),
          end_year: Math.floor(endYear),
          out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      newId.id = Number(ins.outBinds.out_id);

      for (const cid of classIds) {
        await conn.execute(
          `INSERT INTO class_courses (class_id, course_id) VALUES (:cid, :course_id)`,
          { cid, course_id: newId.id }
        );
      }
    });

    const created = await fetchCourse(newId.id);
    res.status(201).json(created);
  } catch (e) {
    next(e);
  }
};

exports.update = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });

    const { courseCode, courseName, startYear, endYear, classes } = req.body;

    if (startYear != null && endYear != null && Number(startYear) >= Number(endYear)) {
      return res.status(400).json({
        message: "Năm bắt đầu phải nhỏ hơn năm kết thúc",
        error: "startYear phải nhỏ hơn endYear",
      });
    }

    if (courseCode) {
      const dup = await execute(
        `SELECT id FROM courses WHERE course_code = :courseCode AND id <> :id`,
        { courseCode, id: p.value }
      );
      if (dup.rows && dup.rows.length) {
        return res.status(409).json({
          message: "Mã khóa học đã tồn tại",
          error: "courseCode này đã được sử dụng. Vui lòng chọn mã khác",
        });
      }
    }

    let classIds;
    if (classes !== undefined) {
      const plist = parsePositiveIntList(classes);
      if (!plist.ok) return res.status(400).json({ message: "Invalid class id" });
      classIds = plist.value;
    }

    await transaction(async (conn) => {
      const fields = [];
      const binds = { id: p.value };
      if (courseCode !== undefined) {
        fields.push("course_code = :course_code");
        binds.course_code = courseCode;
      }
      if (courseName !== undefined) {
        fields.push("course_name = :course_name");
        binds.course_name = courseName;
      }
      if (startYear !== undefined) {
        const sy = parseInt(String(startYear), 10);
        if (Number.isFinite(sy)) {
          fields.push("start_year = :start_year");
          binds.start_year = Math.floor(sy);
        }
      }
      if (endYear !== undefined) {
        const ey = parseInt(String(endYear), 10);
        if (Number.isFinite(ey)) {
          fields.push("end_year = :end_year");
          binds.end_year = Math.floor(ey);
        }
      }
      if (fields.length) {
        await conn.execute(
          `UPDATE courses SET ${fields.join(", ")} WHERE id = :id`,
          binds
        );
      }

      if (classIds) {
        await conn.execute(`DELETE FROM class_courses WHERE course_id = :id`, {
          id: p.value,
        });
        for (const cid of classIds) {
          await conn.execute(
            `INSERT INTO class_courses (class_id, course_id) VALUES (:cid, :course_id)`,
            { cid, course_id: p.value }
          );
        }
      }
    });

    const updated = await fetchCourse(p.value);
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
    const del = await execute(`DELETE FROM courses WHERE id = :id`, { id: p.value });
    if (!del.rowsAffected) return res.status(404).json({ message: "Not found" });
    res.json({ deleted: true });
  } catch (e) {
    next(e);
  }
};
