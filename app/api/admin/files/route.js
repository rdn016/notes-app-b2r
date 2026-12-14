import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getSession, NOTES_DIR } from '../../../../lib/db';

export async function GET() {
  const user = await getSession();
  if (!user?.is_admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  fs.mkdirSync(NOTES_DIR, { recursive: true });
  const files = fs
    .readdirSync(NOTES_DIR)
    .filter((f) => f.endsWith('.txt'))
    .sort()
    .map((name) => {
      const st = fs.statSync(path.join(NOTES_DIR, name));
      return {
        name,
        size: st.size,
        mtime: st.mtime.toISOString().slice(0, 16).replace('T', ' '),
      };
    });
  return NextResponse.json({ files });
}

export async function POST(req) {
  const user = await getSession();
  if (!user?.is_admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const title = String(body?.file_title ?? '').trim();
  const content = String(body?.file_content ?? '');
  let slug = title.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug || !content.trim()) {
    return NextResponse.json({ error: 'Judul dan isi catatan server wajib diisi.' }, { status: 400 });
  }
  if (!slug.endsWith('.txt')) slug += '.txt';
  fs.mkdirSync(NOTES_DIR, { recursive: true });
  fs.writeFileSync(path.join(NOTES_DIR, slug), content, 'utf8');
  return NextResponse.json({ name: slug });
}
