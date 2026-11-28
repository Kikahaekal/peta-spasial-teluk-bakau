import { useEffect, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Icon } from './Icon'
import {
  getGeoDataName,
  getLayerNameFromFilename,
  IMPORT_FILES,
  isFeatureCollection,
  readPublicGeoJson,
} from '../data/layers'
import {
  createGeoRecord,
  createGeoRecords,
  deleteGeoRecord,
  loadGeoData,
  updateGeoRecord,
} from '../lib/geoRecords'
import { supabase } from '../lib/supabase'
import type { GeoData, GeoRecord } from '../types/geo'

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Terjadi kesalahan yang tidak diketahui.'
}

export function AdminPage() {
  const [session, setSession] = useState<Session | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [records, setRecords] = useState<GeoRecord[]>([])
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editor, setEditor] = useState('{\n  "type": "FeatureCollection",\n  "features": []\n}')
  const [layerName, setLayerName] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const isAdmin = session?.user.app_metadata.role === 'admin'

  useEffect(() => {
    let active = true
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setSession(nextSession)
        if (nextSession?.user.app_metadata.role !== 'admin') setRecords([])
        setCheckingSession(false)
        setError(null)
      }
    })

    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return
      if (sessionError) setError(`Gagal memeriksa sesi: ${sessionError.message}`)
      setSession(data.session)
      setCheckingSession(false)
    }).catch((sessionError: unknown) => {
      if (!active) return
      setError(`Gagal memeriksa sesi: ${getErrorMessage(sessionError)}`)
      setCheckingSession(false)
    })

    return () => {
      active = false
      authListener.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!isAdmin) return

    let active = true
    loadGeoData()
      .then((loadedRecords) => {
        if (active) setRecords(loadedRecords)
      })
      .catch((loadError: unknown) => {
        if (active) setError(getErrorMessage(loadError))
      })
    return () => {
      active = false
    }
  }, [isAdmin])

  useEffect(() => {
    if (!editorOpen) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        setEditorOpen(false)
        setError(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [busy, editorOpen])

  const resetEditor = () => {
    setSelectedId(null)
    setEditor('{\n  "type": "FeatureCollection",\n  "features": []\n}')
    setLayerName('')
  }

  const openNewEditor = () => {
    resetEditor()
    setError(null)
    setNotice(null)
    setEditorOpen(true)
  }

  const closeEditor = () => {
    if (busy) return
    setEditorOpen(false)
    resetEditor()
    setError(null)
  }

  const refreshRecords = async () => {
    const loadedRecords = await loadGeoData()
    setRecords(loadedRecords)
  }

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const { error: loginError } = await supabase.auth.signInWithPassword({ email, password })
      if (loginError) throw loginError
    } catch (loginError: unknown) {
      setError(`Login gagal: ${getErrorMessage(loginError)}`)
    } finally {
      setBusy(false)
    }
  }

  const parseEditor = (): GeoData => {
    let parsed: unknown
    try {
      parsed = JSON.parse(editor)
    } catch {
      throw new Error('JSON tidak valid. Periksa kembali isi GeoJSON.')
    }
    if (!isFeatureCollection(parsed)) {
      throw new Error('GeoJSON harus berupa FeatureCollection dengan daftar features.')
    }
    return parsed
  }

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const name = layerName.trim()
      if (!name) throw new Error('Nama lapisan wajib diisi.')
      const geojson = { ...parseEditor(), name }
      if (selectedId) {
        await updateGeoRecord(selectedId, geojson)
        setNotice('GeoJSON berhasil diperbarui.')
      } else {
        await createGeoRecord(geojson)
        setNotice('GeoJSON berhasil ditambahkan.')
      }
      await refreshRecords()
      resetEditor()
      setEditorOpen(false)
    } catch (saveError: unknown) {
      setError(getErrorMessage(saveError))
    } finally {
      setBusy(false)
    }
  }

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setNotice(null)
    try {
      const parsed: unknown = JSON.parse(await file.text())
      if (!isFeatureCollection(parsed)) {
        throw new Error('Berkas harus berisi GeoJSON FeatureCollection.')
      }
      setEditor(JSON.stringify(parsed, null, 2))
      setLayerName(getLayerNameFromFilename(file.name))
      setSelectedId(null)
    } catch (fileError: unknown) {
      setError(`Berkas tidak dapat dibaca: ${getErrorMessage(fileError)}`)
    }
  }

  const handleDelete = async (record: GeoRecord) => {
    if (!window.confirm(`Hapus GeoJSON ${record.filename}? Tindakan ini tidak dapat dibatalkan.`)) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await deleteGeoRecord(record.filename)
      setRecords((current) => current.filter(({ filename }) => filename !== record.filename))
      if (selectedId === record.filename) resetEditor()
      setNotice('GeoJSON berhasil dihapus.')
    } catch (deleteError: unknown) {
      setError(getErrorMessage(deleteError))
    } finally {
      setBusy(false)
    }
  }

  const handleImport = async () => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const geojson = await Promise.all(IMPORT_FILES.map(async (filename) => ({
        ...await readPublicGeoJson(filename),
        name: getLayerNameFromFilename(filename),
      })))
      await createGeoRecords(geojson)
      await refreshRecords()
      setNotice(`${geojson.length} berkas GeoJSON berhasil diimpor.`)
    } catch (importError: unknown) {
      setError(getErrorMessage(importError))
    } finally {
      setBusy(false)
    }
  }

  const handleLogout = async () => {
    setError(null)
    const { error: logoutError } = await supabase.auth.signOut()
    if (logoutError) setError(`Gagal keluar: ${logoutError.message}`)
  }

  if (!session) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f5f8f6] px-4 py-8 text-[#24565B]">
        <form onSubmit={handleLogin} className="grid w-full max-w-md gap-4 rounded-2xl border border-[#dce3de] bg-white p-6 shadow-lg shadow-[#24565B]/5 sm:p-8">
          <div className="mb-1">
            <h1 className="text-2xl font-semibold tracking-tight">Login admin</h1>
            <p className="mt-1 text-sm text-[#718783]">Masuk untuk mengelola data spasial.</p>
          </div>
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">{error}</p>}
          <label className="grid gap-1.5 text-sm font-medium">
            Email
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="rounded-lg border border-[#d5e2dc] px-3 py-2.5 font-normal outline-none focus:border-[#397e78]"
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Kata sandi
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="rounded-lg border border-[#d5e2dc] px-3 py-2.5 font-normal outline-none focus:border-[#397e78]"
            />
          </label>
          <button
            type="submit"
            disabled={busy || checkingSession}
            className="rounded-lg bg-[#24565B] px-4 py-3 text-sm font-semibold text-white hover:bg-[#19454a] disabled:opacity-60"
          >
            {checkingSession ? 'Memeriksa sesi...' : busy ? 'Memproses...' : 'Masuk'}
          </button>
          <p className="text-xs leading-relaxed text-[#718783]">
            Akun harus memiliki role <code>admin</code> pada Supabase App Metadata.
          </p>
        </form>
      </main>
    )
  }

  if (!isAdmin) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f5f8f6] px-4 py-8 text-[#24565B]">
        <section className="max-w-lg rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <p>
            Akun ini berhasil login, tetapi tidak memiliki akses admin. Minta administrator proyek untuk menetapkan
            role <code>admin</code> pada App Metadata akun Anda.
          </p>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-4 rounded-lg border border-amber-300 px-3 py-2 font-semibold hover:bg-amber-100"
          >
            Keluar
          </button>
        </section>
      </main>
    )
  }

  return (
    <div className="min-h-screen bg-[#f5f8f6] text-[#24565B] lg:grid lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="flex flex-col bg-[#173f43] px-4 py-5 text-white sm:px-6 lg:sticky lg:top-0 lg:h-screen lg:px-5 lg:py-7">
        <a href="/" className="mb-5 flex items-center gap-3 lg:mb-10">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10">
            <Icon name="map" size={21} />
          </span>
          <span>
            <span className="block text-sm font-semibold">Teluk Bakau</span>
            <span className="mt-0.5 block text-xs text-white/60">Admin geospasial</span>
          </span>
        </a>
        <p className="mb-2 hidden px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45 lg:block">
          Menu utama
        </p>
        <nav aria-label="Navigasi dashboard" className="flex gap-2 overflow-x-auto lg:flex-col">
          <a
            href="#overview"
            className="flex shrink-0 items-center gap-3 rounded-lg bg-white/10 px-3 py-2.5 text-sm font-medium text-white"
          >
            <Icon name="compass" size={18} />
            Dashboard
          </a>
          <a
            href="#data"
            className="flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Icon name="layers" size={18} />
            Data GeoJSON
          </a>
        </nav>
        <div className="mt-5 flex items-center gap-3 border-t border-white/10 pt-4 lg:mt-auto lg:pt-5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#a9d7cf] text-sm font-semibold text-[#173f43]">
            {(session.user.email?.[0] ?? 'A').toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-white/75">{session.user.email}</span>
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Keluar"
            title="Keluar"
            className="rounded-lg px-2 py-2 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            Keluar
          </button>
        </div>
      </aside>

      <main id="overview" className="min-w-0 px-4 py-7 sm:px-8 sm:py-9 xl:px-10">
        <div className="mx-auto max-w-7xl">
          <header className="mb-7">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#718783]">Dashboard admin</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Kelola data spasial</h1>
            <p className="mt-2 text-sm text-[#718783]">Kelola GeoJSON yang tersimpan di Supabase.</p>
          </header>

          {error && !editorOpen && <p role="alert" className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
          {notice && <p role="status" className="mb-5 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">{notice}</p>}

          <section id="data" className="scroll-mt-6 rounded-2xl border border-[#dce3de] bg-white p-5 shadow-sm sm:p-6">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Data tersimpan</h2>
                  <p className="text-xs text-[#718783]">{records.length} GeoJSON</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {records.length === 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleImport}
                      className="rounded-lg border border-[#b8d2cb] px-3 py-2 text-xs font-semibold text-[#24565B] hover:bg-[#f2f6f3] disabled:opacity-60"
                    >
                      Impor 6 data publik
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openNewEditor}
                    className="rounded-lg bg-[#24565B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#19454a]"
                  >
                    Tambah GeoJSON
                  </button>
                </div>
              </div>
              <div className="grid gap-2">
                {records.map((record, index) => (
                  <article key={record.filename} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e4ece8] p-3">
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">
                        {getGeoDataName(record.geojson, `Lapisan ${index + 1}`)}
                      </span>
                      <span className="mt-1 block text-[11px] text-[#718783]">
                        {record.geojson.features.length} fitur · {new Date(record.created_at).toLocaleString('id-ID')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Edit ${record.filename}`}
                        title="Edit GeoJSON"
                        className="rounded-lg p-2 text-[#397e78] transition-colors hover:bg-[#edf5f2]"
                        onClick={() => {
                          setSelectedId(record.filename)
                          setEditor(JSON.stringify(record.geojson, null, 2))
                          setLayerName(getGeoDataName(record.geojson, `Lapisan ${index + 1}`))
                          setError(null)
                          setNotice(null)
                          setEditorOpen(true)
                        }}
                      >
                        <Icon name="edit" size={17} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Hapus ${record.filename}`}
                        title="Hapus GeoJSON"
                        disabled={busy}
                        onClick={() => void handleDelete(record)}
                        className="rounded-lg p-2 text-red-700 transition-colors hover:bg-red-50 disabled:opacity-60"
                      >
                        <Icon name="trash" size={17} />
                      </button>
                    </div>
                  </article>
                ))}
                {records.length === 0 && (
                  <p className="rounded-xl bg-[#f7f9f7] p-5 text-sm text-[#718783]">
                    Belum ada data. Impor data publik atau tambahkan berkas GeoJSON.
                  </p>
                )}
              </div>
          </section>
        </div>
      </main>

      {editorOpen && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-[#102e30]/60 p-4 backdrop-blur-sm"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeEditor()
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="geojson-modal-title"
            className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#dce3de] bg-white p-5 text-[#24565B] shadow-2xl sm:p-7"
          >
            <form onSubmit={handleSave} className="grid gap-4">
              <header className="flex items-start justify-between gap-4">
                <div>
                  <h2 id="geojson-modal-title" className="text-xl font-semibold">
                    {selectedId ? 'Edit GeoJSON' : 'Tambah GeoJSON'}
                  </h2>
                  {selectedId && <p className="mt-1 break-all font-mono text-[11px] text-[#718783]">{selectedId}</p>}
                </div>
                <button
                  type="button"
                  aria-label="Tutup"
                  title="Tutup"
                  disabled={busy}
                  onClick={closeEditor}
                  className="rounded-lg p-2 text-[#718783] transition-colors hover:bg-[#f2f6f3] disabled:opacity-50"
                >
                  <Icon name="close" size={19} />
                </button>
              </header>
              {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
              <label className="grid gap-1.5 text-xs font-semibold">
                Nama lapisan
                <input
                  type="text"
                  required
                  value={layerName}
                  onChange={(event) => setLayerName(event.target.value)}
                  disabled={busy}
                  placeholder="Contoh: Bangunan"
                  className="rounded-lg border border-[#d5e2dc] px-3 py-2.5 text-sm font-normal outline-none focus:border-[#397e78]"
                />
              </label>
              <label className="grid gap-1.5 text-xs font-semibold">
                Pilih berkas .geojson (opsional)
                <input
                  type="file"
                  accept=".geojson,.json,application/geo+json,application/json"
                  disabled={busy}
                  onChange={(event) => void handleFile(event.target.files?.[0])}
                  className="w-full rounded-lg border border-[#d5e2dc] p-2 text-xs font-normal"
                />
              </label>
              <label className="grid gap-1.5 text-xs font-semibold">
                Isi GeoJSON
                <textarea
                  required
                  value={editor}
                  onChange={(event) => setEditor(event.target.value)}
                  spellCheck={false}
                  className="min-h-[260px] w-full resize-y rounded-lg border border-[#d5e2dc] p-3 font-mono text-[11px] leading-relaxed outline-none focus:border-[#397e78] sm:min-h-[320px]"
                />
              </label>
              <p className="text-[11px] leading-relaxed text-[#718783]">
                Nama lapisan disimpan di metadata GeoJSON dan ditampilkan pada peta.
              </p>
              <footer className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={closeEditor}
                  className="rounded-lg border border-[#d5e2dc] px-4 py-2.5 text-sm font-medium hover:bg-[#f2f6f3] disabled:opacity-60"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-[#24565B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#19454a] disabled:opacity-60"
                >
                  {busy ? 'Menyimpan...' : selectedId ? 'Simpan perubahan' : 'Simpan data'}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}
