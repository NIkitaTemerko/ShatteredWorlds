import type { ShwItem } from '../../../documents/Item/ShwItem';
import { getTargetFolderId } from '../../../shared/helpers/Item/autoFolders';
import type { ImportReport, ImportResult, ItemCore } from '../model';

/** Импортирует items в Foundry */
export async function importItemCores(
  items: ItemCore[],
  opts: { dryRun?: boolean; skipImages?: boolean } = {},
): Promise<ImportReport> {
  const report: ImportReport = {
    dryRun: opts.dryRun ?? false,
    total: items.length,
    created: 0,
    updated: 0,
    skipped: 0,
    errors: 0,
    results: [],
  };

  const gameItems = game.items as unknown as Collection<ShwItem>;

  for (const item of items) {
    try {
      const existing = gameItems.find((i) => i.system?.baseId === item.baseId);
      const result: ImportResult = { itemId: '', baseId: item.baseId, status: 'created' };

      // Собираем данные
      const system: Record<string, unknown> = { ...item.system, baseId: item.baseId };
      // Foundry merges nested fields. Explicitly remove components dropped by a new revision.
      if (existing?.system.components !== undefined && item.system.components === undefined) {
        system['-=components'] = null;
      }
      const data: Record<string, unknown> = { name: item.name, type: item.type, system };
      if (item.img && !opts.skipImages) data.img = item.img;
      if (item.effects) data.effects = item.effects;

      // Флаги с pendingLinks
      if (item.flags || item.pendingLinks) {
        const flags = { ...(existing?.flags || {}), ...item.flags } as Record<string, unknown>;
        if (item.pendingLinks) {
          flags.shw = { ...((flags.shw as object) || {}), pendingLinks: item.pendingLinks };
        }
        data.flags = flags;
      }

      if (existing) {
        result.status = 'updated';
        result.itemId = existing.id || '';
        if (!opts.dryRun) {
          // Перемещаем в правильную папку если предмет не в ней
          const folderId = getTargetFolderId(item.type, item.system as Record<string, unknown>);
          if (folderId && (existing as any).folder?.id !== folderId) {
            data.folder = folderId;
          }
          await existing.update(data);
        }
        report.updated++;
      } else {
        if (!opts.dryRun) {
          const created = (await Item.create(data as any)) as ShwItem | null;
          if (!created) throw new Error('Item.create вернул null');
          result.itemId = created.id || '';
        }
        report.created++;
      }

      report.results.push(result);
    } catch (e) {
      report.errors++;
      report.results.push({
        itemId: '',
        baseId: item.baseId,
        status: 'skipped',
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return report;
}
