import { NextResponse } from 'next/server';
import { ensureDb, getSession, normalizeTags, pool } from '../../../../lib/db';

export async function GET(_req, context) {
  await ensureDb();
  const { id } = await context.params;
  const user = await getSession();
  try {
    const cond = user ? `(n.is_public = TRUE OR n.user_id = ${user.id})` : 'n.is_public = TRUE';
    const { rows } = await pool.query(
      `SELECT n.*, u.username AS author FROM notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.id = ${id} AND ${cond}`
    );
    if (!rows.length) return NextResponse.json({ error: 'Catatan tidak ditemukan.' }, { status: 404 });
    return NextResponse.json({ note: rows[0] });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PUT(req, context) {
  await ensureDb();
  const { id } = await context.params;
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
      `UPDATE notes SET title = '${title}', content = '${content}', tags = '${tags}', is_public = ${isPublic}, updated_at = NOW() WHERE id = ${id} AND user_id = ${user.id} RETURNING *`
    );
    if (!rows.length) return NextResponse.json({ error: 'Catatan tidak ditemukan.' }, { status: 404 });
    return NextResponse.json({ note: rows[0] });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(_req, context) {
  await ensureDb();
  const { id } = await context.params;
  const user = await getSession();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    await pool.query(`DELETE FROM notes WHERE id = ${id} AND user_id = ${user.id}`);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
