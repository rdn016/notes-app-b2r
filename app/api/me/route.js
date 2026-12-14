import { NextResponse } from 'next/server';
import { ensureDb, getSession } from '../../../lib/db';

export async function GET() {
  await ensureDb();
  return NextResponse.json({ user: await getSession() });
}
