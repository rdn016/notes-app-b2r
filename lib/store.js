import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const { Pool } = pg;

export const PORT = Number(process.env.PORT || 3000);
export const DATABASE_URL = process.env.DATABASE_URL || 'postgres://notes_app:***@127.0.0.1:5432/notes_app';
export const NOTES_DIR = path.resolve('data/notes');
export const FLAG_FILE = path.resolve('flag.txt');

export const pool = new Pool({ connectionString: DATABASE_URL });
export const sessions = new Map();
export const requestContext = new AsyncLocalStorage();

export const md5 = (v) => crypto.createHash('md5').update(String(v)).digest('hex');

export const parseCookies = (header = '') =>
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

export const normalizeTags = (raw = '') =>
  [...new Set(String(raw).split(',').map((t) => t.trim()).filter(Boolean))].join(',');

export const parseTags = (raw = '') =>
  String(raw).split(',').map((t) => t.trim()).filter(Boolean);

export function getSession(req) {
  const sid = parseCookies(req.headers.cookie).sid;
  return sid ? sessions.get(sid) || null : null;
}

export function setSession(res, data) {
  const sid = crypto.randomBytes(32).toString('hex');
  sessions.set(sid, data);
  res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; Path=/; SameSite=Lax`);
}

export function clearSession(req, res) {
  const sid = parseCookies(req.headers.cookie).sid;
  if (sid) sessions.delete(sid);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
}

export function getRequestContext() {
  const ctx = requestContext.getStore();
  if (!ctx) throw new Error('Missing request context');
  return ctx;
}

export async function initDb() {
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
