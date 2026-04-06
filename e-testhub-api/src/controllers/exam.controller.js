const oracledb = require("oracledb");
const { execute, transaction } = require("../db/oracle");
const { parsePositiveInt, parsePositiveIntList } = require("../utils/ids");

function numToBool(n) {
  return Number(n) === 1;
}

async function fetchExam(id) {
  // JOIN thêm users để lấy thông tin teacher
  const r = await execute(
    `SELECT e.id, e.title, e.description, e.teacher_id, e.duration, e.open_at, e.close_at,
            e.shuffle_questions, e.shuffle_answers, e.show_result_immediately, e.allow_review,
            e.max_attempts, e.passing_score, e.is_published, e.is_locked, e.created_at,
            u.first_name, u.last_name, u.email
     FROM exams e
     LEFT JOIN users u ON e.teacher_id = u.id
     WHERE e.id = :id`,
    { id }
  );
  const row = r.rows && r.rows[0];
  if (!row) return null;

  const [classRows, qRows] = await Promise.all([
    execute(`SELECT class_id FROM exam_classes WHERE exam_id = :id ORDER BY class_id`, { id }),
    execute(`SELECT question_id FROM exam_questions WHERE exam_id = :id ORDER BY question_id`, { id }),
  ]);

  const classIds = (classRows.rows || []).map((x) => x.class_id);
  const questionIds = (qRows.rows || []).map((x) => x.question_id);

  return {
    _id: row.id,
    title: row.title,
    description: row.description,
    classIds,
    
    // GIẢ LẬP POPULATE ĐỂ FRONTEND FILTER KỲ THI KHÔNG BỊ LỖI
    teacherId: row.teacher_id ? {
        _id: row.teacher_id,
        firstName: row.first_name,
        lastName: row.last_name,
        fullName: `${row.first_name || ""} ${row.last_name || ""}`.trim(),
        email: row.email
    } : null,
    
    questionIds,
    questions: questionIds,
    duration: row.duration,
    openAt: row.open_at,
    closeAt: row.close_at,
    shuffleQuestions: numToBool(row.shuffle_questions),
    shuffleAnswers: numToBool(row.shuffle_answers),
    showResultImmediately: numToBool(row.show_result_immediately),
    allowReview: numToBool(row.allow_review),
    maxAttempts: row.max_attempts,
    passingScore: row.passing_score,
    isPublished: numToBool(row.is_published),
    isLocked: numToBool(row.is_locked),
    createdAt: row.created_at,
  };
}

exports.list = async (req, res, next) => {
  try {
    const r = await execute(`SELECT id FROM exams ORDER BY id`);
    const out = [];
    for (const row of r.rows || []) out.push(await fetchExam(row.id));
    res.json(out);
  } catch (e) {
    next(e);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const doc = await fetchExam(p.value);
    if (!doc) return res.status(404).json({ message: "Not found" });
    res.json(doc);
  } catch (e) {
    next(e);
  }
};

exports.create = async (req, res, next) => {
  try {
    const {
      title, description, classIds: classIdsRaw, teacherId: teacherIdRaw, duration,
      questions, questionIds, maxAttempts, passingScore, isPublished, isLocked,
      openAt, closeAt, shuffleQuestions, shuffleAnswers, showResultImmediately, allowReview,
    } = req.body;

    if (!title || !duration || !openAt || !closeAt) return res.status(400).json({ message: "Missing fields" });

    let classIds = classIdsRaw;
    if (!Array.isArray(classIds)) classIds = classIds ? [classIds] : [];
    if (!classIds.length) return res.status(400).json({ message: "Missing fields", error: "classIds must not be empty" });
    
    // An toàn trích xuất _id
    classIds = classIds.map(c => (typeof c === 'object' && c !== null) ? c._id : c);
    const classList = parsePositiveIntList(classIds);
    if (!classList.ok) return res.status(400).json({ message: "Invalid class id" });

    const teacherId = teacherIdRaw || req.user?.sub;
    const tp = parsePositiveInt(teacherId);
    if (!tp.ok) return res.status(400).json({ message: "Invalid teacher id" });
    if (!teacherId) return res.status(400).json({ message: "Missing fields", error: "teacherId không có" });

    if (new Date(openAt) >= new Date(closeAt)) {
      return res.status(400).json({ message: "Thời gian không hợp lệ", error: "openAt phải nhỏ hơn closeAt" });
    }

    const qRaw = questionIds !== undefined ? questionIds : questions;
    let qids = [];
    if (qRaw !== undefined) {
      let qRawMapped = (Array.isArray(qRaw) ? qRaw : [qRaw]).map(c => (typeof c === 'object' && c !== null) ? c._id : c);
      const plist = parsePositiveIntList(qRawMapped);
      if (!plist.ok) return res.status(400).json({ message: "Invalid question id" });
      qids = plist.value;
    }

    const newId = { id: 0 };
    await transaction(async (conn) => {
      const ins = await conn.execute(
        `INSERT INTO exams (
            title, description, teacher_id, duration, open_at, close_at,
            shuffle_questions, shuffle_answers, show_result_immediately, allow_review,
            max_attempts, passing_score, is_published, is_locked
          ) VALUES (
            :title, :description, :teacher_id, :duration,
            :open_at, :close_at,
            :shuffle_questions, :shuffle_answers, :show_result_immediately, :allow_review,
            :max_attempts, :passing_score, :is_published, :is_locked
          )
          RETURNING id INTO :out_id`,
        {
          title, description: description ?? null, teacher_id: tp.value, duration: Number(duration),
          open_at: new Date(openAt), close_at: new Date(closeAt),
          shuffle_questions: shuffleQuestions ? 1 : 0, shuffle_answers: shuffleAnswers ? 1 : 0,
          show_result_immediately: showResultImmediately ? 1 : 0, allow_review: allowReview ? 1 : 0,
          max_attempts: maxAttempts === undefined ? 1 : Number(maxAttempts), passing_score: passingScore === undefined ? 50 : Number(passingScore),
          is_published: isPublished === undefined ? 1 : isPublished ? 1 : 0, is_locked: isLocked ? 1 : 0,
          out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        }
      );
      newId.id = Number(ins.outBinds.out_id);

      for (const cid of classList.value) {
        await conn.execute(`INSERT INTO exam_classes (exam_id, class_id) VALUES (:eid, :cid)`, { eid: newId.id, cid });
      }

      for (const qid of qids) {
        await conn.execute(`INSERT INTO exam_questions (exam_id, question_id) VALUES (:eid, :qid)`, { eid: newId.id, qid });
      }
    });

    const created = await fetchExam(newId.id);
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
      title, description, classIds: classIdsRaw, teacherId: teacherIdRaw, duration,
      questions, questionIds, maxAttempts, passingScore, isPublished, isLocked,
      openAt, closeAt, shuffleQuestions, shuffleAnswers, showResultImmediately, allowReview,
    } = req.body;

    let classIds = classIdsRaw;
    if (classIds !== undefined && !Array.isArray(classIds)) { classIds = classIds ? [classIds] : []; }

    if (classIds !== undefined) {
      if (!Array.isArray(classIds) || classIds.length === 0) return res.status(400).json({ message: "classIds must be a non-empty array" });
      classIds = classIds.map(c => (typeof c === 'object' && c !== null) ? c._id : c);
      const plist = parsePositiveIntList(classIds);
      if (!plist.ok) return res.status(400).json({ message: "Invalid class id" });
      classIds = plist.value;
    }

    const teacherId = teacherIdRaw || req.user?.sub;
    if (teacherId !== undefined && teacherId !== null && teacherId !== "") {
      const tp = parsePositiveInt(teacherId);
      if (!tp.ok) return res.status(400).json({ message: "Invalid teacher id" });
    }

    if (openAt && closeAt && new Date(openAt) >= new Date(closeAt)) {
      return res.status(400).json({ message: "Thời gian không hợp lệ", error: "openAt phải nhỏ hơn closeAt" });
    }

    const qRaw = questionIds !== undefined ? questionIds : questions;
    let qids;
    if (qRaw !== undefined) {
      let qRawMapped = (Array.isArray(qRaw) ? qRaw : [qRaw]).map(c => (typeof c === 'object' && c !== null) ? c._id : c);
      const plist = parsePositiveIntList(qRawMapped);
      if (!plist.ok) return res.status(400).json({ message: "Invalid question id" });
      qids = plist.value;
    }

    await transaction(async (conn) => {
      const fields = [];
      const binds = { id: p.value };

      if (title !== undefined) { fields.push("title = :title"); binds.title = title; }
      if (description !== undefined) { fields.push("description = :description"); binds.description = description; }
      if (teacherIdRaw !== undefined || req.user?.sub) {
        const tid = teacherIdRaw || req.user?.sub;
        const tp = parsePositiveInt(tid);
        if (!tp.ok) throw Object.assign(new Error("Invalid teacher id"), { status: 400 });
        fields.push("teacher_id = :teacher_id"); binds.teacher_id = tp.value;
      }
      if (duration !== undefined) { fields.push("duration = :duration"); binds.duration = Number(duration); }
      if (openAt !== undefined) { fields.push("open_at = :open_at"); binds.open_at = new Date(openAt); }
      if (closeAt !== undefined) { fields.push("close_at = :close_at"); binds.close_at = new Date(closeAt); }
      if (shuffleQuestions !== undefined) { fields.push("shuffle_questions = :shuffle_questions"); binds.shuffle_questions = shuffleQuestions ? 1 : 0; }
      if (shuffleAnswers !== undefined) { fields.push("shuffle_answers = :shuffle_answers"); binds.shuffle_answers = shuffleAnswers ? 1 : 0; }
      if (showResultImmediately !== undefined) { fields.push("show_result_immediately = :show_result_immediately"); binds.show_result_immediately = showResultImmediately ? 1 : 0; }
      if (allowReview !== undefined) { fields.push("allow_review = :allow_review"); binds.allow_review = allowReview ? 1 : 0; }
      if (maxAttempts !== undefined) { fields.push("max_attempts = :max_attempts"); binds.max_attempts = Number(maxAttempts); }
      if (passingScore !== undefined) { fields.push("passing_score = :passing_score"); binds.passing_score = Number(passingScore); }
      if (isPublished !== undefined) { fields.push("is_published = :is_published"); binds.is_published = isPublished ? 1 : 0; }
      if (isLocked !== undefined) { fields.push("is_locked = :is_locked"); binds.is_locked = isLocked ? 1 : 0; }

      if (fields.length) {
        await conn.execute(`UPDATE exams SET ${fields.join(", ")} WHERE id = :id`, binds);
      }

      if (classIds) {
        await conn.execute(`DELETE FROM exam_classes WHERE exam_id = :id`, { id: p.value });
        for (const cid of classIds) {
          await conn.execute(`INSERT INTO exam_classes (exam_id, class_id) VALUES (:eid, :cid)`, { eid: p.value, cid });
        }
      }

      if (qids) {
        await conn.execute(`DELETE FROM exam_questions WHERE exam_id = :id`, { id: p.value });
        for (const qid of qids) {
          await conn.execute(`INSERT INTO exam_questions (exam_id, question_id) VALUES (:eid, :qid)`, { eid: p.value, qid });
        }
      }
    });

    const updated = await fetchExam(p.value);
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
    const del = await execute(`DELETE FROM exams WHERE id = :id`, { id: p.value });
    if (!del.rowsAffected) return res.status(404).json({ message: "Not found" });
    res.json({ deleted: true });
  } catch (e) {
    next(e);
  }
};

exports.getStatistics = async (req, res, next) => {
  try {
    const total = await execute(`SELECT COUNT(*) AS cnt FROM exams`);
    const published = await execute(`SELECT COUNT(*) AS cnt FROM exams WHERE is_published = 1`);
    const locked = await execute(`SELECT COUNT(*) AS cnt FROM exams WHERE is_locked = 1`);
    const dist = await execute(`SELECT class_id, COUNT(*) AS cnt FROM exam_classes GROUP BY class_id`);

    res.json({
      total: total.rows[0].cnt,
      published: published.rows[0].cnt,
      locked: locked.rows[0].cnt,
      classDistribution: (dist.rows || []).map((r) => ({ _id: r.class_id, count: r.cnt })),
    });
  } catch (e) {
    next(e);
  }
};