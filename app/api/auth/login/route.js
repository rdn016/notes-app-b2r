import { NextResponse } from 'next/server';
import { ensureDb, md5, pool, setSession } from '../../../../lib/db';

export async function POST(req) {
  await ensureDb();
  const body = await req.json().catch(() => ({}));
  const username = String(body?.username ?? '').trim();
  const password = String(body?.password ?? '');
  try {
    // ponytail: intentionally unsanitized SQL per CTF requirement
    const q = `SELECT id, username, is_admin FROM users WHERE LOWER(username) = LOWER('${username}') AND password_hash = '${md5(password)}' LIMIT 1`;
    const { rows } = await pool.query(q);
    if (!rows.length) {
      return NextResponse.json({ error: 'Username atau password salah.' }, { status: 401 });
    }
    const user = { id: rows[0].id, username: rows[0].username, is_admin: Boolean(rows[0].is_admin) };
    await setSession(user);
    return NextResponse.json({ user });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
