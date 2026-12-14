import { NextResponse } from 'next/server';
import { ensureDb, getSession, normalizeTags, pool } from '../../../../../lib/db';

export async function PUT(req, context) {
  await ensureDb();
  const { id } = await context.params;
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
      `UPDATE notes SET title = '${title}', content = '${content}', tags = '${tags}', is_pinned = ${isPinned}, is_public = ${isPublic}, updated_at = NOW() WHERE id = ${id} RETURNING *`
    );
    return NextResponse.json({ note: rows[0] });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(_req, context) {
  await ensureDb();
  const { id } = await context.params;
  const user = await getSession();
  if (!user?.is_admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    await pool.query(`DELETE FROM notes WHERE id = ${id}`);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
