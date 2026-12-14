import { NextResponse } from 'next/server';
import { ensureDb, getSession, pool } from '../../../../../../lib/db';

export async function POST(_req, context) {
  await ensureDb();
  const { id } = await context.params;
  const user = await getSession();
  if (!user?.is_admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    await pool.query(`UPDATE notes SET is_pinned = NOT is_pinned, updated_at = NOW() WHERE id = ${id}`);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
