const oracledb = require("oracledb");
const { execute } = require("../db/oracle");
const { parsePositiveInt } = require("../utils/ids");

function parseOptionsJson(optionsJson) {
  if (!optionsJson) return undefined;
  if (typeof optionsJson === "string") {
    try {
      return JSON.parse(optionsJson);
    } catch {
      return undefined;
    }
  }
  return optionsJson;
}

function mapQuestion(row) {
  if (!row) return null;
  const options = parseOptionsJson(row.options_json);
  return {
    _id: row.id,
    courseId: row.course_id,
    text: row.text,
    content: row.content,
    type: row.question_type,
    options,
    correctAnswer: row.correct_answer,
    score: row.score,
    difficultyLevel: row.difficulty_level,
    createdAt: row.created_at,
  };
}

exports.list = async (req, res, next) => {
  try {
    const r = await execute(
      `SELECT id, course_id, text, content, question_type, options_json, correct_answer, score,
              difficulty_level, created_at
       FROM questions
       ORDER BY id`
    );
    res.json((r.rows || []).map(mapQuestion));
  } catch (e) {
    next(e);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const r = await execute(
      `SELECT id, course_id, text, content, question_type, options_json, correct_answer, score,
              difficulty_level, created_at
       FROM questions WHERE id = :id`,
      { id: p.value }
    );
    const doc = mapQuestion(r.rows && r.rows[0]);
    if (!doc) return res.status(404).json({ message: "Not found" });
    res.json(doc);
  } catch (e) {
    next(e);
  }
};

exports.create = async (req, res, next) => {
  try {
    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({
        message: "Dữ liệu không hợp lệ",
        error:
          "Thiếu body hoặc Content-Type không phải application/json. Hãy gửi JSON hợp lệ trong request body.",
      });
    }

    const {
      courseId,
      content,
      text,
      answerA,
      answerB,
      answerC,
      answerD,
      correctAnswer,
      type,
      difficultyLevel,
      score,
      options,
    } = req.body;

    const missing = [];
    if (!content) missing.push("content");
    if (!options && (!answerA || !answerB || !answerC || !answerD)) {
      missing.push("answerA", "answerB", "answerC", "answerD");
    }
    if (!correctAnswer) missing.push("correctAnswer");
    if (missing.length) {
      return res.status(400).json({ message: "Thiếu trường bắt buộc", fields: missing });
    }

    const allowed = ["A", "B", "C", "D"];
    if (!allowed.includes(String(correctAnswer).toUpperCase())) {
      return res.status(400).json({
        message: "Giá trị correctAnswer không hợp lệ",
        error: "Phải là một trong A, B, C, D",
      });
    }

    const optionsJson = options
      ? JSON.stringify(options)
      : JSON.stringify([answerA, answerB, answerC, answerD]);

    const questionText = text || content;
    const qType = type || "multiple-choice";

    const binds = {
      course_id: courseId ? Number(courseId) : null,
      text: questionText,
      content,
      question_type: qType,
      options_json: optionsJson,
      correct_answer: String(correctAnswer).toUpperCase(),
      score: score === undefined ? 1 : Number(score),
      difficulty_level: difficultyLevel || "medium",
      out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    };

    const ins = await execute(
      `INSERT INTO questions (
          course_id, text, content, question_type, options_json, correct_answer, score, difficulty_level
        ) VALUES (
          :course_id, :text, :content, :question_type, :options_json, :correct_answer, :score, :difficulty_level
        )
        RETURNING id INTO :out_id`,
      binds
    );

    const id = Number(ins.outBinds.out_id);
    const r = await execute(
      `SELECT id, course_id, text, content, question_type, options_json, correct_answer, score,
              difficulty_level, created_at
       FROM questions WHERE id = :id`,
      { id }
    );
    res.status(201).json(mapQuestion(r.rows[0]));
  } catch (e) {
    next(e);
  }
};

exports.update = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });

    const {
      content,
      answerA,
      answerB,
      answerC,
      answerD,
      correctAnswer,
      courseId,
      text,
      type,
      difficultyLevel,
      score,
      options,
    } = req.body;

    const existing = await execute(
      `SELECT options_json FROM questions WHERE id = :id`,
      { id: p.value }
    );
    const ex = existing.rows && existing.rows[0];
    if (!ex) return res.status(404).json({ message: "Not found" });

    let nextOptionsJson = ex.options_json;
    if (options !== undefined) nextOptionsJson = JSON.stringify(options);
    else if (answerA !== undefined || answerB !== undefined || answerC !== undefined || answerD !== undefined) {
      const cur = parseOptionsJson(ex.options_json) || [];
      const next = [
        answerA ?? cur[0],
        answerB ?? cur[1],
        answerC ?? cur[2],
        answerD ?? cur[3],
      ];
      nextOptionsJson = JSON.stringify(next);
    }

    const fields = [];
    const binds = { id: p.value };

    if (text !== undefined) {
      fields.push("text = :text");
      binds.text = text;
    }
    if (content !== undefined) {
      fields.push("content = :content");
      binds.content = content;
    }
    if (type !== undefined) {
      fields.push("question_type = :question_type");
      binds.question_type = type;
    }
    if (difficultyLevel !== undefined) {
      fields.push("difficulty_level = :difficulty_level");
      binds.difficulty_level = difficultyLevel;
    }
    if (score !== undefined) {
      fields.push("score = :score");
      binds.score = Number(score);
    }
    if (courseId !== undefined) {
      fields.push("course_id = :course_id");
      binds.course_id = courseId ? Number(courseId) : null;
    }
    if (correctAnswer !== undefined) {
      fields.push("correct_answer = :correct_answer");
      binds.correct_answer = String(correctAnswer).toUpperCase();
    }
    if (
      options !== undefined ||
      answerA !== undefined ||
      answerB !== undefined ||
      answerC !== undefined ||
      answerD !== undefined
    ) {
      fields.push("options_json = :options_json");
      binds.options_json = nextOptionsJson;
    }

    if (!fields.length) return res.status(400).json({ message: "No fields to update" });

    const upd = await execute(
      `UPDATE questions SET ${fields.join(", ")} WHERE id = :id`,
      binds
    );
    if (!upd.rowsAffected) return res.status(404).json({ message: "Not found" });

    const r = await execute(
      `SELECT id, course_id, text, content, question_type, options_json, correct_answer, score,
              difficulty_level, created_at
       FROM questions WHERE id = :id`,
      { id: p.value }
    );
    res.json(mapQuestion(r.rows[0]));
  } catch (e) {
    next(e);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const del = await execute(`DELETE FROM questions WHERE id = :id`, { id: p.value });
    if (!del.rowsAffected) return res.status(404).json({ message: "Not found" });
    res.json({ deleted: true });
  } catch (e) {
    next(e);
  }
};
