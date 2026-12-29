import { beforeEach, describe, expect, it } from 'vitest';
import { buildBackup, parseBackup, planRestore, restoreBackup } from '../../src/lib/backup';
import type { AppData, Store } from '../../src/lib/types';

// O modo demonstração guarda tudo no localStorage; aqui, um substituto em memória.
const memory = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, String(v)),
  removeItem: (k: string) => void memory.delete(k),
  clear: () => memory.clear(),
  key: (i: number) => [...memory.keys()][i] ?? null,
  get length() {
    return memory.size;
  },
} as Storage;

const { createDemoStore } = await import('../../src/lib/demoStore');

/** A conta vista sem ids: títulos, textos, dias, seções e ordem. */
function shape(data: AppData) {
  const title = new Map(data.prayers.map((p) => [p.id, p.title]));
  return {
    prayers: data.prayers.map((p) => ({ title: p.title, body: p.body })).sort((a, b) => a.title.localeCompare(b.title)),
    routines: data.routines
      .map((r) => ({
        key: r.is_base ? 'base' : r.weekday,
        sections: r.sections.map((s) => ({ title: s.title, slot: s.is_base_slot, prayers: s.items.map((i) => title.get(i.prayer_id)) })),
      }))
      .sort((a, b) => String(a.key).localeCompare(String(b.key))),
  };
}

let store: Store;
beforeEach(() => {
  memory.clear();
  store = createDemoStore();
});

describe('restaurar backup', () => {
  it('desfaz edições, exclusões, seções novas e mudanças de ordem', async () => {
    const original = await store.load();
    const backup = parseBackup(buildBackup(original));

    // Estraga a conta de vários jeitos.
    const [first, second] = original.prayers;
    await store.savePrayer({ id: first.id, title: first.title, body: 'texto mudado' });
    const monday = original.routines.find((r) => r.weekday === 1)!;
    await store.deleteRoutine(monday.id);
    const tuesday = original.routines.find((r) => r.weekday === 2)!;
    const extra = await store.createSection({ routine_id: tuesday.id, title: 'Seção nova', position: 99 });
    await store.createItem({ section_id: extra.id, prayer_id: second.id, position: 0 });
    const firstSection = tuesday.sections.find((s) => !s.is_base_slot && s.items.length > 1)!;
    await store.deleteItem(firstSection.items[0].id);
    const slot = tuesday.sections.find((s) => s.is_base_slot)!;
    await store.applyOrder({ sections: [{ id: slot.id, position: 50 }], items: [] });
    const added = await store.savePrayer({ title: 'Oração criada depois', body: 'nova' });

    const before = await store.load();
    const plan = planRestore(backup, before);
    expect(plan.changedPrayers).toEqual([first.title]);
    expect(plan.newPrayers).toEqual([]);
    expect(plan.keptPrayers).toEqual([added.title]);
    expect(plan.removedRoutines).toEqual([]);
    expect(plan.restoredRoutines).toHaveLength(original.routines.length);

    await restoreBackup(store, backup);
    const after = await store.load();

    // A oração criada depois do backup continua na biblioteca; o resto é igual ao backup.
    expect(after.prayers.map((p) => p.title)).toContain(added.title);
    const withoutAdded = { ...after, prayers: after.prayers.filter((p) => p.id !== added.id) };
    expect(shape(withoutAdded)).toEqual(shape(original));
  });

  it('recria orações apagadas e exclui dias que não existiam no backup', async () => {
    const original = await store.load();
    const sunday = original.routines.find((r) => r.weekday === 0)!;
    // Backup tirado sem o domingo e sem uma oração que não era usada em nenhum dia.
    const unusedTitle = 'Só no backup';
    const backupData: AppData = {
      prayers: [...original.prayers, { id: 'velha', title: unusedTitle, body: 'texto antigo' }],
      routines: original.routines.filter((r) => r.id !== sunday.id),
    };
    const backup = parseBackup(buildBackup(backupData));

    const plan = planRestore(backup, original);
    expect(plan.newPrayers).toEqual([unusedTitle]);
    expect(plan.removedRoutines).toEqual([sunday.name]);

    await restoreBackup(store, backup);
    const after = await store.load();
    expect(after.routines.some((r) => r.weekday === 0)).toBe(false);
    expect(after.prayers.find((p) => p.title === unusedTitle)?.body).toBe('texto antigo');
    expect(shape(after)).toEqual(shape({ ...backupData }));
  });

  it('pode ser repetida sem duplicar nada', async () => {
    const original = await store.load();
    const backup = parseBackup(buildBackup(original));
    await restoreBackup(store, backup);
    await restoreBackup(store, backup);
    expect(shape(await store.load())).toEqual(shape(original));
  });
});

describe('parseBackup', () => {
  const valid = () => ({
    exportedAt: '2026-12-01T10:00:00.000Z',
    prayers: [{ id: 'p1', title: 'Pai-nosso', body: 'Pai nosso...' }],
    routines: [
      {
        id: 'b', name: 'Base', weekday: null, is_base: true, position: 0,
        sections: [{ id: 's1', title: 'Primícias', is_base_slot: false, position: 0, items: [{ id: 'i1', prayer_id: 'p1', position: 0 }] }],
      },
    ],
  });

  it('aceita o arquivo exportado pelo app, inclusive os antigos, sem número de versão', () => {
    const backup = parseBackup(JSON.stringify(valid()));
    expect(backup.exportedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(backup.prayers).toHaveLength(1);
  });

  it('recusa arquivos que não são backup', () => {
    expect(() => parseBackup('não é json')).toThrow('não é um backup');
    expect(() => parseBackup('[]')).toThrow('não é um backup');
    expect(() => parseBackup('{"prayers": []}')).toThrow('não é um backup');
  });

  it('recusa backup com dados quebrados', () => {
    const noBase = valid();
    noBase.routines[0].is_base = false;
    expect(() => parseBackup(JSON.stringify(noBase))).toThrow();

    const missingPrayer = valid();
    missingPrayer.routines[0].sections[0].items[0].prayer_id = 'nao-existe';
    expect(() => parseBackup(JSON.stringify(missingPrayer))).toThrow('não encontrada');

    const duplicated = valid();
    duplicated.prayers.push({ id: 'p2', title: 'Pai-nosso', body: 'outro' });
    expect(() => parseBackup(JSON.stringify(duplicated))).toThrow('duas orações com o título "Pai-nosso"');
  });
});
