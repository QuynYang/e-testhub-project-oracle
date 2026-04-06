const oracledb = require("oracledb");
const { execute, transaction } = require("../db/oracle");
const { parsePositiveInt } = require("../utils/ids");

function oraErrorCode(err) {
  return err && (err.errorNum || err.code);
}

async function fetchSubmissionAnswers(submissionId) {
  const r = await execute(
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

async function fetchSubmission(id) {
  const r = await execute(
    `SELECT id, user_id, student_id, exam_id, score, status, is_graded, submitted_at, created_at
     FROM submissions WHERE id = :id`,
    { id }
  );
  const row = r.rows && r.rows[0];
  if (!row) return null;
  const answers = await fetchSubmissionAnswers(id);
  return mapSubmission(row, answers);
}

exports.list = async (req, res, next) => {
  try {
    const r = await execute(
      `SELECT id FROM submissions ORDER BY id`
    );
    const out = [];
    for (const row of r.rows || []) out.push(await fetchSubmission(row.id));
    res.json(out);
  } catch (e) {
    next(e);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const doc = await fetchSubmission(p.value);
    if (!doc) return res.status(404).json({ message: "Not found" });
    res.json(doc);
  } catch (e) {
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

    const newId = { id: 0 };
    try {
      await transaction(async (conn) => {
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
      });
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

    await transaction(async (conn) => {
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
        await conn.execute(
          `UPDATE submissions SET ${fields.join(", ")} WHERE id = :id`,
          binds
        );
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
    });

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
    const del = await execute(`DELETE FROM submissions WHERE id = :id`, { id: p.value });
    if (!del.rowsAffected) return res.status(404).json({ message: "Not found" });
    res.json({ deleted: true });
  } catch (e) {
    next(e);
  }
};

exports.getStatistics = async (req, res, next) => {
  try {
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
    next(e);
  }
};

exports.getByExamId = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.examId);
    if (!p.ok) return res.status(400).json({ message: "Invalid examId" });
    const r = await execute(
      `SELECT id FROM submissions WHERE exam_id = :examId ORDER BY id`,
      { examId: p.value }
    );
    const out = [];
    for (const row of r.rows || []) out.push(await fetchSubmission(row.id));
    res.json(out);
  } catch (e) {
    next(e);
  }
};

exports.getByUserId = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.userId);
    if (!p.ok) return res.status(400).json({ message: "Invalid userId" });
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
    next(e);
  }
};
