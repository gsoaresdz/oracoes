import { useEffect, useRef, useState } from 'react';
import { planRestore, restoreBackup, type Backup } from '../lib/backup';
import { useAction, useData } from '../lib/data';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' });
}

/** Mostra o que o backup vai mudar e só grava depois da confirmação. */
export function RestoreDialog({ backup, onClose }: { backup: Backup; onClose: () => void }) {
  const { store, prayers, routines } = useData();
  const { run, busy, error } = useAction();
  const [done, setDone] = useState(false);
  // O resumo é calculado uma vez, com a conta como estava antes de restaurar.
  const [plan] = useState(() => planRestore(backup, { prayers, routines }));
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal?.();
  }, []);

  const restore = async () => {
    if (await run(() => restoreBackup(store, backup))) setDone(true);
  };
  const exportedAt = formatDate(backup.exportedAt);

  return (
    <dialog
      ref={ref}
      className="restore-dialog"
      aria-labelledby="restore-title"
      // Esc fecha, menos durante a gravação.
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="restore-title">{done ? 'Backup restaurado' : 'Restaurar backup'}</h2>
      {done ? (
        <p>As orações, a base e os dias estão como no backup.</p>
      ) : (
        <>
          {exportedAt && <p className="muted">Backup de {exportedAt}.</p>}
          <ul className="restore-summary">
            <li>{plural(backup.prayers.length, 'oração no backup', 'orações no backup')}</li>
            {plan.newPrayers.length > 0 && <li>{plural(plan.newPrayers.length, 'será criada de novo', 'serão criadas de novo')}</li>}
            {plan.changedPrayers.length > 0 && (
              <li>
                {plural(plan.changedPrayers.length, 'oração volta', 'orações voltam')} ao texto do backup:{' '}
                {plan.changedPrayers.join(', ')}
              </li>
            )}
            <li>A base e {plural(plan.restoredRoutines.length - 1, 'dia voltam', 'dias voltam')} a ficar como no backup.</li>
            {plan.removedRoutines.length > 0 && (
              <li className="error">Serão excluídos (não existiam no backup): {plan.removedRoutines.join(', ')}</li>
            )}
            {plan.keptPrayers.length > 0 && (
              <li>
                {plural(plan.keptPrayers.length, 'oração que não está no backup continua', 'orações que não estão no backup continuam')}{' '}
                na Biblioteca.
              </li>
            )}
          </ul>
          <p className="notice">O que você mudou depois desse backup será substituído.</p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="restore-actions">
        {done ? (
          <button type="button" className="btn primary" onClick={onClose}>Fechar</button>
        ) : (
          <>
            <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancelar</button>
            <button type="button" className="btn primary" onClick={restore} disabled={busy}>
              {busy ? 'Restaurando…' : 'Restaurar'}
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
