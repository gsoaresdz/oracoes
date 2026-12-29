// Backup das orações: gerar o arquivo, conferir um arquivo recebido e restaurá-lo na conta.
import type { AppData, Prayer, Routine, Section, Store } from './types';

export const BACKUP_VERSION = 1;

export interface Backup extends AppData {
  exportedAt: string | null;
}

export function buildBackup(data: AppData, now = new Date()): string {
  return JSON.stringify(
    { app: 'oracoes', version: BACKUP_VERSION, exportedAt: now.toISOString(), prayers: data.prayers, routines: data.routines },
    null,
    2,
  );
}

export function backupFileName(now = new Date()): string {
  return `oracoes-backup-${now.toISOString().slice(0, 10)}.json`;
}

const INVALID = 'Este arquivo não é um backup das orações.';

class BackupError extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, what: string): string => {
  if (typeof v !== 'string') throw new BackupError(`${INVALID} (${what})`);
  return v;
};
const num = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new BackupError(`${INVALID} (${what})`);
  return v;
};
const list = (v: unknown, what: string): unknown[] => {
  if (!Array.isArray(v)) throw new BackupError(`${INVALID} (${what})`);
  return v;
};
const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

/** Lê e confere o conteúdo de um arquivo de backup. Lança um erro com mensagem pronta para a tela. */
export function parseBackup(text: string): Backup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupError(INVALID);
  }
  if (!isObject(raw)) throw new BackupError(INVALID);

  const prayers: Prayer[] = list(raw.prayers, 'orações').map((p) => {
    if (!isObject(p)) throw new BackupError(`${INVALID} (orações)`);
    const title = str(p.title, 'título').trim();
    if (!title) throw new BackupError('O backup tem uma oração sem título.');
    return { id: str(p.id, 'id da oração'), title, body: str(p.body, 'texto da oração') };
  });
  const ids = new Set(prayers.map((p) => p.id));
  if (ids.size !== prayers.length) throw new BackupError(`${INVALID} (orações repetidas)`);
  const titles = new Set<string>();
  for (const p of prayers) {
    if (titles.has(p.title)) throw new BackupError(`O backup tem duas orações com o título "${p.title}".`);
    titles.add(p.title);
  }

  const routines: Routine[] = list(raw.routines, 'dias').map((r) => {
    if (!isObject(r)) throw new BackupError(`${INVALID} (dias)`);
    const is_base = r.is_base === true;
    const weekday = is_base ? null : num(r.weekday, 'dia da semana');
    if (weekday !== null && (!Number.isInteger(weekday) || weekday < 0 || weekday > 6)) {
      throw new BackupError(`${INVALID} (dia da semana)`);
    }
    const id = str(r.id, 'id do dia');
    const sections: Section[] = list(r.sections, 'seções')
      .map((s) => {
        if (!isObject(s)) throw new BackupError(`${INVALID} (seções)`);
        const sectionId = str(s.id, 'id da seção');
        return {
          id: sectionId,
          routine_id: id,
          title: str(s.title ?? '', 'título da seção'),
          is_base_slot: s.is_base_slot === true,
          position: num(s.position, 'posição da seção'),
          items: list(s.items, 'orações da seção')
            .map((i) => {
              if (!isObject(i)) throw new BackupError(`${INVALID} (orações da seção)`);
              const prayer_id = str(i.prayer_id, 'oração da seção');
              if (!ids.has(prayer_id)) throw new BackupError(`${INVALID} (oração da seção não encontrada)`);
              return { id: str(i.id, 'id do item'), section_id: sectionId, prayer_id, position: num(i.position, 'posição') };
            })
            .sort(byPosition),
        };
      })
      .sort(byPosition);
    if (sections.filter((s) => s.is_base_slot).length > 1) throw new BackupError(`${INVALID} (base repetida no dia)`);
    return { id, name: str(r.name, 'nome do dia'), weekday, is_base, position: num(r.position ?? 0, 'posição do dia'), sections };
  });
  if (routines.filter((r) => r.is_base).length !== 1) throw new BackupError(`${INVALID} (sem a base)`);
  const weekdays = routines.filter((r) => !r.is_base).map((r) => r.weekday);
  if (new Set(weekdays).size !== weekdays.length) throw new BackupError(`${INVALID} (dia repetido)`);

  return {
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : null,
    prayers,
    routines: routines.sort(byPosition),
  };
}

const routineKey = (r: Pick<Routine, 'is_base' | 'weekday'>) => (r.is_base ? 'base' : `dia-${r.weekday}`);

export interface RestorePlan {
  /** Orações do backup que não existem na conta: serão criadas. */
  newPrayers: string[];
  /** Mesmo título, texto diferente: o texto do backup substitui o atual. */
  changedPrayers: string[];
  /** Orações da conta que não estão no backup: continuam na Biblioteca. */
  keptPrayers: string[];
  /** Base e dias que voltam a ficar como no backup. */
  restoredRoutines: string[];
  /** Dias que existem na conta, mas não no backup: serão excluídos. */
  removedRoutines: string[];
}

/** O que a restauração vai fazer, para mostrar antes de confirmar. Não altera nada. */
export function planRestore(backup: AppData, current: AppData): RestorePlan {
  const currentBody = new Map(current.prayers.map((p) => [p.title, p.body]));
  const backupTitles = new Set(backup.prayers.map((p) => p.title));
  const backupKeys = new Set(backup.routines.map(routineKey));
  return {
    newPrayers: backup.prayers.filter((p) => !currentBody.has(p.title)).map((p) => p.title),
    changedPrayers: backup.prayers
      .filter((p) => currentBody.has(p.title) && currentBody.get(p.title) !== p.body)
      .map((p) => p.title),
    keptPrayers: current.prayers.filter((p) => !backupTitles.has(p.title)).map((p) => p.title),
    restoredRoutines: backup.routines.map((r) => r.name),
    removedRoutines: current.routines.filter((r) => !r.is_base && !backupKeys.has(routineKey(r))).map((r) => r.name),
  };
}

/** Executa em grupos pequenos, para não abrir centenas de conexões de uma vez. */
async function inBatches<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

/**
 * Deixa a conta como no backup: orações (pelo título), base e dias (seções, orações e ordem).
 * Orações que não estão no backup não são apagadas. Pode ser repetida se for interrompida no meio.
 */
export async function restoreBackup(store: Store, backup: AppData): Promise<void> {
  let current = await store.load();

  // 1. Orações primeiro: não apagam nada, e os dias precisam dos ids delas.
  const byTitle = new Map(current.prayers.map((p) => [p.title, p]));
  const prayerId = new Map<string, string>();
  await inBatches(backup.prayers, 10, async (p) => {
    const existing = byTitle.get(p.title);
    if (existing && existing.body === p.body) {
      prayerId.set(p.id, existing.id);
      return;
    }
    const saved = await store.savePrayer({ id: existing?.id, title: p.title, body: p.body });
    prayerId.set(p.id, saved.id);
  });

  // 2. Dias que não existiam no backup saem; os que faltam na conta são criados.
  const backupKeys = new Set(backup.routines.map(routineKey));
  for (const r of current.routines) {
    if (!r.is_base && !backupKeys.has(routineKey(r))) await store.deleteRoutine(r.id);
  }
  const currentKeys = new Set(current.routines.map(routineKey));
  const missing = backup.routines.filter((r) => !currentKeys.has(routineKey(r)));
  for (const r of missing) {
    await store.createRoutine({ name: r.name, weekday: r.weekday, is_base: r.is_base, position: r.position });
  }
  if (missing.length) current = await store.load();

  // 3. Cada dia é remontado como no backup. O lugar da base no dia é mantido e só muda de posição.
  for (const target of backup.routines) {
    const routine = current.routines.find((r) => routineKey(r) === routineKey(target));
    if (!routine) continue;
    const slot = routine.sections.find((s) => s.is_base_slot);
    const keepSlot = slot && target.sections.some((s) => s.is_base_slot);
    for (const s of routine.sections) {
      if (s !== slot || !keepSlot) await store.deleteSection(s.id);
    }
    const order: { id: string; position: number }[] = [];
    for (const [position, section] of target.sections.entries()) {
      if (section.is_base_slot) {
        if (keepSlot) {
          order.push({ id: slot.id, position });
          if (slot.title !== section.title) await store.renameSection(slot.id, section.title);
        }
        continue;
      }
      const { id } = await store.createSection({ routine_id: routine.id, title: section.title, position });
      await inBatches([...section.items.entries()], 10, async ([index, item]) => {
        await store.createItem({ section_id: id, prayer_id: prayerId.get(item.prayer_id)!, position: index });
      });
    }
    if (order.length) await store.applyOrder({ sections: order, items: [] });
  }
}

export function backupErrorMessage(e: unknown): string {
  if (e instanceof BackupError) return e.message;
  return e instanceof Error ? e.message : 'Algo deu errado.';
}
