import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getSession, NOTES_DIR } from '../../../../../lib/db';

export async function GET(req) {
  const user = await getSession();
  if (!user?.is_admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { searchParams } = new URL(req.url);
  const file = String(searchParams.get('file') ?? '');
  if (!file) return NextResponse.json({ error: 'Nama file kosong.' }, { status: 400 });
  try {
    const content = fs.readFileSync(path.join(NOTES_DIR, file), 'utf8');
    return NextResponse.json({ name: file, content });
  } catch {
    return NextResponse.json({ error: `Gagal membaca file: ${file}` }, { status: 404 });
  }
}
