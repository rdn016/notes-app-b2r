import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

const hasReactServerCondition = process.execArgv.some(
  (arg, i, arr) => arg === '--conditions=react-server' || (arg === '--conditions' && arr[i + 1] === 'react-server')
);

if (!hasReactServerCondition) {
  const res = spawnSync(
    process.execPath,
    ['--conditions', 'react-server', ...process.execArgv, ...process.argv.slice(1)],
    { stdio: 'inherit' }
  );
  process.exit(res.status ?? 1);
}

const { renderToPipeableStream, decodeReply, decodeAction } = await import('react-server-dom-webpack/server');
const {
  PORT,
  NOTES_DIR,
  pool,
  md5,
  normalizeTags,
  parseTags,
  getSession,
  setSession,
  clearSession,
  requestContext,
  initDb,
} = await import('./lib/store.js');
const { actionRegistry } = await import('./rsc/actions.js');
const { buildRscPayload } = await import('./rsc/views.js');

const app = express();
app.use(express.json());

function sendFlight(res, model, status = 200) {
  res.status(status);
  res.setHeader('Content-Type', 'text/x-component; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const { pipe } = renderToPipeableStream(model, {}, {
    onError(err) {
      console.error('RSC stream error:', err);
    },
  });
  pipe(res);
}

async function readRscBody(req) {
  const ct = String(req.headers['content-type'] || '');
  if (ct.includes('multipart/form-data')) {
    const webReq = new Request('http://localhost/rsc', {
      method: 'POST',
      headers: req.headers,
      body: req,
      duplex: 'half',
    });
    return await webReq.formData();
  }
  return typeof req.body === 'string' ? req.body : '';
}

app.get('/rsc', async (req, res) => {
  try {
    const payload = await buildRscPayload({
      view: String(req.query.view || 'home'),
      query: req.query,
      user: getSession(req),
    });
    sendFlight(res, payload);
  } catch (err) {
    sendFlight(res, { user: getSession(req), error: err.message }, 500);
  }
});

app.post('/rsc', express.text({ type: 'text/plain', limit: '2mb' }), async (req, res) => {
  try {
    const body = await readRscBody(req);
    const actionId = req.headers['rsc-action'] ? String(req.headers['rsc-action']) : '';

    if (actionId) {
      const fn = actionRegistry.get(actionId);
      if (!fn) {
        return sendFlight(res, { ok: false, error: `Unknown server action: ${actionId}` }, 404);
      }
      const args = await decodeReply(body, {});
      const result = await requestContext.run({ req, res }, () =>
        fn(...(Array.isArray(args) ? args : [args]))
      );
      return sendFlight(res, { ok: true, result });
    }

    if (body instanceof FormData) {
      const action = await decodeAction(body, {});
      if (!action) {
        return sendFlight(res, { ok: false, error: 'Missing server action' }, 400);
      }
      const result = await requestContext.run({ req, res }, () => action());
      return sendFlight(res, { ok: true, result });
    }

    return sendFlight(res, { ok: false, error: 'Invalid RSC action request' }, 400);
  } catch (err) {
    return sendFlight(res, { ok: false, error: err.message || 'Server action failed' }, 400);
  }
});

// Auth & current user
app.get('/api/me', (req, res) => {
  res.json({ user: getSession(req) });
});

app.post('/api/auth/login', async (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  try {
    // ponytail: intentionally unsanitized SQL per CTF requirement
    const q = `SELECT id, username, is_admin FROM users WHERE LOWER(username) = LOWER('${username}') AND password_hash = '${md5(password)}' LIMIT 1`;
    const { rows } = await pool.query(q);
    if (!rows.length) {
      return res.status(401).json({ error: 'Username atau password salah.' });
    }
    const user = { id: rows[0].id, username: rows[0].username, is_admin: Boolean(rows[0].is_admin) };
    setSession(res, user);
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/register', async (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const confirm = String(req.body?.confirm_password ?? '');

  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    return res.status(400).json({ error: 'Username harus 3-24 karakter (huruf, angka, underscore).' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'Password minimal 4 karakter.' });
  }
  if (password !== confirm) {
    return res.status(400).json({ error: 'Konfirmasi password tidak cocok.' });
  }

  try {
    const exists = await pool.query(`SELECT 1 FROM users WHERE LOWER(username) = LOWER('${username}')`);
    if (exists.rows.length) {
      return res.status(400).json({ error: 'Username sudah digunakan.' });
    }
    const { rows } = await pool.query(
      `INSERT INTO users (username, password_hash, is_admin) VALUES ('${username}', '${md5(password)}', FALSE) RETURNING id, username, is_admin`
    );
    const user = { id: rows[0].id, username: rows[0].username, is_admin: Boolean(rows[0].is_admin) };
    setSession(res, user);
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/logout', (req, res) => {
  clearSession(req, res);
  res.json({ ok: true });
});

// Public / user notes
app.get('/api/notes', async (req, res) => {
  const user = getSession(req);
  const q = String(req.query.q ?? '').trim();
  const tag = String(req.query.tag ?? '').trim();
  try {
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
    res.json({ notes: rows, tags: [...tagSet].sort() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/notes/:id', async (req, res) => {
  const user = getSession(req);
  try {
    const cond = user ? `(n.is_public = TRUE OR n.user_id = ${user.id})` : 'n.is_public = TRUE';
    const { rows } = await pool.query(
      `SELECT n.*, u.username AS author FROM notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.id = ${req.params.id} AND ${cond}`
    );
    if (!rows.length) return res.status(404).json({ error: 'Catatan tidak ditemukan.' });
    res.json({ note: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/notes', async (req, res) => {
  const user = getSession(req);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const title = String(req.body?.title ?? '').trim();
  const content = String(req.body?.content ?? '').trim();
  const tags = normalizeTags(req.body?.tags ?? '');
  const isPublic = req.body?.is_public !== false;
  if (!title || !content) return res.status(400).json({ error: 'Judul dan isi catatan wajib diisi.' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO notes (user_id, title, content, tags, is_pinned, is_public) VALUES (${user.id}, '${title}', '${content}', '${tags}', FALSE, ${isPublic}) RETURNING *`
    );
    res.json({ note: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/notes/:id', async (req, res) => {
  const user = getSession(req);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  const title = String(req.body?.title ?? '').trim();
  const content = String(req.body?.content ?? '').trim();
  const tags = normalizeTags(req.body?.tags ?? '');
  const isPublic = req.body?.is_public !== false;
  if (!title || !content) return res.status(400).json({ error: 'Judul dan isi catatan wajib diisi.' });
  try {
    const { rows } = await pool.query(
      `UPDATE notes SET title = '${title}', content = '${content}', tags = '${tags}', is_public = ${isPublic}, updated_at = NOW() WHERE id = ${req.params.id} AND user_id = ${user.id} RETURNING *`
    );
    if (!rows.length) return res.status(404).json({ error: 'Catatan tidak ditemukan.' });
    res.json({ note: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/notes/:id', async (req, res) => {
  const user = getSession(req);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  try {
    await pool.query(`DELETE FROM notes WHERE id = ${req.params.id} AND user_id = ${user.id}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin middleware & routes
function requireAdmin(req, res, next) {
  const user = getSession(req);
  if (!user?.is_admin) return res.status(403).json({ error: 'Forbidden' });
  next();
}

app.get('/api/admin/notes', requireAdmin, async (req, res) => {
  const filter = String(req.query.filter ?? 'all');
  const q = String(req.query.q ?? '').trim();
  try {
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
    res.json({ notes: rows, stats: statsRes.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/notes', requireAdmin, async (req, res) => {
  const title = String(req.body?.title ?? '').trim();
  const content = String(req.body?.content ?? '').trim();
  const tags = normalizeTags(req.body?.tags ?? '');
  const isPinned = Boolean(req.body?.is_pinned);
  const isPublic = req.body?.is_public !== false;
  if (!title || !content) return res.status(400).json({ error: 'Judul dan isi catatan wajib diisi.' });
  try {
    const { rows } = await pool.query(
      `INSERT INTO notes (title, content, tags, is_pinned, is_public) VALUES ('${title}', '${content}', '${tags}', ${isPinned}, ${isPublic}) RETURNING *`
    );
    res.json({ note: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/admin/notes/:id', requireAdmin, async (req, res) => {
  const title = String(req.body?.title ?? '').trim();
  const content = String(req.body?.content ?? '').trim();
  const tags = normalizeTags(req.body?.tags ?? '');
  const isPinned = Boolean(req.body?.is_pinned);
  const isPublic = req.body?.is_public !== false;
  if (!title || !content) return res.status(400).json({ error: 'Judul dan isi catatan wajib diisi.' });
  try {
    const { rows } = await pool.query(
      `UPDATE notes SET title = '${title}', content = '${content}', tags = '${tags}', is_pinned = ${isPinned}, is_public = ${isPublic}, updated_at = NOW() WHERE id = ${req.params.id} RETURNING *`
    );
    res.json({ note: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/notes/:id', requireAdmin, async (req, res) => {
  try {
    await pool.query(`DELETE FROM notes WHERE id = ${req.params.id}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/notes/:id/toggle-pin', requireAdmin, async (req, res) => {
  try {
    await pool.query(`UPDATE notes SET is_pinned = NOT is_pinned, updated_at = NOW() WHERE id = ${req.params.id}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/notes/:id/toggle-public', requireAdmin, async (req, res) => {
  try {
    await pool.query(`UPDATE notes SET is_public = NOT is_public, updated_at = NOW() WHERE id = ${req.params.id}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/files', requireAdmin, (_req, res) => {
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
  res.json({ files });
});

app.get('/api/admin/files/content', requireAdmin, (req, res) => {
  const file = String(req.query.file ?? '');
  if (!file) return res.status(400).json({ error: 'Nama file kosong.' });
  try {
    const content = fs.readFileSync(path.join(NOTES_DIR, file), 'utf8');
    res.json({ name: file, content });
  } catch {
    res.status(404).json({ error: `Gagal membaca file: ${file}` });
  }
});

app.post('/api/admin/files', requireAdmin, (req, res) => {
  const title = String(req.body?.file_title ?? '').trim();
  const content = String(req.body?.file_content ?? '');
  let slug = title.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug || !content.trim()) {
    return res.status(400).json({ error: 'Judul dan isi catatan server wajib diisi.' });
  }
  if (!slug.endsWith('.txt')) slug += '.txt';
  fs.mkdirSync(NOTES_DIR, { recursive: true });
  fs.writeFileSync(path.join(NOTES_DIR, slug), content, 'utf8');
  res.json({ name: slug });
});

// Static frontend
const distDir = path.resolve('dist');
app.use(express.static(distDir));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/rsc')) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.sendFile(path.join(distDir, 'index.html'));
});

initDb()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`notes-app listening on http://0.0.0.0:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to init DB:', err);
    process.exit(1);
  });
