import { useRef, useState, type ChangeEvent } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { backupErrorMessage, backupFileName, buildBackup, parseBackup, type Backup } from '../lib/backup';
import { useData } from '../lib/data';
import {
  PAUSE_SECONDS_OPTIONS,
  setPauseEnabled,
  setPauseSeconds,
  usePauseEnabled,
  usePauseSeconds,
} from '../lib/pause';
import { applyTheme, readTheme, THEME_LABEL, type Theme } from '../lib/theme';
import { RestoreDialog } from './RestoreDialog';

const NEXT_THEME: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' };

export function Layout() {
  const { store, email, prayers, routines } = useData();
  const [theme, setTheme] = useState<Theme>(readTheme);
  const pauseEnabled = usePauseEnabled();
  const pauseSeconds = usePauseSeconds();

  const menuRef = useRef<HTMLDetailsElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [restoring, setRestoring] = useState<Backup | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const closeMenu = () => menuRef.current?.removeAttribute('open');

  const exportBackup = async () => {
    const now = new Date();
    const file = new File([buildBackup({ prayers, routines }, now)], backupFileName(now), { type: 'application/json' });
    // Celular e tablet: o menu de compartilhar do aparelho salva em Arquivos, Drive, e-mail...
    // (no iPhone/iPad instalado como app, o download comum não tem onde salvar).
    const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    if (touch && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Backup das orações' });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return; // a pessoa fechou o menu
        // Outro erro: tenta o download comum.
      }
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const pickBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // permite escolher o mesmo arquivo de novo
    if (!file) return;
    closeMenu();
    try {
      setBackupError(null);
      setRestoring(parseBackup(await file.text()));
    } catch (err) {
      setBackupError(backupErrorMessage(err));
    }
  };

  return (
    <div className="app">
      <header className="top">
        <NavLink to="/" className="brand">Orações</NavLink>
        <nav className="main-nav" aria-label="Principal">
          <NavLink to="/" end>Hoje</NavLink>
          <NavLink to="/oracoes">Biblioteca</NavLink>
          <NavLink to="/base">Base</NavLink>
        </nav>
        <details className="menu" ref={menuRef}>
          <summary aria-label="Menu">☰</summary>
          <div className="menu-panel">
            <span className="muted small-text">{email}</span>
            <button
              type="button"
              onClick={() => {
                const next = NEXT_THEME[theme];
                applyTheme(next);
                setTheme(next);
              }}
            >
              {THEME_LABEL[theme]}
            </button>
            <button type="button" onClick={() => setPauseEnabled(!pauseEnabled)}>
              {pauseEnabled ? 'Pausa entre orações: ligada' : 'Pausa entre orações: desligada'}
            </button>
            <label className="menu-field">
              <span>Duração da pausa</span>
              <select
                value={pauseSeconds}
                disabled={!pauseEnabled}
                onChange={(e) => setPauseSeconds(Number(e.target.value))}
              >
                {PAUSE_SECONDS_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s === 1 ? '1 segundo' : `${s} segundos`}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => void exportBackup()}>Exportar backup (JSON)</button>
            <button type="button" onClick={() => fileRef.current?.click()}>Restaurar backup…</button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              aria-label="Arquivo de backup"
              onChange={(e) => void pickBackup(e)}
            />
            <button type="button" onClick={() => store.signOut()}>Sair</button>
          </div>
        </details>
      </header>
      {backupError && (
        <p className="notice backup-error" role="alert">
          {backupError}{' '}
          <button type="button" className="link-btn small" onClick={() => setBackupError(null)}>Fechar</button>
        </p>
      )}
      {restoring && <RestoreDialog backup={restoring} onClose={() => setRestoring(null)} />}
      {store.isDemo && <p className="demo-banner">Modo demonstração: os dados ficam só neste navegador.</p>}
      <main>
        <Outlet />
      </main>
    </div>
  );
}
