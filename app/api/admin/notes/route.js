import { NextResponse } from 'next/server';
import { ensureDb, getSession, normalizeTags, pool } from '../../../../lib/db';

export async function GET(req) {
  await ensureDb();
  const user = await getSession();
  if (!user?.is_admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { searchParams } = new URL(req.url);
  const filter = String(searchParams.get('filter') ?? 'all');
  const q = String(searchParams.get('q') ?? '').trim();
  try {
    let sql = 'SELECT n.*, u.username AS author FROM notes n LEFT JOIN users u ON u.id = n.user_id WHERE 1=1';
    if (filter === 'public') sql += ' AND n.is_public = TRUE';
    else if (filter === 'private') sql += ' AND n.is_public = FALSE';
    if (q !== '') {
      sql += ` AND (n.title ILIKE '%${q}%' OR n.content ILIKE '%${q}%' OR n.tags ILIKE '%${q}%')`;
    }
    sql += ' ORDER BY n.is_pinned DESC, n.updated_at DESC, n.id DESC';
    const { rows } = await pool.query(sql);
    const statsRes = await pool.query(
      'SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE is_public)::int AS pub, COUNT(*) FILTER (WHERE is_pinned)::int AS pinned FROM notes'
    );
    return NextResponse.json({ notes: rows, stats: statsRes.rows[0] });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req) {
  await ensureDb();
  const user = await getSession();
  if (!user?.is_admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const title = String(body?.title ?? '').trim();
  const content = String(body?.content ?? '').trim();
  const tags = normalizeTags(body?.tags ?? '');
  const isPinned = Boolean(body?.is_pinned);
  const isPublic = body?.is_public !== false;
  if (!title || !content) {
    return NextResponse.json({ error: 'Judul dan isi catatan wajib diisi.' }, { status: 400 });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO notes (title, content, tags, is_pinned, is_public) VALUES ('${title}', '${content}', '${tags}', ${isPinned}, ${isPublic}) RETURNING *`
    );
    return NextResponse.json({ note: rows[0] });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
