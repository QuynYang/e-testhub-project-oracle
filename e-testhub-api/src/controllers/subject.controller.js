const oracledb = require("oracledb");
const { execute } = require("../db/oracle");
const { parsePositiveInt } = require("../utils/ids");

function mapSubject(row) {
  if (!row) return null;
  return {
    _id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
  };
}

exports.list = async (req, res, next) => {
  try {
    const r = await execute(
      `SELECT id, code, name, description, created_at
       FROM subjects
       ORDER BY id`
    );
    res.json((r.rows || []).map(mapSubject));
  } catch (e) {
    next(e);
  }
};

exports.getById = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const r = await execute(
      `SELECT id, code, name, description, created_at
       FROM subjects WHERE id = :id`,
      { id: p.value }
    );
    const doc = mapSubject(r.rows && r.rows[0]);
    if (!doc) return res.status(404).json({ message: "Not found" });
    res.json(doc);
  } catch (e) {
    next(e);
  }
};

exports.create = async (req, res, next) => {
  try {
    const { name, code, description } = req.body;
    if (!name || !code)
      return res.status(400).json({ message: "Missing name or code" });

    const dup = await execute(`SELECT id FROM subjects WHERE code = :code`, {
      code,
    });
    if (dup.rows && dup.rows.length) {
      return res.status(409).json({ message: "Subject code already exists" });
    }

    const ins = await execute(
      `INSERT INTO subjects (code, name, description)
       VALUES (:code, :name, :description)
       RETURNING id INTO :out_id`,
      {
        code,
        name,
        description: description || null,
        out_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    const id = Number(ins.outBinds.out_id);
    const r = await execute(
      `SELECT id, code, name, description, created_at FROM subjects WHERE id = :id`,
      { id }
    );
    res.status(201).json(mapSubject(r.rows[0]));
  } catch (e) {
    next(e);
  }
};

exports.update = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });

    const { name, code, description } = req.body;
    const fields = [];
    const binds = { id: p.value };
    if (name !== undefined) {
      fields.push("name = :name");
      binds.name = name;
    }
    if (code !== undefined) {
      fields.push("code = :code");
      binds.code = code;
    }
    if (description !== undefined) {
      fields.push("description = :description");
      binds.description = description;
    }
    if (!fields.length) {
      return res.status(400).json({ message: "No fields to update" });
    }

    const upd = await execute(
      `UPDATE subjects SET ${fields.join(", ")} WHERE id = :id`,
      binds
    );
    if (!upd.rowsAffected) return res.status(404).json({ message: "Not found" });

    const r = await execute(
      `SELECT id, code, name, description, created_at FROM subjects WHERE id = :id`,
      { id: p.value }
    );
    res.json(mapSubject(r.rows[0]));
  } catch (e) {
    next(e);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const p = parsePositiveInt(req.params.id);
    if (!p.ok) return res.status(400).json({ message: p.error });
    const del = await execute(`DELETE FROM subjects WHERE id = :id`, { id: p.value });
    if (!del.rowsAffected) return res.status(404).json({ message: "Not found" });
    res.json({ deleted: true });
  } catch (e) {
    next(e);
  }
};
