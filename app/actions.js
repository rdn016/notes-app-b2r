'use server';

export async function pingNoteServer() {
  return { ok: true, ts: Date.now() };
}
