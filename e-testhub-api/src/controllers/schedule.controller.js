const oracledb = require("oracledb");
const { execute } = require("../db/oracle");
const { parsePositiveInt } = require("../utils/ids");

function mapSchedule(row) {
  if (!row) return null;
  return {
    _id: row.id,
    examId: row.exam_id,
    classId: row.class_id,
    startTime: row.start_time,
    endTime: row.end_time,
    isClosed: Number(row.is_closed) === 1,
    createdAt: row.created_at,
  };
}

exports.list = async (req, res, next) => {
  try {
    const r = await execute(
      `SELECT id, exam_id, class_id, start_time, end_time, is_closed, created_at
       FROM exam_schedules
       ORDER BY id`
    );
    res.json((r.rows || []).map(mapSchedule));
  } catch (e) {
    next(e);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const r = await execute(
      `SELECT id, exam_id, class_id, start_time, end_time, is_closed, created_at
       FROM exam_schedules WHERE id = :id`,
      { id: p.value }
    );
    const doc = mapSchedule(r.rows && r.rows[0]);
    if (!doc) return res.status(404).json({ message: "Not found" });
    res.json(doc);
  } catch (e) {
    next(e);
  }
};

exports.create = async (req, res, next) => {
  try {
    const { examId, classId, startTime, endTime, isClosed } = req.body;
    if (!examId || !classId || !startTime || !endTime)
      return res.status(400).json({ message: "Missing fields" });
    if (new Date(endTime) <= new Date(startTime))
      return res.status(400).json({ message: "endTime must be after startTime" });

    const ins = await execute(
      `INSERT INTO exam_schedules (exam_id, class_id, start_time, end_time, is_closed)
       VALUES (:exam_id, :class_id, :start_time, :end_time, :is_closed)
       RETURNING id INTO :out_id`,
      {
        exam_id: Number(examId),
        class_id: Number(classId),
        start_time: new Date(startTime),
        end_time: new Date(endTime),
        is_closed: isClosed ? 1 : 0,
        out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    const id = Number(ins.outBinds.out_id);
    const r = await execute(
      `SELECT id, exam_id, class_id, start_time, end_time, is_closed, created_at
       FROM exam_schedules WHERE id = :id`,
      { id }
    );
    res.status(201).json(mapSchedule(r.rows[0]));
  } catch (e) {
    next(e);
  }
};

exports.update = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });

    const { examId, classId, startTime, endTime, isClosed } = req.body;
    if (startTime && endTime && new Date(endTime) <= new Date(startTime))
      return res.status(400).json({ message: "endTime must be after startTime" });

    const fields = [];
    const binds = { id: p.value };
    if (examId !== undefined) {
      fields.push("exam_id = :exam_id");
      binds.exam_id = Number(examId);
    }
    if (classId !== undefined) {
      fields.push("class_id = :class_id");
      binds.class_id = Number(classId);
    }
    if (startTime !== undefined) {
      fields.push("start_time = :start_time");
      binds.start_time = new Date(startTime);
    }
    if (endTime !== undefined) {
      fields.push("end_time = :end_time");
      binds.end_time = new Date(endTime);
    }
    if (isClosed !== undefined) {
      fields.push("is_closed = :is_closed");
      binds.is_closed = isClosed ? 1 : 0;
    }
    if (!fields.length) return res.status(400).json({ message: "No fields to update" });

    const upd = await execute(
      `UPDATE exam_schedules SET ${fields.join(", ")} WHERE id = :id`,
      binds
    );
    if (!upd.rowsAffected) return res.status(404).json({ message: "Not found" });

    const r = await execute(
      `SELECT id, exam_id, class_id, start_time, end_time, is_closed, created_at
       FROM exam_schedules WHERE id = :id`,
      { id: p.value }
    );
    res.json(mapSchedule(r.rows[0]));
  } catch (e) {
    next(e);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const del = await execute(`DELETE FROM exam_schedules WHERE id = :id`, {
      id: p.value,
    });
    if (!del.rowsAffected) return res.status(404).json({ message: "Not found" });
    res.json({ deleted: true });
  } catch (e) {
    next(e);
  }
};
