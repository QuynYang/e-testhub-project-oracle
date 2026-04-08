const oracledb = require("oracledb");
const { execute, transaction } = require("../db/oracle");
const { runAsStudent, transactionAsStudent, isStudentRole } = require("../db/studentContext");
const { oracleSimpleIdent } = require("../utils/oracleIdent");
const { parsePositiveInt } = require("../utils/ids");

function oraErrorCode(err) {
  return err && (err.errorNum || err.code);
}

const STUDENT_SUBMISSION_VIEW = oracleSimpleIdent(
  process.env.ORACLE_STUDENT_VIEW_SUBMISSIONS,
  "VIEW_STUDENT_SUBMISSIONS"
);

async function fetchSubmissionAnswers(submissionId, execFn = execute) {
  const r = await execFn(
    `SELECT question_id, selected_option, score
     FROM submission_answers
     WHERE submission_id = :id
     ORDER BY question_id`,
    { id: submissionId }
  );
  return (r.rows || []).map((row) => ({
    questionId: row.question_id,
    selectedOption: row.selected_option,
    score: row.score,
  }));
}

function mapSubmission(row, answers) {
  if (!row) return null;
  const userId = row.user_id ?? row.student_id;
  return {
    _id: row.id,
    userId,
    studentId: row.student_id,
    examId: row.exam_id,
    answers,
    score: row.score,
    status: row.status,
    isGraded: Number(row.is_graded) === 1,
    submittedAt: row.submitted_at,
    createdAt: row.created_at,
  };
}

async function fetchSubmission(id, execFn = execute) {
  const r = await execFn(
    `SELECT id, user_id, student_id, exam_id, score, status, is_graded, submitted_at, created_at
     FROM submissions WHERE id = :id`,
    { id }
  );
  const row = r.rows && r.rows[0];
  if (!row) return null;
  const answers = await fetchSubmissionAnswers(id, execFn);
  return mapSubmission(row, answers);
}

/** Đọc submission qua view lọc theo USER Oracle (sinh viên). */
async function fetchSubmissionAsStudent(id, conn) {
  const execFn = (sql, binds, opts) => conn.execute(sql, binds, opts);
  const r = await execFn(
    `SELECT id, user_id, student_id, exam_id, score, status, is_graded, submitted_at, created_at
     FROM ${STUDENT_SUBMISSION_VIEW} WHERE id = :id`,
    { id }
  );
  const row = r.rows && r.rows[0];
  if (!row) return null;
  const answers = await fetchSubmissionAnswers(id, execFn);
  return mapSubmission(row, answers);
}

exports.list = async (req, res, next) => {
  try {
    if (isStudentRole(req.user?.role)) {
      const out = await runAsStudent(req, async (conn) => {
        const r = await conn.execute(
          `SELECT id FROM ${STUDENT_SUBMISSION_VIEW} ORDER BY id`
        );
        const rows = [];
        for (const row of r.rows || []) {
          rows.push(await fetchSubmissionAsStudent(row.id, conn));
        }
        return rows;
      });
      return res.json(out);
    }

    const r = await execute(`SELECT id FROM submissions ORDER BY id`);
    const out = [];
    for (const row of r.rows || []) out.push(await fetchSubmission(row.id));
    res.json(out);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });

    if (isStudentRole(req.user?.role)) {
      const doc = await runAsStudent(req, async (conn) =>
        fetchSubmissionAsStudent(p.value, conn)
      );
      if (!doc) return res.status(404).json({ message: "Not found" });
      return res.json(doc);
    }

    const doc = await fetchSubmission(p.value);
    if (!doc) return res.status(404).json({ message: "Not found" });
    res.json(doc);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
};

exports.create = async (req, res, next) => {
  try {
    const { userId, studentId, examId, answers, score, status, isGraded } =
      req.body;
    if ((!userId && !studentId) || !examId)
      return res.status(400).json({ message: "Missing fields" });

    const uidRaw = userId || studentId;
    const sidRaw = studentId || userId || uidRaw;

    const uid = parsePositiveInt(uidRaw);
    const sid = parsePositiveInt(sidRaw);
    const eid = parsePositiveInt(examId);
    if (!uid.ok || !sid.ok || !eid.ok)
      return res.status(400).json({ message: "Invalid id" });

    if (isStudentRole(req.user?.role)) {
      const self = Number(req.user.sub);
      if (uid.value !== self || sid.value !== self) {
        return res.status(403).json({ message: "Forbidden" });
      }
    }

    const newId = { id: 0 };

    const runInsert = async (conn) => {
      const ins = await conn.execute(
        `INSERT INTO submissions (
            user_id, student_id, exam_id, score, status, is_graded
          ) VALUES (
            :user_id, :student_id, :exam_id, :score, :status, :is_graded
          )
          RETURNING id INTO :out_id`,
        {
          user_id: uid.value,
          student_id: sid.value,
          exam_id: eid.value,
          score: score === undefined ? 0 : Number(score),
          status: status || "pending",
          is_graded: isGraded ? 1 : 0,
          out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      newId.id = Number(ins.outBinds.out_id);

      if (Array.isArray(answers) && answers.length) {
        for (const a of answers) {
          if (!a || !a.questionId) continue;
          const qid = parsePositiveInt(a.questionId);
          if (!qid.ok) throw Object.assign(new Error("Invalid question id"), { status: 400 });
          await conn.execute(
            `INSERT INTO submission_answers (submission_id, question_id, selected_option, score)
             VALUES (:sid, :qid, :opt, :sc)`,
            {
              sid: newId.id,
              qid: qid.value,
              opt: a.selectedOption ?? null,
              sc: a.score === undefined ? 0 : Number(a.score),
            }
          );
        }
      }
    };

    try {
      if (isStudentRole(req.user?.role)) {
        await transactionAsStudent(req, runInsert);
        const created = await runAsStudent(req, async (conn) =>
          fetchSubmissionAsStudent(newId.id, conn)
        );
        return res.status(201).json(created);
      }

      await transaction(runInsert);
    } catch (e) {
      if (oraErrorCode(e) === 1) {
        return res.status(409).json({ message: "Duplicate submission" });
      }
      throw e;
    }

    const created = await fetchSubmission(newId.id);
    res.status(201).json(created);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
};

exports.update = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });

    const { answers, score, status, isGraded } = req.body;

    const runUpdate = async (conn) => {
      const fields = [];
      const binds = { id: p.value };
      if (score !== undefined) {
        fields.push("score = :score");
        binds.score = Number(score);
      }
      if (status !== undefined) {
        fields.push("status = :status");
        binds.status = status;
      }
      if (isGraded !== undefined) {
        fields.push("is_graded = :is_graded");
        binds.is_graded = isGraded ? 1 : 0;
      }
      if (fields.length) {
        await conn.execute(`UPDATE submissions SET ${fields.join(", ")} WHERE id = :id`, binds);
      }

      if (answers !== undefined) {
        await conn.execute(`DELETE FROM submission_answers WHERE submission_id = :id`, {
          id: p.value,
        });
        if (Array.isArray(answers)) {
          for (const a of answers) {
            if (!a || !a.questionId) continue;
            const qid = parsePositiveInt(a.questionId);
            if (!qid.ok) throw Object.assign(new Error("Invalid question id"), { status: 400 });
            await conn.execute(
              `INSERT INTO submission_answers (submission_id, question_id, selected_option, score)
               VALUES (:sid, :qid, :opt, :sc)`,
              {
                sid: p.value,
                qid: qid.value,
                opt: a.selectedOption ?? null,
                sc: a.score === undefined ? 0 : Number(a.score),
              }
            );
          }
        }
      }
    };

    if (isStudentRole(req.user?.role)) {
      const exists = await runAsStudent(req, async (conn) =>
        fetchSubmissionAsStudent(p.value, conn)
      );
      if (!exists) return res.status(404).json({ message: "Not found" });
      await transactionAsStudent(req, runUpdate);
      const updated = await runAsStudent(req, async (conn) =>
        fetchSubmissionAsStudent(p.value, conn)
      );
      return res.json(updated);
    }

    await transaction(runUpdate);
    const updated = await fetchSubmission(p.value);
    if (!updated) return res.status(404).json({ message: "Not found" });
    res.json(updated);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });

    if (isStudentRole(req.user?.role)) {
      const exists = await runAsStudent(req, async (conn) =>
        fetchSubmissionAsStudent(p.value, conn)
      );
      if (!exists) return res.status(404).json({ message: "Not found" });
      const del = await runAsStudent(req, async (conn) =>
        conn.execute(`DELETE FROM submissions WHERE id = :id`, { id: p.value })
      );
      if (!del.rowsAffected) return res.status(404).json({ message: "Not found" });
      return res.json({ deleted: true });
    }

    const del = await execute(`DELETE FROM submissions WHERE id = :id`, { id: p.value });
    if (!del.rowsAffected) return res.status(404).json({ message: "Not found" });
    res.json({ deleted: true });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
};

exports.getStatistics = async (req, res, next) => {
  try {
    if (isStudentRole(req.user?.role)) {
      const data = await runAsStudent(req, async (conn) => {
        const [total, graded, pending, avg, dist] = await Promise.all([
          conn.execute(`SELECT COUNT(*) AS cnt FROM ${STUDENT_SUBMISSION_VIEW}`),
          conn.execute(
            `SELECT COUNT(*) AS cnt FROM ${STUDENT_SUBMISSION_VIEW} WHERE is_graded = 1`
          ),
          conn.execute(
            `SELECT COUNT(*) AS cnt FROM ${STUDENT_SUBMISSION_VIEW} WHERE status = 'pending'`
          ),
          conn.execute(`SELECT AVG(score) AS avg_score FROM ${STUDENT_SUBMISSION_VIEW}`),
          conn.execute(
            `SELECT status, COUNT(*) AS cnt FROM ${STUDENT_SUBMISSION_VIEW} GROUP BY status`
          ),
        ]);
        return { total, graded, pending, avg, dist };
      });
      res.json({
        total: data.total.rows[0].cnt,
        graded: data.graded.rows[0].cnt,
        pending: data.pending.rows[0].cnt,
        averageScore: data.avg.rows[0].avg_score || 0,
        statusDistribution: (data.dist.rows || []).map((r) => ({
          _id: r.status,
          count: r.cnt,
        })),
      });
      return;
    }

    const total = await execute(`SELECT COUNT(*) AS cnt FROM submissions`);
    const graded = await execute(
      `SELECT COUNT(*) AS cnt FROM submissions WHERE is_graded = 1`
    );
    const pending = await execute(
      `SELECT COUNT(*) AS cnt FROM submissions WHERE status = 'pending'`
    );
    const avg = await execute(`SELECT AVG(score) AS avg_score FROM submissions`);

    const dist = await execute(
      `SELECT status, COUNT(*) AS cnt FROM submissions GROUP BY status`
    );

    res.json({
      total: total.rows[0].cnt,
      graded: graded.rows[0].cnt,
      pending: pending.rows[0].cnt,
      averageScore: avg.rows[0].avg_score || 0,
      statusDistribution: (dist.rows || []).map((r) => ({
        _id: r.status,
        count: r.cnt,
      })),
    });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
};

exports.getByExamId = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.examId);
    if (!p.ok) return res.status(400).json({ message: "Invalid examId" });

    if (isStudentRole(req.user?.role)) {
      const out = await runAsStudent(req, async (conn) => {
        const r = await conn.execute(
          `SELECT id FROM ${STUDENT_SUBMISSION_VIEW} WHERE exam_id = :examId ORDER BY id`,
          { examId: p.value }
        );
        const rows = [];
        for (const row of r.rows || []) {
          rows.push(await fetchSubmissionAsStudent(row.id, conn));
        }
        return rows;
      });
      return res.json(out);
    }

    const r = await execute(
      `SELECT id FROM submissions WHERE exam_id = :examId ORDER BY id`,
      { examId: p.value }
    );
    const out = [];
    for (const row of r.rows || []) out.push(await fetchSubmission(row.id));
    res.json(out);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
};

exports.getByUserId = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.userId);
    if (!p.ok) return res.status(400).json({ message: "Invalid userId" });

    if (isStudentRole(req.user?.role)) {
      if (p.value !== Number(req.user.sub)) {
        return res.status(403).json({ message: "Forbidden" });
      }
      const out = await runAsStudent(req, async (conn) => {
        const r = await conn.execute(
          `SELECT id FROM ${STUDENT_SUBMISSION_VIEW} ORDER BY id`
        );
        const rows = [];
        for (const row of r.rows || []) {
          rows.push(await fetchSubmissionAsStudent(row.id, conn));
        }
        return rows;
      });
      return res.json(out);
    }

    const r = await execute(
      `SELECT id FROM submissions
       WHERE user_id = :uid OR student_id = :uid
       ORDER BY id`,
      { uid: p.value }
    );
    const out = [];
    for (const row of r.rows || []) out.push(await fetchSubmission(row.id));
    res.json(out);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
};
