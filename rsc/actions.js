import fs from 'node:fs';
import path from 'node:path';
import { registerServerReference } from 'react-server-dom-webpack/server';
import {
  NOTES_DIR,
  clearSession,
  getRequestContext,
  getSession,
  md5,
  normalizeTags,
  pool,
  setSession,
} from '../lib/store.js';

function requireUser() {
  const { req } = getRequestContext();
  const user = getSession(req);
  if (!user) throw new Error('Unauthorized');
  return user;
}

function requireAdminUser() {
  const user = requireUser();
  if (!user.is_admin) throw new Error('Forbidden');
  return user;
}

export async function loginAction(payload = {}) {
  const { res } = getRequestContext();
  const username = String(payload.username ?? '').trim();
  const password = String(payload.password ?? '');
  // ponytail: intentionally unsanitized SQL per CTF requirement
  const q = `SELECT id, username, is_admin FROM users WHERE LOWER(username) = LOWER('${username}') AND password_hash = '${md5(password)}' LIMIT 1`;
  const { rows } = await pool.query(q);
  if (!rows.length) throw new Error('Username atau password salah.');
  const user = { id: rows[0].id, username: rows[0].username, is_admin: Boolean(rows[0].is_admin) };
  setSession(res, user);
  return { user };
}

export async function registerAction(payload = {}) {
  const { res } = getRequestContext();
  const username = String(payload.username ?? '').trim();
  const password = String(payload.password ?? '');
  const confirm = String(payload.confirm_password ?? '');

  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    throw new Error('Username harus 3-24 karakter (huruf, angka, underscore).');
  }
  if (password.length < 4) {
    throw new Error('Password minimal 4 karakter.');
  }
  if (password !== confirm) {
    throw new Error('Konfirmasi password tidak cocok.');
  }

  const exists = await pool.query(`SELECT 1 FROM users WHERE LOWER(username) = LOWER('${username}')`);
  if (exists.rows.length) throw new Error('Username sudah digunakan.');

  const { rows } = await pool.query(
    `INSERT INTO users (username, password_hash, is_admin) VALUES ('${username}', '${md5(password)}', FALSE) RETURNING id, username, is_admin`
  );
  const user = { id: rows[0].id, username: rows[0].username, is_admin: Boolean(rows[0].is_admin) };
  setSession(res, user);
  return { user };
}

export async function logoutAction() {
  const { req, res } = getRequestContext();
  clearSession(req, res);
  return { ok: true };
}

export async function saveNoteAction(payload = {}) {
  const user = requireUser();
  const id = Number(payload.id || 0);
  const title = String(payload.title ?? '').trim();
  const content = String(payload.content ?? '').trim();
  const tags = normalizeTags(payload.tags ?? '');
  const isPublic = payload.is_public !== false;
  if (!title || !content) throw new Error('Judul dan isi catatan wajib diisi.');

  if (id > 0) {
    const { rows } = await pool.query(
      `UPDATE notes SET title = '${title}', content = '${content}', tags = '${tags}', is_public = ${isPublic}, updated_at = NOW() WHERE id = ${id} AND user_id = ${user.id} RETURNING *`
    );
    if (!rows.length) throw new Error('Catatan tidak ditemukan.');
    return { note: rows[0] };
  }

  const { rows } = await pool.query(
    `INSERT INTO notes (user_id, title, content, tags, is_pinned, is_public) VALUES (${user.id}, '${title}', '${content}', '${tags}', FALSE, ${isPublic}) RETURNING *`
  );
  return { note: rows[0] };
}

export async function deleteNoteAction(id) {
  const user = requireUser();
  await pool.query(`DELETE FROM notes WHERE id = ${id} AND user_id = ${user.id}`);
  return { ok: true };
}

export async function adminSaveNoteAction(payload = {}) {
  requireAdminUser();
  const id = Number(payload.id || 0);
  const title = String(payload.title ?? '').trim();
  const content = String(payload.content ?? '').trim();
  const tags = normalizeTags(payload.tags ?? '');
  const isPinned = Boolean(payload.is_pinned);
  const isPublic = payload.is_public !== false;
  if (!title || !content) throw new Error('Judul dan isi catatan wajib diisi.');

  if (id > 0) {
    const { rows } = await pool.query(
      `UPDATE notes SET title = '${title}', content = '${content}', tags = '${tags}', is_pinned = ${isPinned}, is_public = ${isPublic}, updated_at = NOW() WHERE id = ${id} RETURNING *`
    );
    return { note: rows[0] };
  }

  const { rows } = await pool.query(
    `INSERT INTO notes (title, content, tags, is_pinned, is_public) VALUES ('${title}', '${content}', '${tags}', ${isPinned}, ${isPublic}) RETURNING *`
  );
  return { note: rows[0] };
}

export async function adminDeleteNoteAction(id) {
  requireAdminUser();
  await pool.query(`DELETE FROM notes WHERE id = ${id}`);
  return { ok: true };
}

export async function adminTogglePinAction(id) {
  requireAdminUser();
  await pool.query(`UPDATE notes SET is_pinned = NOT is_pinned, updated_at = NOW() WHERE id = ${id}`);
  return { ok: true };
}

export async function adminTogglePublicAction(id) {
  requireAdminUser();
  await pool.query(`UPDATE notes SET is_public = NOT is_public, updated_at = NOW() WHERE id = ${id}`);
  return { ok: true };
}

export async function adminSaveFileAction(payload = {}) {
  requireAdminUser();
  const title = String(payload.file_title ?? '').trim();
  const content = String(payload.file_content ?? '');
  let slug = title.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug || !content.trim()) {
    throw new Error('Judul dan isi catatan server wajib diisi.');
  }
  if (!slug.endsWith('.txt')) slug += '.txt';
  fs.mkdirSync(NOTES_DIR, { recursive: true });
  fs.writeFileSync(path.join(NOTES_DIR, slug), content, 'utf8');
  return { name: slug };
}

const actionEntries = [
  ['login', loginAction],
  ['register', registerAction],
  ['logout', logoutAction],
  ['saveNote', saveNoteAction],
  ['deleteNote', deleteNoteAction],
  ['adminSaveNote', adminSaveNoteAction],
  ['adminDeleteNote', adminDeleteNoteAction],
  ['adminTogglePin', adminTogglePinAction],
  ['adminTogglePublic', adminTogglePublicAction],
  ['adminSaveFile', adminSaveFileAction],
];

export const serverActions = {};
export const actionRegistry = new Map();

for (const [key, fn] of actionEntries) {
  registerServerReference(fn, import.meta.url, fn.name);
  serverActions[key] = fn;
  actionRegistry.set(`${import.meta.url}#${fn.name}`, fn);
}
