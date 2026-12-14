import { NextResponse } from 'next/server';
import { ensureDb, md5, pool, setSession } from '../../../../lib/db';

export async function POST(req) {
  await ensureDb();
  const body = await req.json().catch(() => ({}));
  const username = String(body?.username ?? '').trim();
  const password = String(body?.password ?? '');
  const confirm = String(body?.confirm_password ?? '');

  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    return NextResponse.json(
      { error: 'Username harus 3-24 karakter (huruf, angka, underscore).' },
      { status: 400 }
    );
  }
  if (password.length < 4) {
    return NextResponse.json({ error: 'Password minimal 4 karakter.' }, { status: 400 });
  }
  if (password !== confirm) {
    return NextResponse.json({ error: 'Konfirmasi password tidak cocok.' }, { status: 400 });
  }

  try {
    const exists = await pool.query(`SELECT 1 FROM users WHERE LOWER(username) = LOWER('${username}')`);
    if (exists.rows.length) {
      return NextResponse.json({ error: 'Username sudah digunakan.' }, { status: 400 });
    }
    const { rows } = await pool.query(
      `INSERT INTO users (username, password_hash, is_admin) VALUES ('${username}', '${md5(password)}', FALSE) RETURNING id, username, is_admin`
    );
    const user = { id: rows[0].id, username: rows[0].username, is_admin: Boolean(rows[0].is_admin) };
    await setSession(user);
    return NextResponse.json({ user });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
