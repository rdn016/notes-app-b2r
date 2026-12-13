import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import pg from 'pg';

const { Pool } = pg;
const PORT = Number(process.env.PORT || 3000);
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://notes_app:notes_app@127.0.0.1:5432/notes_app';
const NOTES_DIR = path.resolve('data/notes');
const FLAG_FILE = path.resolve('flag.txt');

const pool = new Pool({ connectionString: DATABASE_URL });
const sessions = new Map();

const md5 = (v) => crypto.createHash('md5').update(String(v)).digest('hex');

const parseCookies = (header = '') =>
  Object.fromEntries(
    header
      .split(';')
      .map((c) => c.trim())
      .filter(Boolean)
      .map((c) => {
        const i = c.indexOf('=');
        return i === -1 ? [c, ''] : [c.slice(0, i), decodeURIComponent(c.slice(i + 1))];
      })
  );

const normalizeTags = (raw = '') =>
  [...new Set(String(raw).split(',').map((t) => t.trim()).filter(Boolean))].join(',');

const parseTags = (raw = '') =>
  String(raw).split(',').map((t) => t.trim()).filter(Boolean);

function getSession(req) {
  const sid = parseCookies(req.headers.cookie).sid;
  return sid ? sessions.get(sid) || null : null;
}

function setSession(res, data) {
  const sid = crypto.randomBytes(32).toString('hex');
  sessions.set(sid, data);
  res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; Path=/; SameSite=Lax`);
}

function clearSession(req, res) {
  const sid = parseCookies(req.headers.cookie).sid;
  if (sid) sessions.delete(sid);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
}

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      is_admin BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS notes (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '',
      is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
      is_public BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS flag (
      id SERIAL PRIMARY KEY,
      flag TEXT NOT NULL
    );
  `);

  await pool.query(`
    INSERT INTO users (username, password_hash, is_admin)
    VALUES ('admin', '613604bf907ae260ff021c29f17d85fa', TRUE)
    ON CONFLICT (username) DO NOTHING
  `);

  const flagCount = await pool.query('SELECT COUNT(*)::int AS c FROM flag');
  if (flagCount.rows[0].c === 0) {
    const flagText = fs.existsSync(FLAG_FILE) ? fs.readFileSync(FLAG_FILE, 'utf8').trim() : 'SCM{flag}';
    await pool.query(`INSERT INTO flag (flag) VALUES ('${flagText.replace(/'/g, "''")}')`);
  }

  const notesCount = await pool.query('SELECT COUNT(*)::int AS c FROM notes');
  if (notesCount.rows[0].c === 0) {
    const seeds = [
      [
        'Hari ke-14: Katanya Cuma Nyaman',
        'Tiga bulan terakhir rasanya kayak lagi jalan bareng menuju sesuatu yang pasti. Tiap malam telponan sampai ketiduran, tiap akhir pekan selalu ada aja alasan buat ketemu di kedai kopi langganan.\n\nTadi sore akhirnya aku beranikan diri nanya, "Kita ini sebenernya apa?"\nJawabannya singkat, tenang, tapi langsung bikin dada sesak: "Aku nyaman banget sama kamu, tapi aku belum siap punya hubungan sama siapa-siapa."\n\nTernyata selama ini aku bukan tujuan, cuma tempat singgah pas dia lagi sepi.',
        'jurnal,php,curhat',
        true,
        true,
      ],
      [
        'Pesan yang Cuma Dibaca',
        'Pagi ini kirim pesan singkat: "Jangan lupa sarapan ya."\nCentang biru dari jam 08.12, sampai malam nggak ada balasan. Tapi story-nya baru update lagi ketawa-ketawa bareng teman kantornya.\n\nNggak marah sih, cuma akhirnya sadar: kalau seseorang memang mau, sibuk kayak apa pun pasti ada satu menit buat balas. Yang nggak ada itu bukan waktunya, tapi niatnya.',
        'jurnal,php,realita',
        false,
        true,
      ],
      [
        'Belajar Berhenti Berharap',
        'Hari ini akhirnya aku mute notifikasi chat-nya dan hapus kontak pintasan di layar utama. Berat banget di awal, tangan masih refleks buka aplikasi tiap beberapa menit sekali.\n\nTapi anehnya, malam ini kepala terasa jauh lebih tenang. Nggak ada lagi overthinking nunggu balasan atau nebak-nebak arti emotikon. Mungkin kena PHP kali ini memang mahal bayarannya, tapi setidaknya aku belajar satu hal: jangan pernah kasih perlakuan prioritas ke orang yang cuma anggap kita pilihan cadangan.',
        'jurnal,moveon,refleksi',
        false,
        true,
      ],
    ];
    for (const [title, content, tags, pinned, pub] of seeds) {
      await pool.query(
        'INSERT INTO notes (title, content, tags, is_pinned, is_public) VALUES ($1, $2, $3, $4, $5)',
        [title, content, tags, pinned, pub]
      );
    }
  }
}

const app = express();
app.use(express.json());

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
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Not found' });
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
