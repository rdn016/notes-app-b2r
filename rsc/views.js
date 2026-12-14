import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { NOTES_DIR, parseTags, pool } from '../lib/store.js';
import { serverActions } from './actions.js';

const h = React.createElement;
const fmtDate = (iso) => (iso ? String(iso).slice(0, 16).replace('T', ' ') : '');

function NoteDetailServerView({ note }) {
  if (!note) return null;
  const tags = parseTags(note.tags);
  return h(
    'div',
    { className: 'rsc-note-detail' },
    h(
      'div',
      { className: 'row-between' },
      h('h1', null, note.title),
      h(
        'div',
        { className: 'row' },
        h('span', { className: 'badge' }, note.author ? `@${note.author}` : 'Jurnal'),
        note.is_pinned ? h('span', { className: 'badge' }, 'Pinned') : null,
        !note.is_public ? h('span', { className: 'badge' }, 'Privat') : null
      )
    ),
    h('div', { className: 'note-body', style: { whiteSpace: 'pre-wrap' } }, note.content),
    h(
      'div',
      { className: 'meta row-between' },
      h(
        'div',
        { className: 'tags' },
        tags.map((t) => h('span', { key: t, className: 'tag' }, `#${t}`))
      ),
      h('time', null, fmtDate(note.updated_at))
    )
  );
}

function ServerFileContentView({ name, content }) {
  return h(
    'section',
    { className: 'card' },
    h(
      'div',
      { className: 'row-between' },
      h('h2', null, name),
      h('span', { className: 'badge' }, 'Server File')
    ),
    h('pre', { className: 'file-content' }, content)
  );
}

export async function buildRscPayload({ view = 'home', query = {}, user = null }) {
  const base = { user, actions: serverActions };

  if (view === 'me') {
    return base;
  }

  if (view === 'detail') {
    const id = String(query.id ?? '');
    const cond = user ? `(n.is_public = TRUE OR n.user_id = ${user.id})` : 'n.is_public = TRUE';
    const { rows } = await pool.query(
      `SELECT n.*, u.username AS author FROM notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.id = ${id} AND ${cond}`
    );
    if (!rows.length) {
      return { ...base, detailNote: null, serverView: null, error: 'Catatan tidak ditemukan.' };
    }
    const note = rows[0];
    return {
      ...base,
      detailNote: note,
      serverView: h(NoteDetailServerView, { note }),
    };
  }

  if (view === 'admin') {
    if (!user?.is_admin) {
      return { ...base, error: 'Forbidden' };
    }
    const filter = String(query.filter ?? 'all');
    const q = String(query.q ?? '').trim();
    const selectedFile = String(query.file ?? '');

    let sql = 'SELECT n.*, u.username AS author FROM notes n LEFT JOIN users u ON u.id = n.user_id WHERE 1=1';
    if (filter === 'public') sql += ' AND n.is_public = TRUE';
    else if (filter === 'private') sql += ' AND n.is_public = FALSE';
    if (q !== '') {
      sql += ` AND (n.title ILIKE '%${q}%' OR n.content ILIKE '%${q}%' OR n.tags ILIKE '%${q}%')`;
    }
    sql += ' ORDER BY n.is_pinned DESC, n.updated_at DESC, n.id DESC';
    const { rows } = await pool.query(sql);
    const statsRes = await pool.query(
      'SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE is_public)::int AS pub, COUNT(*) FILTER (WHERE is_pinned)::int AS pinned FROM notes'
    );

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

    let fileContent = '';
    let serverView = null;
    let fileError = '';
    if (selectedFile) {
      try {
        fileContent = fs.readFileSync(path.join(NOTES_DIR, selectedFile), 'utf8');
        serverView = h(ServerFileContentView, { name: selectedFile, content: fileContent });
      } catch {
        fileError = `Gagal membaca file: ${selectedFile}`;
      }
    }

    return {
      ...base,
      notes: rows,
      stats: statsRes.rows[0],
      files,
      fileContent,
      serverView,
      error: fileError || undefined,
    };
  }

  const q = String(query.q ?? '').trim();
  const tag = String(query.tag ?? '').trim();
  let sql = 'SELECT n.*, u.username AS author FROM notes n LEFT JOIN users u ON u.id = n.user_id WHERE ';
  sql += user ? `(n.is_public = TRUE OR n.user_id = ${user.id})` : 'n.is_public = TRUE';
  if (q !== '') {
    sql += ` AND (n.title ILIKE '%${q}%' OR n.content ILIKE '%${q}%' OR n.tags ILIKE '%${q}%')`;
  }
  if (tag !== '') {
    sql += ` AND (',' || n.tags || ',') LIKE '%,${tag},%'`;
  }
  sql += ' ORDER BY n.is_pinned DESC, n.updated_at DESC, n.id DESC';
  const { rows } = await pool.query(sql);

  const tagSql = user
    ? `SELECT tags FROM notes WHERE (is_public = TRUE OR user_id = ${user.id}) AND tags != ''`
    : `SELECT tags FROM notes WHERE is_public = TRUE AND tags != ''`;
  const tagRows = await pool.query(tagSql);
  const tagSet = new Set();
  for (const r of tagRows.rows) {
    for (const t of parseTags(r.tags)) tagSet.add(t);
  }

  return {
    ...base,
    notes: rows,
    tags: [...tagSet].sort(),
  };
}
