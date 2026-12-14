import NotesApp from './NotesApp';
import { ensureDb, getSession, pool } from '../lib/db';

export const dynamic = 'force-dynamic';

export default async function HomePageWrapper() {
  await ensureDb();
  const user = await getSession();
  const cond = user ? `(n.is_public = TRUE OR n.user_id = ${user.id})` : 'n.is_public = TRUE';
  const { rows } = await pool.query(
    `SELECT n.*, u.username AS author FROM notes n LEFT JOIN users u ON u.id = n.user_id WHERE ${cond} ORDER BY n.is_pinned DESC, n.updated_at DESC, n.id DESC`
  );
  const initialNotes = JSON.parse(JSON.stringify(rows));
  return <NotesApp initialPath="/" initialUser={user} initialNotes={initialNotes} />;
}
