import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import examples from '../examples/item-components/force-bonus.json';
import healing from '../examples/item-components/healing.json';
import type { ShwItem } from '../src/documents/Item/ShwItem';
import { createItemCoreSchemas } from '../src/modules/itemImport/model/schemas/itemCore';
import ComponentEditor from '../src/view/ItemSheet/ui/ComponentEditor.svelte';
import ItemShell from '../src/view/ItemSheet/ui/ItemShell.svelte';

const schemas = createItemCoreSchemas(new Set());

function fixture(index: number) {
  return { ...schemas.ItemCoreSchema.parse(examples[index]), isOwner: true } as unknown as ShwItem;
}

describe('Полная карточка предмета', () => {
  it('отображает бонус и длительность зелья вместо пустого списка старых эффектов', () => {
    const item = fixture(2);
    const { body } = render(ItemShell, { props: { item } });
    expect(body).toContain('Напор +5');
    expect(body).toContain('При применении · 10 мин');
    expect(body).not.toContain('Нет эффектов');
  });

  it.each([
    [0, 'Пока надето'],
    [1, 'Пассивно'],
    [3, 'При применении · 1 ход'],
  ] as const)('отображает условие для предмета %i', (index, condition) => {
    const item = fixture(index);
    const { body } = render(ComponentEditor, { props: { item } });
    expect(body).toContain('Напор +5');
    expect(body).toContain(condition);
  });

  it('различает мгновенное лечение и ручной бонус', () => {
    const items = schemas.ItemCoresArraySchema.parse(healing);
    expect(items).toHaveLength(2);
    const item = items[1] as unknown as ShwItem;
    const { body } = render(ItemShell, { props: { item } });
    expect(body).toContain('+5 ОЗ');
    expect(body).toContain('Мгновенно');
    expect(body).toContain('Воля +2');
    expect(body).toContain('До снятия');
  });
});
