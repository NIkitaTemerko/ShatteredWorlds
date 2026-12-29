import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import examples from '../examples/item-components/force-bonus.json';
import { importItemCores, parseItemCores, validateItemCores } from '../src/modules/itemImport/lib';
import { IMPORT_ITEM_TYPES } from '../src/modules/itemImport/model';
import { itemCatalog } from '../src/modules/itemImport/model/catalog';
import {
  generateErrorPrompt,
  generateIconsPrompt,
  generateSchemaPrompt,
} from '../src/modules/itemImport/prompts';
import ImportItemsDialog from '../src/modules/itemImport/ui/ImportItemsDialog.svelte';
import { FOLDER_STRUCTURE } from '../src/shared/model/constants/folderStructure';

vi.mock('../src/shared/data/foundryIconsLoader', async () => {
  const { default: icons } = await import('../data/foundryIcons.json');
  return { loadFoundryIcons: async () => icons, getFoundryIconsCached: () => icons };
});

describe('Импорт конфигурации предметов', () => {
  it('открывает редактор и инструменты до загрузки файла', () => {
    const { body } = render(ImportItemsDialog);
    expect(body).toContain('Конфигурация JSON');
    expect(body).toContain('Скопировать схему');
    expect(body).toContain('Предпросмотр');
    expect(body).toContain('Импортировать');
    expect(body).toContain('Каталог предметов');
    expect(body).toContain('Зелье лечения');
    expect(body).toContain('Вставить пример');
  });

  it('предпросмотр смешанного массива различает создание и обновление без записи', async () => {
    const update = vi.fn();
    const create = vi.fn();
    vi.stubGlobal('game', { items: [{ system: { baseId: examples[0].baseId }, update }] });
    vi.stubGlobal('Item', { create });
    const items = await parseItemCores(JSON.stringify(examples));
    expect(validateItemCores(items).valid).toBe(true);
    const report = await importItemCores(items, { dryRun: true });
    expect(report).toMatchObject({ dryRun: true, updated: 1, created: 3, errors: 0 });
    expect(report.results[0]).toMatchObject({ baseId: examples[0].baseId, status: 'updated' });
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('отмечает повторный baseId и отклоняет одиночный объект', async () => {
    const items = await parseItemCores(JSON.stringify([examples[0], examples[0]]));
    expect(validateItemCores(items)).toMatchObject({
      valid: false,
      duplicates: [examples[0].baseId],
    });
    await expect(parseItemCores(JSON.stringify(examples[0]))).rejects.toThrow('массивом');
  });
});

function blocks(prompt: string) {
  return [...prompt.matchAll(/\x60{3}json\n([\s\S]*?)\n\x60{3}/g)].map((match) =>
    JSON.parse(match[1]),
  );
}

describe('Каталог мастера', () => {
  for (const type of IMPORT_ITEM_TYPES) {
    const group = FOLDER_STRUCTURE[type];
    const field = group.subtypeField;
    if (!field) throw new Error(`У ${type} нет поля подтипа`);
    it(`${type} — все подтипы из папок Foundry доступны ровно один раз`, () => {
      expect(itemCatalog[type].map((entry) => entry.id).sort()).toEqual(
        Object.keys(group.subfolders ?? {}).sort(),
      );
    });

    for (const template of itemCatalog[type]) {
      it(`${type}/${template.id} — генерация, проверка и импорт`, async () => {
        const [schema, example] = blocks(generateSchemaPrompt(template));
        expect(example).toEqual([template.example]);
        expect(schema.type).toBe('array');
        for (const modifier of ['modifyCheck', 'modifySave', 'modifyRollMode']) {
          const supportsRolls =
            type === 'equipment' || type === 'ability' || template.id === 'potion';
          expect(JSON.stringify(schema).includes(`"${modifier}"`)).toBe(supportsRolls);
        }
        expect(example[0].type).toBe(type);
        expect(example[0].system[field]).toBe(template.id);
        expect(template.schema.safeParse(example).success).toBe(true);
        const exported = z.fromJSONSchema(schema);
        expect(exported.safeParse(example).success).toBe(true);
        expect(exported.safeParse([{ ...example[0], type: 'other' }]).success).toBe(false);
        const wrong = structuredClone(example);
        wrong[0].system[field] = itemCatalog[type].find((other) => other.id !== template.id)?.id;
        expect(template.schema.safeParse(wrong).success).toBe(false);
        expect(exported.safeParse(wrong).success).toBe(false);

        const json = JSON.stringify(example);
        const items = await parseItemCores(json);
        expect(items[0]).toMatchObject(template.example);
        expect(validateItemCores(items).valid).toBe(true);
        expect(blocks(generateIconsPrompt(json))[1].length).toBeGreaterThan(0);
        const create = vi.fn().mockResolvedValue({ id: 'created' });
        vi.stubGlobal('game', { items: [] });
        vi.stubGlobal('Item', { create });
        expect(await importItemCores(items, { dryRun: true })).toMatchObject({
          created: 1,
          errors: 0,
        });
        expect(create).not.toHaveBeenCalled();
        expect(await importItemCores(items)).toMatchObject({ created: 1, errors: 0 });
        expect(create).toHaveBeenCalledWith(
          expect.objectContaining({
            type,
            name: template.example.name,
            system: expect.objectContaining({
              ...template.example.system,
              baseId: template.example.baseId,
            }),
          }),
        );
      });
    }
  }

  it('принимает режимы бросков в компонентах и проверяет их поля', async () => {
    const passive = itemCatalog.ability.find((option) => option.id === 'passive');
    if (!passive) throw new Error('Отсутствует шаблон пассивной способности');
    const [schema, example] = blocks(generateSchemaPrompt(passive));
    const exported = z.fromJSONSchema(schema);
    const primitive = {
      type: 'modifyRollMode',
      target: 'save',
      stat: 'all',
      mode: 'advantage',
    };
    example[0].system.components = [{ when: 'passive', primitive }];
    expect(exported.safeParse(example).success).toBe(true);
    expect(passive.schema.safeParse(example).success).toBe(true);
    const items = await parseItemCores(JSON.stringify(example));
    expect(validateItemCores(items).valid).toBe(true);
    for (const invalid of [
      { ...primitive, target: 'damage' },
      { ...primitive, mode: 'normal' },
      { ...primitive, stat: 'unknown' },
      { ...primitive, amount: 2 },
    ]) {
      example[0].system.components = [{ when: 'passive', primitive: invalid }];
      expect(exported.safeParse(example).success).toBe(false);
    }
  });

  it('для новых зелий требует компоненты, старые зелья по-прежнему импортирует', async () => {
    const potion = itemCatalog.consumable.find((option) => option.id === 'potion');
    if (!potion) throw new Error('Отсутствует шаблон зелья');
    const [schema] = blocks(generateSchemaPrompt(potion));
    const exported = z.fromJSONSchema(schema);
    expect(
      exported.safeParse([{ ...potion.example, system: { consumableType: 'potion' } }]).success,
    ).toBe(false);
    expect(JSON.stringify(schema)).toContain('modifyStat');
    expect(JSON.stringify(schema)).toContain('heal');
    const legacy = [
      {
        ...potion.example,
        system: {
          consumableType: 'potion',
          effects: [{ type: 'heal', amount: 5, duration: 0 }],
        },
      },
    ];
    expect(exported.safeParse(legacy).success).toBe(false);
    expect((await parseItemCores(JSON.stringify(legacy)))[0]).toMatchObject(legacy[0]);
  });

  it('запрещает компоненты на чужую цель в шаблоне активной способности', () => {
    const active = itemCatalog.ability.find((option) => option.id === 'active');
    if (!active) throw new Error('Отсутствует шаблон активной способности');
    const [schema, example] = blocks(generateSchemaPrompt(active));
    const exported = z.fromJSONSchema(schema);
    example[0].system.targeting.targetType = 'ally';
    expect(exported.safeParse(example).success).toBe(false);
    delete example[0].system.components;
    expect(exported.safeParse(example).success).toBe(true);
  });

  it('принимает смешанный каталог и даёт подсказку для исправления всех типов', async () => {
    const all = Object.values(itemCatalog)
      .flat()
      .map((option) => option.example);
    const json = JSON.stringify(all);
    const items = await parseItemCores(json);
    expect(validateItemCores(items).valid).toBe(true);
    expect(blocks(generateErrorPrompt('Ошибка', json))).toHaveLength(IMPORT_ITEM_TYPES.length + 1);
  });
});
