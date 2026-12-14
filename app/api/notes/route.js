import { NextResponse } from 'next/server';
import { ensureDb, getSession, normalizeTags, parseTags, pool } from '../../../lib/db';

export async function GET(req) {
  await ensureDb();
  const user = await getSession();
  const { searchParams } = new URL(req.url);
  const q = String(searchParams.get('q') ?? '').trim();
  const tag = String(searchParams.get('tag') ?? '').trim();
  try {
    let sql = 'SELECT n.*, u.username AS author FROM notes n LEFT JOIN users u ON u.id = n.user_id WHERE ';
    sql += user ? `(n.is_public = TRUE OR n.user_id = ${user.id})` : 'n.is_public = TRUE';
    if (q !== '') {
      sql += ` AND (n.title ILIKE '%${q}%' OR n.content ILIKE '%${q}%' OR n.tags ILIKE '%${q}%')`;
    }
    if (tag !== '') {
      sql += ` AND (',' || n.tags || ',') LIKE '%,${tag},%'`;
    }
    sql += ' ORDER BY n.is_pinned DESC, n.updated_at DESC, n.id DESC';
    const { rows } = await pool.query(sql);

    const tagSql = user
      ? `SELECT tags FROM notes WHERE (is_public = TRUE OR user_id = ${user.id}) AND tags != ''`
      : `SELECT tags FROM notes WHERE is_public = TRUE AND tags != ''`;
    const tagRows = await pool.query(tagSql);
    const tagSet = new Set();
    for (const r of tagRows.rows) {
      for (const t of parseTags(r.tags)) tagSet.add(t);
    }
    return NextResponse.json({ notes: rows, tags: [...tagSet].sort() });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req) {
  await ensureDb();
  const user = await getSession();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const title = String(body?.title ?? '').trim();
  const content = String(body?.content ?? '').trim();
  const tags = normalizeTags(body?.tags ?? '');
  const isPublic = body?.is_public !== false;
  if (!title || !content) {
    return NextResponse.json({ error: 'Judul dan isi catatan wajib diisi.' }, { status: 400 });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO notes (user_id, title, content, tags, is_pinned, is_public) VALUES (${user.id}, '${title}', '${content}', '${tags}', FALSE, ${isPublic}) RETURNING *`
    );
    return NextResponse.json({ note: rows[0] });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
