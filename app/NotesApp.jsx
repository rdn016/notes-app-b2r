'use client';

import { useEffect, useState } from 'react';
import { pingNoteServer } from './actions';

const parseTags = (raw) =>
  (raw || '').split(',').map((t) => t.trim()).filter(Boolean);

const fmtDate = (iso) => (iso ? String(iso).slice(0, 16).replace('T', ' ') : '');

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export default function NotesApp({ initialPath = '/', initialUser = null, initialNotes = null }) {
  const [loc, setLoc] = useState(initialPath);
  const [user, setUser] = useState(initialUser);

  const navigate = (to) => {
    if (to !== window.location.pathname + window.location.search) {
      window.history.pushState({}, '', to);
    }
    setLoc(to);
  };

  useEffect(() => {
    setLoc(window.location.pathname + window.location.search);
    const onPop = () => setLoc(window.location.pathname + window.location.search);
    window.addEventListener('popstate', onPop);
    pingNoteServer().catch(() => {});
    api('/api/me')
      .then((d) => setUser(d.user))
      .catch(() => setUser(null));
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const url = new URL(loc, 'http://localhost');
  const pathname = url.pathname;
  const params = url.searchParams;

  const handleLogout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    setUser(null);
    navigate('/');
  };

  if (pathname === '/login' || pathname === '/register') {
    return (
      <AuthPage
        initialMode={pathname === '/register' || params.get('mode') === 'register' ? 'register' : 'login'}
        user={user}
        onAuth={(u) => {
          setUser(u);
          navigate(u.is_admin ? '/admin' : '/?msg=welcome');
        }}
        navigate={navigate}
      />
    );
  }

  if (pathname === '/admin') {
    return <AdminPage user={user} onLogout={handleLogout} navigate={navigate} params={params} />;
  }

  return <HomePage user={user} onLogout={handleLogout} navigate={navigate} params={params} initialNotes={initialNotes} />;
}

function AuthPage({ initialMode, user, onAuth, navigate }) {
  const [mode, setMode] = useState(initialMode);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');

  useEffect(() => setMode(initialMode), [initialMode]);

  useEffect(() => {
    if (user) navigate(user.is_admin ? '/admin' : '/');
  }, [user]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body = mode === 'register' ? { username, password, confirm_password: confirm } : { username, password };
      const data = await api(endpoint, { method: 'POST', body: JSON.stringify(body) });
      onAuth(data.user);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      <header className="topbar">
        <div className="wrap row-between">
          <a className="brand" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>Catatan</a>
          <nav className="row">
            <a className="btn" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>Beranda</a>
          </nav>
        </div>
      </header>
      <main className="wrap">
        <section className="card auth-box">
          <div className="tabs" style={{ marginTop: 0, marginBottom: 14 }}>
            <a className={`btn ${mode === 'login' ? 'active' : ''}`} href="/login" onClick={(e) => { e.preventDefault(); setError(''); navigate('/login'); }}>Login</a>
            <a className={`btn ${mode === 'register' ? 'active' : ''}`} href="/register" onClick={(e) => { e.preventDefault(); setError(''); navigate('/register'); }}>Daftar</a>
          </div>
          <h1>{mode === 'register' ? 'Buat Akun Baru' : 'Login Akun'}</h1>
          {error && <p className="alert err">{error}</p>}
          <form onSubmit={submit} className="stack">
            <label>
              Username
              <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
            </label>
            <label>
              Password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
            {mode === 'register' && (
              <label>
                Konfirmasi Password
                <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
              </label>
            )}
            <button type="submit">{mode === 'register' ? 'Daftar & Masuk' : 'Masuk'}</button>
          </form>
        </section>
      </main>
    </>
  );
}

function HomePage({ user, onLogout, navigate, params, initialNotes = null }) {
  const noteId = params.get('id');
  const qParam = params.get('q') || '';
  const tagParam = params.get('tag') || '';
  const isNew = params.has('new');
  const editId = params.get('edit');
  const msgKey = params.get('msg') || '';

  const msgMap = {
    welcome: 'Akun berhasil dibuat. Sekarang kamu bisa menulis catatanmu sendiri.',
    created: 'Catatanmu berhasil disimpan.',
    updated: 'Catatanmu berhasil diperbarui.',
    deleted: 'Catatan dihapus.',
  };

  const [notes, setNotes] = useState(initialNotes || []);
  const [tags, setTags] = useState([]);
  const [detailNote, setDetailNote] = useState(null);
  const [searchInput, setSearchInput] = useState(qParam);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ id: 0, title: '', content: '', tags: '', is_public: true });

  useEffect(() => setSearchInput(qParam), [qParam]);

  const loadList = async () => {
    setError('');
    try {
      const qs = new URLSearchParams();
      if (qParam) qs.set('q', qParam);
      if (tagParam) qs.set('tag', tagParam);
      const data = await api(`/api/notes?${qs.toString()}`);
      setNotes(data.notes);
      setTags(data.tags);
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    if (noteId) {
      setError('');
      api(`/api/notes/${encodeURIComponent(noteId)}`)
        .then((d) => setDetailNote(d.note))
        .catch((err) => {
          setDetailNote(null);
          setError(err.message);
        });
    } else {
      loadList();
    }
  }, [noteId, qParam, tagParam, user?.id]);

  useEffect(() => {
    if (editId && notes.length) {
      const found = notes.find((n) => String(n.id) === String(editId));
      if (found) {
        setForm({ id: found.id, title: found.title, content: found.content, tags: found.tags, is_public: found.is_public });
      }
    } else if (isNew) {
      setForm({ id: 0, title: '', content: '', tags: '', is_public: true });
    }
  }, [editId, isNew, notes]);

  const saveNote = async (e) => {
    e.preventDefault();
    setError('');
    try {
      if (form.id > 0) {
        await api(`/api/notes/${form.id}`, { method: 'PUT', body: JSON.stringify(form) });
        navigate('/?msg=updated');
      } else {
        await api('/api/notes', { method: 'POST', body: JSON.stringify(form) });
        navigate('/?msg=created');
      }
      loadList();
    } catch (err) {
      setError(err.message);
    }
  };

  const deleteNote = async (id) => {
    if (!window.confirm('Hapus catatan ini?')) return;
    await api(`/api/notes/${id}`, { method: 'DELETE' });
    if (noteId) navigate('/?msg=deleted');
    else loadList();
  };

  const showForm = user && (isNew || Boolean(editId));

  return (
    <>
      <header className="topbar">
        <div className="wrap row-between">
          <a className="brand" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>Catatan</a>
          <nav className="row">
            {user ? (
              <>
                <span className="badge">@{user.username}</span>
                {user.is_admin && (
                  <a className="btn" href="/admin" onClick={(e) => { e.preventDefault(); navigate('/admin'); }}>Admin</a>
                )}
                <a className={`btn ${showForm && !editId ? 'active' : ''}`} href="/?new=1" onClick={(e) => { e.preventDefault(); navigate('/?new=1'); }}>+ Tulis Catatan</a>
                <button type="button" className="btn danger" onClick={onLogout}>Logout</button>
              </>
            ) : (
              <>
                <a className="btn" href="/login" onClick={(e) => { e.preventDefault(); navigate('/login'); }}>Login</a>
                <a className="btn active" href="/register" onClick={(e) => { e.preventDefault(); navigate('/register'); }}>Daftar</a>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className="wrap">
        {msgMap[msgKey] && <p className="alert ok">{msgMap[msgKey]}</p>}
        {error && <p className="alert err">{error}</p>}

        {noteId ? (
          <>
            <p><a className="btn" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>&larr; Kembali ke daftar</a></p>
            {!detailNote ? (
              <p className="empty">Catatan tidak ditemukan.</p>
            ) : (
              <article className={`card ${detailNote.is_pinned ? 'pinned' : ''}`}>
                <div className="row-between">
                  <h1>{detailNote.title}</h1>
                  <div className="row">
                    <span className="badge">{detailNote.author ? `@${detailNote.author}` : 'Jurnal'}</span>
                    {detailNote.is_pinned && <span className="badge">Pinned</span>}
                    {!detailNote.is_public && <span className="badge">Privat</span>}
                  </div>
                </div>
                <div className="note-body" style={{ whiteSpace: 'pre-wrap' }}>{detailNote.content}</div>
                <div className="meta row-between">
                  <div className="tags">
                    {parseTags(detailNote.tags).map((t) => (
                      <a key={t} className="tag" href={`/?tag=${encodeURIComponent(t)}`} onClick={(e) => { e.preventDefault(); navigate(`/?tag=${encodeURIComponent(t)}`); }}>#{t}</a>
                    ))}
                  </div>
                  <time>{fmtDate(detailNote.updated_at)}</time>
                </div>
                {user && Number(detailNote.user_id) === Number(user.id) && (
                  <div className="actions row">
                    <a className="btn" href={`/?edit=${detailNote.id}`} onClick={(e) => { e.preventDefault(); navigate(`/?edit=${detailNote.id}`); }}>Edit</a>
                    <button type="button" className="btn danger" onClick={() => deleteNote(detailNote.id)}>Hapus</button>
                  </div>
                )}
              </article>
            )}
          </>
        ) : (
          <>
            {showForm && (
              <section className="card" style={{ marginBottom: 14 }}>
                <h2>{form.id ? 'Edit Catatan' : 'Tulis Catatan Baru'}</h2>
                <form onSubmit={saveNote} className="stack">
                  <label>
                    Judul
                    <input type="text" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                  </label>
                  <label>
                    Isi Catatan
                    <textarea rows={5} required value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
                  </label>
                  <label>
                    Tags (pisahkan dengan koma)
                    <input type="text" placeholder="jurnal, curhat, cerita" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={form.is_public} onChange={(e) => setForm({ ...form, is_public: e.target.checked })} />
                    Tampilkan untuk publik
                  </label>
                  <div className="row">
                    <button type="submit">{form.id ? 'Simpan Perubahan' : 'Terbitkan Catatan'}</button>
                    <a className="btn" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>Batal</a>
                  </div>
                </form>
              </section>
            )}

            <form
              className="searchbar"
              onSubmit={(e) => {
                e.preventDefault();
                const qs = new URLSearchParams();
                if (searchInput.trim()) qs.set('q', searchInput.trim());
                if (tagParam) qs.set('tag', tagParam);
                navigate(qs.toString() ? `/?${qs.toString()}` : '/');
              }}
            >
              <input type="search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Cari judul, isi, atau tag..." />
              <button type="submit">Cari</button>
              {(qParam || tagParam) && (
                <a className="btn" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>Reset</a>
              )}
            </form>

            {tags.length > 0 && (
              <div className="tags filter-tags">
                {tags.map((t) => {
                  const qs = new URLSearchParams({ tag: t });
                  if (qParam) qs.set('q', qParam);
                  return (
                    <a key={t} className={`tag ${tagParam === t ? 'active' : ''}`} href={`/?${qs.toString()}`} onClick={(e) => { e.preventDefault(); navigate(`/?${qs.toString()}`); }}>#{t}</a>
                  );
                })}
              </div>
            )}

            {notes.length === 0 ? (
              <p className="empty">Belum ada catatan.</p>
            ) : (
              <div className="grid">
                {notes.map((note) => {
                  const body = note.content || '';
                  const excerpt = body.length > 220 ? `${body.slice(0, 220)}...` : body;
                  const isOwner = user && Number(note.user_id) === Number(user.id);
                  return (
                    <article key={note.id} className={`card ${note.is_pinned ? 'pinned' : ''}`}>
                      <div className="row-between">
                        <h2><a className="note-link" href={`/?id=${note.id}`} onClick={(e) => { e.preventDefault(); navigate(`/?id=${note.id}`); }}>{note.title}</a></h2>
                        <div className="row">
                          <span className="badge">{note.author ? `@${note.author}` : 'Jurnal'}</span>
                          {note.is_pinned && <span className="badge">Pinned</span>}
                          {!note.is_public && <span className="badge">Privat</span>}
                        </div>
                      </div>
                      <div className="note-body" style={{ whiteSpace: 'pre-wrap' }}>{excerpt}</div>
                      <div className="meta row-between">
                        <div className="tags">
                          {parseTags(note.tags).map((t) => (
                            <a key={t} className="tag" href={`/?tag=${encodeURIComponent(t)}`} onClick={(e) => { e.preventDefault(); navigate(`/?tag=${encodeURIComponent(t)}`); }}>#{t}</a>
                          ))}
                        </div>
                        <div className="row">
                          <time>{fmtDate(note.updated_at)}</time>
                          <a className="btn" href={`/?id=${note.id}`} onClick={(e) => { e.preventDefault(); navigate(`/?id=${note.id}`); }}>Detail</a>
                          {isOwner && (
                            <>
                              <a className="btn" href={`/?edit=${note.id}`} onClick={(e) => { e.preventDefault(); navigate(`/?edit=${note.id}`); }}>Edit</a>
                              <button type="button" className="btn danger" onClick={() => deleteNote(note.id)}>Hapus</button>
                            </>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
}

function AdminPage({ user, onLogout, navigate, params }) {
  const tab = params.get('tab') === 'files' || params.has('file') ? 'files' : 'notes';
  const filter = params.get('filter') || 'all';
  const qParam = params.get('q') || '';
  const selectedFile = params.get('file');

  const [notes, setNotes] = useState([]);
  const [stats, setStats] = useState({ total: 0, pub: 0, pinned: 0 });
  const [files, setFiles] = useState([]);
  const [fileContent, setFileContent] = useState('');
  const [searchInput, setSearchInput] = useState(qParam);
  const [flash, setFlash] = useState('');
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ id: 0, title: '', content: '', tags: '', is_public: true, is_pinned: false });
  const [showFileForm, setShowFileForm] = useState(false);
  const [fileForm, setFileForm] = useState({ file_title: '', file_content: '' });

  useEffect(() => {
    if (!user?.is_admin) navigate('/login');
  }, [user]);

  const loadNotes = async () => {
    const qs = new URLSearchParams({ filter });
    if (qParam) qs.set('q', qParam);
    const data = await api(`/api/admin/notes?${qs.toString()}`);
    setNotes(data.notes);
    setStats(data.stats);
  };

  const loadFiles = async () => {
    const data = await api('/api/admin/files');
    setFiles(data.files);
  };

  useEffect(() => {
    if (!user?.is_admin) return;
    setError('');
    loadNotes().catch((e) => setError(e.message));
    loadFiles().catch((e) => setError(e.message));
  }, [user?.is_admin, filter, qParam]);

  useEffect(() => {
    if (selectedFile && user?.is_admin) {
      setError('');
      api(`/api/admin/files/content?file=${encodeURIComponent(selectedFile)}`)
        .then((d) => setFileContent(d.content))
        .catch((e) => { setFileContent(''); setError(e.message); });
    }
  }, [selectedFile, user?.is_admin]);

  if (!user?.is_admin) return null;

  const saveNote = async (e) => {
    e.preventDefault();
    setError('');
    try {
      if (form.id > 0) {
        await api(`/api/admin/notes/${form.id}`, { method: 'PUT', body: JSON.stringify(form) });
        setFlash('Catatan diperbarui.');
      } else {
        await api('/api/admin/notes', { method: 'POST', body: JSON.stringify(form) });
        setFlash('Catatan ditambahkan.');
      }
      setShowForm(false);
      await loadNotes();
    } catch (err) {
      setError(err.message);
    }
  };

  const saveFile = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await api('/api/admin/files', { method: 'POST', body: JSON.stringify(fileForm) });
      setFlash('Catatan server (.txt) disimpan.');
      setShowFileForm(false);
      setFileForm({ file_title: '', file_content: '' });
      await loadFiles();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      <header className="topbar">
        <div className="wrap row-between">
          <a className="brand" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>Catatan</a>
          <nav className="row">
            <a className="btn" href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>Lihat Publik</a>
            <button type="button" className="btn danger" onClick={onLogout}>Logout</button>
          </nav>
        </div>
      </header>

      <main className="wrap">
        {flash && <p className="alert ok">{flash}</p>}
        {error && <p className="alert err">{error}</p>}

        <section className="stats row">
          <span className="badge">Total DB: {stats.total}</span>
          <span className="badge">Publik: {stats.pub}</span>
          <span className="badge">Privat: {stats.total - stats.pub}</span>
          <span className="badge">Pinned: {stats.pinned}</span>
          <span className="badge">File Server: {files.length}</span>
        </section>

        <nav className="tabs">
          <a className={`btn ${tab === 'notes' ? 'active' : ''}`} href="/admin?tab=notes" onClick={(e) => { e.preventDefault(); navigate('/admin?tab=notes'); }}>Catatan DB</a>
          <a className={`btn ${tab === 'files' ? 'active' : ''}`} href="/admin?tab=files" onClick={(e) => { e.preventDefault(); navigate('/admin?tab=files'); }}>Catatan Server (.txt)</a>
        </nav>

        {tab === 'files' ? (
          selectedFile ? (
            <>
              <p><a className="btn" href="/admin?tab=files" onClick={(e) => { e.preventDefault(); navigate('/admin?tab=files'); }}>&larr; Kembali ke Catatan Server</a></p>
              <section className="card">
                <div className="row-between">
                  <h2>{selectedFile}</h2>
                  <span className="badge">Server File</span>
                </div>
                {!error && <pre className="file-content">{fileContent}</pre>}
              </section>
            </>
          ) : (
            <>
              <section className="toolbar row-between">
                <span className="meta">Disimpan langsung di server sebagai <code>judul.txt</code></span>
                <button type="button" className={`btn ${showFileForm ? 'active' : ''}`} onClick={() => setShowFileForm(!showFileForm)}>
                  {showFileForm ? 'Tutup Form' : '+ Catatan Server Baru'}
                </button>
              </section>
              {showFileForm && (
                <section className="card" style={{ marginTop: 12 }}>
                  <h2>Simpan Catatan Server (.txt)</h2>
                  <form onSubmit={saveFile} className="stack">
                    <label>
                      Judul File (otomatis disimpan sebagai <code>judul.txt</code>)
                      <input type="text" placeholder="contoh: jadwal-deploy" required value={fileForm.file_title} onChange={(e) => setFileForm({ ...fileForm, file_title: e.target.value })} />
                    </label>
                    <label>
                      Isi Catatan
                      <textarea rows={6} required value={fileForm.file_content} onChange={(e) => setFileForm({ ...fileForm, file_content: e.target.value })} />
                    </label>
                    <div className="row">
                      <button type="submit">Simpan ke Server</button>
                      <button type="button" className="btn" onClick={() => setShowFileForm(false)}>Batal</button>
                    </div>
                  </form>
                </section>
              )}
              {files.length === 0 ? (
                <p className="empty">Belum ada file catatan di server.</p>
              ) : (
                <div className="grid">
                  {files.map((f) => (
                    <article key={f.name} className="card row-between">
                      <div>
                        <h3><a className="note-link" href={`/admin?tab=files&file=${encodeURIComponent(f.name)}`} onClick={(e) => { e.preventDefault(); navigate(`/admin?tab=files&file=${encodeURIComponent(f.name)}`); }}>{f.name}</a></h3>
                        <div className="meta">{f.size} bytes &middot; Diubah {f.mtime}</div>
                      </div>
                      <a className="btn" href={`/admin?tab=files&file=${encodeURIComponent(f.name)}`} onClick={(e) => { e.preventDefault(); navigate(`/admin?tab=files&file=${encodeURIComponent(f.name)}`); }}>Lihat Detail</a>
                    </article>
                  ))}
                </div>
              )}
            </>
          )
        ) : (
          <>
            {showForm && (
              <section className="card" style={{ marginTop: 12 }}>
                <h2>{form.id ? `Edit Catatan #${form.id}` : 'Catatan Baru'}</h2>
                <form onSubmit={saveNote} className="stack">
                  <label>
                    Judul
                    <input type="text" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                  </label>
                  <label>
                    Isi Catatan
                    <textarea rows={6} required value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
                  </label>
                  <label>
                    Tags (pisahkan dengan koma)
                    <input type="text" placeholder="kerja, ide, penting" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
                  </label>
                  <div className="row">
                    <label className="check">
                      <input type="checkbox" checked={form.is_public} onChange={(e) => setForm({ ...form, is_public: e.target.checked })} />
                      Publik
                    </label>
                    <label className="check">
                      <input type="checkbox" checked={form.is_pinned} onChange={(e) => setForm({ ...form, is_pinned: e.target.checked })} />
                      Pin di atas
                    </label>
                  </div>
                  <div className="row">
                    <button type="submit">{form.id ? 'Simpan Perubahan' : 'Tambah Catatan'}</button>
                    <button type="button" className="btn" onClick={() => setShowForm(false)}>Batal</button>
                  </div>
                </form>
              </section>
            )}

            <section className="toolbar row-between">
              <div className="row">
                <button type="button" className={`btn ${showForm && !form.id ? 'active' : ''}`} onClick={() => { setForm({ id: 0, title: '', content: '', tags: '', is_public: true, is_pinned: false }); setShowForm(true); }}>+ Catatan Baru</button>
                <a className={`btn ${filter === 'all' ? 'active' : ''}`} href="/admin?filter=all" onClick={(e) => { e.preventDefault(); navigate('/admin?filter=all'); }}>Semua</a>
                <a className={`btn ${filter === 'public' ? 'active' : ''}`} href="/admin?filter=public" onClick={(e) => { e.preventDefault(); navigate('/admin?filter=public'); }}>Publik</a>
                <a className={`btn ${filter === 'private' ? 'active' : ''}`} href="/admin?filter=private" onClick={(e) => { e.preventDefault(); navigate('/admin?filter=private'); }}>Privat</a>
              </div>
              <form className="row" onSubmit={(e) => { e.preventDefault(); navigate(`/admin?filter=${filter}&q=${encodeURIComponent(searchInput.trim())}`); }}>
                <input type="search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Cari catatan..." />
                <button type="submit">Cari</button>
              </form>
            </section>

            {notes.length === 0 ? (
              <p className="empty">Tidak ada catatan.</p>
            ) : (
              <div className="grid">
                {notes.map((note) => (
                  <article key={note.id} className={`card ${note.is_pinned ? 'pinned' : ''}`}>
                    <div className="row-between">
                      <h3>{note.title}</h3>
                      <div className="row">
                        <span className="badge">{note.author ? `@${note.author}` : 'Admin'}</span>
                        {note.is_pinned && <span className="badge">Pinned</span>}
                        <span className="badge">{note.is_public ? 'Publik' : 'Privat'}</span>
                      </div>
                    </div>
                    <div className="note-body" style={{ whiteSpace: 'pre-wrap' }}>{note.content}</div>
                    <div className="meta row-between">
                      <div className="tags">
                        {parseTags(note.tags).map((t) => <span key={t} className="tag">#{t}</span>)}
                      </div>
                      <time>{fmtDate(note.updated_at)}</time>
                    </div>
                    <div className="actions row">
                      <button type="button" className="btn" onClick={() => { setForm({ id: note.id, title: note.title, content: note.content, tags: note.tags, is_public: note.is_public, is_pinned: note.is_pinned }); setShowForm(true); }}>Edit</button>
                      <button type="button" className="btn" onClick={async () => { await api(`/api/admin/notes/${note.id}/toggle-pin`, { method: 'POST' }); loadNotes(); }}>{note.is_pinned ? 'Unpin' : 'Pin'}</button>
                      <button type="button" className="btn" onClick={async () => { await api(`/api/admin/notes/${note.id}/toggle-public`, { method: 'POST' }); loadNotes(); }}>{note.is_public ? 'Jadikan Privat' : 'Publikasikan'}</button>
                      <button type="button" className="btn danger" onClick={async () => { if (!window.confirm('Hapus catatan ini?')) return; await api(`/api/admin/notes/${note.id}`, { method: 'DELETE' }); setFlash('Catatan dihapus.'); loadNotes(); }}>Hapus</button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
}
