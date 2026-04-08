const oracledb = require("oracledb");
const { execute, transaction } = require("../db/oracle");
const { runAsStudent, transactionAsStudent, isStudentRole } = require("../db/studentContext");
const { oracleSimpleIdent } = require("../utils/oracleIdent");
const { parsePositiveInt } = require("../utils/ids");

const STUDENT_SCORES_VIEW = oracleSimpleIdent(
  process.env.ORACLE_STUDENT_VIEW_SCORES,
  "VIEW_STUDENT_SCORES"
);

const isValidId = (value) => parsePositiveInt(value).ok;

const normalizeTotals = (payload = {}) => {
  const totalQuestions = Number(payload.totalQuestions ?? payload.total ?? 0);
  const correct = Number(payload.correct ?? payload.right ?? payload.correctCount ?? 0);
  const incorrect = Number(
    payload.incorrect ?? payload.wrong ?? payload.incorrectCount ?? payload.wrongCount ?? 0
  );
  const skipped = Number(payload.skipped ?? payload.skippedCount ?? payload.unanswered ?? 0);

  if (Number.isNaN(totalQuestions) || totalQuestions < 0) {
    throw new Error("Invalid totals.totalQuestions");
  }

  if (Number.isNaN(correct) || correct < 0) {
    throw new Error("Invalid totals.correct");
  }

  if (Number.isNaN(incorrect) || incorrect < 0) {
    throw new Error("Invalid totals.incorrect");
  }

  if (Number.isNaN(skipped) || skipped < 0) {
    throw new Error("Invalid totals.skipped");
  }

  if (totalQuestions < correct + incorrect + skipped) {
    throw new Error("Totals do not add up");
  }

  return {
    totalQuestions,
    correct,
    incorrect,
    skipped,
  };
};

const normalizeScore = (payload = {}) => {
  if (
    payload.earned === undefined &&
    payload.value === undefined &&
    payload.score === undefined
  ) {
    throw new Error("Missing score.earned");
  }

  if (payload.total === undefined && payload.max === undefined) {
    throw new Error("Missing score.total");
  }

  const earned = Number(payload.earned ?? payload.value ?? payload.score);
  const total = Number(payload.total ?? payload.max);
  let percentage =
    payload.percentage !== undefined
      ? Number(payload.percentage)
      : payload.percent !== undefined
      ? Number(payload.percent)
      : undefined;

  if (Number.isNaN(earned) || earned < 0) throw new Error("Invalid score.earned");
  if (Number.isNaN(total) || total <= 0) throw new Error("Invalid score.total");
  if (percentage !== undefined && (Number.isNaN(percentage) || percentage < 0 || percentage > 100)) {
    throw new Error("Invalid score.percentage");
  }

  if (percentage === undefined) {
    percentage = (earned / total) * 100;
  }

  return {
    earned,
    total,
    percentage,
  };
};

const normalizeAccuracy = (accuracy, totals) => {
  if (accuracy === undefined || accuracy === null) {
    if (totals.totalQuestions === 0) return 0;
    return (totals.correct / totals.totalQuestions) * 100;
  }
  const value = Number(accuracy);
  if (Number.isNaN(value) || value < 0 || value > 100) {
    throw new Error("Invalid accuracy");
  }
  return value;
};

const normalizeQuestionResults = (payload = []) => {
  if (!Array.isArray(payload)) return [];
  return payload
    .filter(Boolean)
    .map((item) => {
      const questionNumber = Number(item.questionNumber ?? item.index ?? item.order);
      const isCorrect = item.isCorrect ?? item.correct;
      if (!Number.isFinite(questionNumber) || questionNumber < 1) {
        throw new Error("Invalid questionResults.questionNumber");
      }
      if (isCorrect === undefined) {
        throw new Error("Missing questionResults.isCorrect");
      }
      const record = {
        questionNumber,
        isCorrect: Boolean(isCorrect),
      };

      if (item.questionId && isValidId(item.questionId)) {
        record.questionId = Number(item.questionId);
      }
      if (item.selectedOption) record.selectedOption = item.selectedOption;
      if (item.correctOption) record.correctOption = item.correctOption;
      if (item.score !== undefined) {
        const scoreValue = Number(item.score);
        if (Number.isNaN(scoreValue) || scoreValue < 0) {
          throw new Error("Invalid questionResults.score");
        }
        record.score = scoreValue;
      }
      if (item.maxScore !== undefined) {
        const maxScoreValue = Number(item.maxScore);
        if (Number.isNaN(maxScoreValue) || maxScoreValue < 0) {
          throw new Error("Invalid questionResults.maxScore");
        }
        record.maxScore = maxScoreValue;
      }
      return record;
    })
    .sort((a, b) => a.questionNumber - b.questionNumber);
};

function mapExamResult(row) {
  if (!row) return null;
  return {
    _id: row.id,
    studentId: row.student_id,
    examId: row.exam_id,
    attemptNumber: row.attempt_number,
    examDate: row.exam_date,
    submittedAt: row.submitted_at,
    durationMinutes: row.duration_minutes,
    accuracy: row.accuracy,
    score: {
      earned: row.score_earned,
      total: row.score_total,
      percentage: row.score_percentage,
    },
    totals: {
      totalQuestions: row.total_questions,
      correct: row.total_correct,
      incorrect: row.total_incorrect,
      skipped: row.total_skipped,
    },
    notes: row.notes,
    createdAt: row.created_at,
  };
}

async function fetchExamResult(id) {
  const r = await execute(
    `SELECT id, student_id, exam_id, attempt_number, exam_date, submitted_at, duration_minutes,
            accuracy, score_earned, score_total, score_percentage,
            total_questions, total_correct, total_incorrect, total_skipped,
            notes, created_at
     FROM exam_results WHERE id = :id`,
    { id }
  );
  const base = mapExamResult(r.rows && r.rows[0]);
  if (!base) return null;

  const det = await execute(
    `SELECT question_id, question_number, selected_option, correct_option, is_correct, score, max_score
     FROM exam_result_details WHERE result_id = :id ORDER BY question_number`,
    { id }
  );

  base.questionResults = (det.rows || []).map((d) => ({
    questionId: d.question_id,
    questionNumber: d.question_number,
    selectedOption: d.selected_option,
    correctOption: d.correct_option,
    isCorrect: Number(d.is_correct) === 1,
    score: d.score,
    maxScore: d.max_score,
  }));

  return base;
}

async function fetchExamResultAsStudent(id, conn) {
  const exec = (sql, binds, opts) => conn.execute(sql, binds, opts);
  const r = await exec(
    `SELECT id, student_id, exam_id, attempt_number, exam_date, submitted_at, duration_minutes,
            accuracy, score_earned, score_total, score_percentage,
            total_questions, total_correct, total_incorrect, total_skipped,
            notes, created_at
     FROM ${STUDENT_SCORES_VIEW} WHERE id = :id`,
    { id }
  );
  const base = mapExamResult(r.rows && r.rows[0]);
  if (!base) return null;

  const det = await exec(
    `SELECT question_id, question_number, selected_option, correct_option, is_correct, score, max_score
     FROM exam_result_details WHERE result_id = :id ORDER BY question_number`,
    { id }
  );

  base.questionResults = (det.rows || []).map((d) => ({
    questionId: d.question_id,
    questionNumber: d.question_number,
    selectedOption: d.selected_option,
    correctOption: d.correct_option,
    isCorrect: Number(d.is_correct) === 1,
    score: d.score,
    maxScore: d.max_score,
  }));

  return base;
}

exports.list = async (req, res, next) => {
  try {
    const { examId, studentId } = req.query;

    if (isStudentRole(req.user?.role)) {
      if (!studentId) {
        return res.status(400).json({ message: "Thiếu studentId (bắt buộc với sinh viên)" });
      }
      const ps = parsePositiveInt(studentId);
      if (!ps.ok) return res.status(400).json({ message: "Invalid studentId" });
      if (ps.value !== Number(req.user.sub)) {
        return res.status(403).json({ message: "Forbidden" });
      }
      const binds = {};
      let where = "1=1";
      if (examId) {
        const pe = parsePositiveInt(examId);
        if (!pe.ok) return res.status(400).json({ message: "Invalid examId" });
        where += " AND exam_id = :examId";
        binds.examId = pe.value;
      }
      const out = await runAsStudent(req, async (conn) => {
        const r = await conn.execute(
          `SELECT id FROM ${STUDENT_SCORES_VIEW} WHERE ${where} ORDER BY created_at DESC`,
          binds
        );
        const rows = [];
        for (const row of r.rows || []) {
          rows.push(await fetchExamResultAsStudent(row.id, conn));
        }
        return rows;
      });
      return res.json(out);
    }

    const binds = {};
    let where = "1=1";
    if (examId) {
      const p = parsePositiveInt(examId);
      if (!p.ok) return res.status(400).json({ message: "Invalid examId" });
      where += " AND exam_id = :examId";
      binds.examId = p.value;
    }
    if (studentId) {
      const p = parsePositiveInt(studentId);
      if (!p.ok) return res.status(400).json({ message: "Invalid studentId" });
      where += " AND student_id = :studentId";
      binds.studentId = p.value;
    }

    const r = await execute(
      `SELECT id FROM exam_results WHERE ${where} ORDER BY created_at DESC`,
      binds
    );
    const out = [];
    for (const row of r.rows || []) out.push(await fetchExamResult(row.id));
    res.json(out);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: "Invalid id" });

    if (isStudentRole(req.user?.role)) {
      const result = await runAsStudent(req, async (conn) =>
        fetchExamResultAsStudent(p.value, conn)
      );
      if (!result) return res.status(404).json({ message: "Not found" });
      return res.json(result);
    }

    const result = await fetchExamResult(p.value);
    if (!result) return res.status(404).json({ message: "Not found" });
    res.json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};

exports.getByStudentId = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.studentId);
    if (!p.ok) return res.status(400).json({ message: "Invalid studentId" });

    if (isStudentRole(req.user?.role)) {
      if (p.value !== Number(req.user.sub)) {
        return res.status(403).json({ message: "Forbidden" });
      }
      const out = await runAsStudent(req, async (conn) => {
        const r = await conn.execute(
          `SELECT id FROM ${STUDENT_SCORES_VIEW} ORDER BY created_at DESC`
        );
        const rows = [];
        for (const row of r.rows || []) {
          rows.push(await fetchExamResultAsStudent(row.id, conn));
        }
        return rows;
      });
      return res.json(out);
    }

    const r = await execute(
      `SELECT id FROM exam_results WHERE student_id = :sid ORDER BY created_at DESC`,
      { sid: p.value }
    );
    const out = [];
    for (const row of r.rows || []) out.push(await fetchExamResult(row.id));
    res.json(out);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};

exports.getDetail = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: "Invalid id" });

    let result;
    let examRow;
    if (isStudentRole(req.user?.role)) {
      const scoped = await runAsStudent(req, async (conn) => {
        const resRow = await fetchExamResultAsStudent(p.value, conn);
        if (!resRow) return null;
        const exam = await conn.execute(
          `SELECT id, title, description, duration, open_at, close_at, passing_score
           FROM exams WHERE id = :id`,
          { id: resRow.examId }
        );
        return { result: resRow, exam: exam.rows && exam.rows[0] };
      });
      if (!scoped) return res.status(404).json({ message: "Not found" });
      result = scoped.result;
      examRow = scoped.exam;
    } else {
      result = await fetchExamResult(p.value);
      if (!result) return res.status(404).json({ message: "Not found" });
      const exam = await execute(
        `SELECT id, title, description, duration, open_at, close_at, passing_score
         FROM exams WHERE id = :id`,
        { id: result.examId }
      );
      examRow = exam.rows && exam.rows[0];
    }

    const student = await execute(
      `SELECT id, email, first_name, last_name FROM users WHERE id = :id`,
      { id: result.studentId }
    );
    const studentRow = student.rows && student.rows[0];

    res.json({
      result,
      exam: examRow
        ? {
            id: examRow.id,
            title: examRow.title,
            description: examRow.description,
            duration: examRow.duration,
            openAt: examRow.open_at,
            closeAt: examRow.close_at,
            passingScore: examRow.passing_score,
          }
        : null,
      student: studentRow
        ? {
            id: studentRow.id,
            fullName: `${studentRow.first_name ?? ""} ${studentRow.last_name ?? ""}`.trim(),
            email: studentRow.email,
          }
        : null,
      summary: {
        accuracy: result.accuracy,
        score: result.score,
        totals: result.totals,
        durationMinutes: result.durationMinutes,
        attemptNumber: result.attemptNumber,
        examDate: result.examDate,
        submittedAt: result.submittedAt,
      },
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};

exports.getByExamId = async (req, res, next) => {
  try {
    if (isStudentRole(req.user?.role)) {
      return res.status(403).json({ message: "Forbidden" });
    }
    const p = parsePositiveInt(req.params.examId);
    if (!p.ok) return res.status(400).json({ message: "Invalid examId" });
    const r = await execute(
      `SELECT id FROM exam_results WHERE exam_id = :eid ORDER BY created_at DESC`,
      { eid: p.value }
    );
    const out = [];
    for (const row of r.rows || []) out.push(await fetchExamResult(row.id));
    res.json(out);
  } catch (error) {
    next(error);
  }
};

exports.create = async (req, res, next) => {
  try {
    const {
      studentId,
      examId,
      attemptNumber,
      examDate,
      submittedAt,
      durationMinutes,
      accuracy,
      score,
      totals,
      questionResults,
      notes,
    } = req.body;

    const sp = parsePositiveInt(studentId);
    const ep = parsePositiveInt(examId);
    if (!sp.ok) return res.status(400).json({ message: "Invalid or missing studentId" });
    if (!ep.ok) return res.status(400).json({ message: "Invalid or missing examId" });
    if (!examDate || !submittedAt) {
      return res.status(400).json({ message: "Missing examDate or submittedAt" });
    }
    if (durationMinutes === undefined || durationMinutes === null) {
      return res.status(400).json({ message: "Missing durationMinutes" });
    }

    const duration = Number(durationMinutes);
    if (Number.isNaN(duration) || duration < 0) {
      return res.status(400).json({ message: "Invalid durationMinutes" });
    }

    const normalizedTotals = normalizeTotals(totals);
    const normalizedScore = normalizeScore(score);
    const normalizedAccuracy = normalizeAccuracy(accuracy, normalizedTotals);
    const normalizedQuestionResults = normalizeQuestionResults(questionResults);

    if (isStudentRole(req.user?.role) && sp.value !== Number(req.user.sub)) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const newId = { id: 0 };
    const runInsert = async (conn) => {
      const ins = await conn.execute(
        `INSERT INTO exam_results (
            student_id, exam_id, attempt_number, exam_date, submitted_at, duration_minutes,
            accuracy, score_earned, score_total, score_percentage,
            total_questions, total_correct, total_incorrect, total_skipped,
            notes
          ) VALUES (
            :student_id, :exam_id, :attempt_number, :exam_date, :submitted_at, :duration_minutes,
            :accuracy, :score_earned, :score_total, :score_percentage,
            :total_questions, :total_correct, :total_incorrect, :total_skipped,
            :notes
          )
          RETURNING id INTO :out_id`,
        {
          student_id: sp.value,
          exam_id: ep.value,
          attempt_number: attemptNumber ?? 1,
          exam_date: new Date(examDate),
          submitted_at: new Date(submittedAt),
          duration_minutes: duration,
          accuracy: normalizedAccuracy,
          score_earned: normalizedScore.earned,
          score_total: normalizedScore.total,
          score_percentage: normalizedScore.percentage,
          total_questions: normalizedTotals.totalQuestions,
          total_correct: normalizedTotals.correct,
          total_incorrect: normalizedTotals.incorrect,
          total_skipped: normalizedTotals.skipped,
          notes: notes || null,
          out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      newId.id = Number(ins.outBinds.out_id);

      for (const qr of normalizedQuestionResults) {
        await conn.execute(
          `INSERT INTO exam_result_details (
              result_id, question_id, question_number, selected_option, correct_option, is_correct, score, max_score
            ) VALUES (
              :result_id, :question_id, :question_number, :selected_option, :correct_option, :is_correct, :score, :max_score
            )`,
          {
            result_id: newId.id,
            question_id: qr.questionId || null,
            question_number: qr.questionNumber,
            selected_option: qr.selectedOption || null,
            correct_option: qr.correctOption || null,
            is_correct: qr.isCorrect ? 1 : 0,
            score: qr.score ?? null,
            max_score: qr.maxScore ?? null,
          }
        );
      }
    };

    try {
      if (isStudentRole(req.user?.role)) {
        await transactionAsStudent(req, runInsert);
        const created = await runAsStudent(req, async (conn) =>
          fetchExamResultAsStudent(newId.id, conn)
        );
        return res.status(201).json(created);
      }

      await transaction(runInsert);
    } catch (e) {
      if (e.errorNum === 1) {
        return res.status(409).json({ message: "Exam result already exists for this attempt" });
      }
      if (e.message) return res.status(400).json({ message: e.message });
      throw e;
    }

    const created = await fetchExamResult(newId.id);
    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
};
