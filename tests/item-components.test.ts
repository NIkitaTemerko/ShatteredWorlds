import { render } from 'svelte/server';
import { assert, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import examples from '../examples/item-components/force-bonus.json';
import modeExamples from '../examples/item-components/roll-modes.json';
import rollExamples from '../examples/item-components/roll-modifiers.json';
import type { ShwActor } from '../src/documents/Actor/ShwActor';
import {
  getActiveItemEffects,
  getTimedItemContributions,
  refreshTimedItemEffects,
  removeItemEffect,
} from '../src/documents/Actor/timedItemEffects';
import { ShwItem } from '../src/documents/Item/ShwItem';
import {
  createItemCoreSchemas,
  type ValidatedItemCore,
} from '../src/modules/itemImport/model/schemas/itemCore';
import {
  buildCharacterRollExpression,
  resolveRollMode,
} from '../src/shared/helpers/Character/buildCharacterRollExpression';
import { prepareCharacterDerivedData } from '../src/shared/helpers/Character/prepareCharacterDerivedData';
import { createCharacterSystem } from '../src/storybook/fixtures/characterActor';
import {
  describeItem,
  describeStatSources,
  formatDuration,
  formatRemainingDuration,
} from '../src/view/BaseCharacter/itemPresentation';
import CharacterRollPanel from '../src/view/BaseCharacter/ui/CharacterRollPanel.svelte';

// ShwItem extends the Foundry global at module evaluation time.
vi.hoisted(() => {
  vi.stubGlobal('Item', class {});
});

const schemas = createItemCoreSchemas(new Set());
const ring = schemas.EquipmentItemSchema.parse(examples[0]);
const passive = schemas.AbilityItemSchema.parse(examples[1]);
const potion = schemas.ConsumableItemSchema.parse(examples[2]);
const ability = schemas.AbilityItemSchema.parse(examples[3]);

describe('Форматирование длительности', () => {
  it('показывает оставшиеся секунды как минуты и секунды', () => {
    expect(formatRemainingDuration({ unit: 'seconds', amount: 600 })).toBe('10:00');
    expect(formatRemainingDuration({ unit: 'seconds', amount: 599 })).toBe('09:59');
    expect(formatRemainingDuration({ unit: 'seconds', amount: 1 })).toBe('00:01');
    expect(formatDuration({ unit: 'seconds', amount: 600 })).toBe('10 мин');
  });

  it('сохраняет формат ручной длительности и ходов', () => {
    expect(formatRemainingDuration({ unit: 'manual' })).toBe(formatDuration({ unit: 'manual' }));
    expect(formatRemainingDuration({ unit: 'turns', amount: 3 })).toBe(
      formatDuration({ unit: 'turns', amount: 3 }),
    );
  });
});

function makeActor(...sources: ValidatedItemCore[]) {
  const system = createCharacterSystem();
  system.attributes.force.value = 15;
  const flags: Record<string, Record<string, Record<string, unknown>>> = {};
  const items: ShwItem[] = [];
  const actor = {
    type: 'character',
    uuid: 'Actor.test',
    flags,
    system,
    items,
    isCharacter: () => true,
    reset() {
      // Only the boundary to Foundry expects a full Document and Collection.
      const document = this as unknown as ShwActor<'character'>;
      prepareCharacterDerivedData(system, document, getTimedItemContributions(document));
    },
    async update(changes: Record<string, unknown>) {
      for (const [path, value] of Object.entries(changes)) {
        if (path === 'system.health.value') {
          system.health.value = Number(value);
          continue;
        }
        const [root, namespace, flag, key] = path.split('.');
        expect([root, namespace, flag]).toEqual(['flags', 'shattered-worlds', 'timedItemEffects']);
        flags[namespace] ??= {};
        flags[namespace][flag] ??= {};
        if (key.startsWith('-=')) delete flags[namespace][flag][key.slice(2)];
        else flags[namespace][flag][key] = value;
      }
      this.reset();
      return this;
    },
  };

  for (const source of sources) {
    const item = Object.assign(new ShwItem({ name: source.name, type: 'base' }), {
      id: source.baseId,
      uuid: `${actor.uuid}.Item.${source.baseId}`,
      name: source.name,
      type: source.type,
      system: structuredClone(source.system),
      actor,
    });
    item.update = async (changes = {}) => {
      const charges = 'system.uses.value' in changes ? changes['system.uses.value'] : undefined;
      if (typeof charges === 'number' && item.isConsumable()) item.system.uses.value = charges;
      return item;
    };
    items.push(item);
  }

  const combat = {
    id: 'test',
    started: true,
    round: 1,
    turn: 0,
    turns: [0, 1],
    combatants: [{ actor }],
  };
  const world = {
    time: { worldTime: 100 },
    actors: { contents: [actor] },
    items: new Map<string, ShwItem>(),
    combats: new Map<string, typeof combat>(),
    combat: undefined as typeof combat | undefined,
  };
  const callAll = vi.fn();
  vi.stubGlobal('game', world);
  vi.stubGlobal('Hooks', { callAll });
  vi.stubGlobal('ui', {});
  vi.stubGlobal('canvas', undefined);

  function startCombat(turn = 0) {
    combat.turn = turn;
    world.combat = combat;
    world.combats.set(combat.id, combat);
    return combat;
  }

  function expectForce(bonus: number) {
    actor.reset();
    expect(system.attributes.force.value).toBe(15);
    expect(system.totals.force).toBe(15 + bonus);
    expect(system.attributes.force.charBonus).toBe(Math.floor((15 + bonus) / 5));
    expect(system.totals.impulse).toBe(Number(bonus >= 5));
    return system.attributeStatSources.force.value;
  }

  return { actor, items, world, callAll, startCombat, expectForce };
}

describe('Импорт компонентов', () => {
  it('принимает четыре примера и отклоняет некорректные параметры и условия', () => {
    expect(schemas.ItemCoresArraySchema.parse(examples)).toHaveLength(4);
    for (const overrides of [
      { primitive: { type: 'unknown', stat: 'force', amount: 5 } },
      { primitive: { type: 'modifyStat', stat: 'health', amount: 5 } },
      { primitive: { type: 'modifyStat', stat: 'force', amount: '5' } },
      { when: 'passive' },
    ]) {
      const invalid = structuredClone(examples[0]);
      Object.assign(invalid.system.components[0], overrides);
      expect(schemas.ItemCoreSchema.safeParse(invalid).success).toBe(false);
    }
    const invalidPotion = structuredClone(examples[2]);
    const component = invalidPotion.system.components[0];
    assert('duration' in component);
    component.duration.amount = 0;
    expect(schemas.ItemCoreSchema.safeParse(invalidPotion).success).toBe(false);
  });

  it('включает зарегистрированный примитив в JSON Schema для генерации предметов', () => {
    for (const schema of [
      schemas.EquipmentItemSchema,
      schemas.AbilityItemSchema,
      schemas.ConsumableItemSchema,
    ]) {
      const json = z.toJSONSchema(schema, { unrepresentable: 'any' });
      expect(JSON.stringify(json)).toContain('"modifyStat"');
    }
  });
});

describe('Постоянные бонусы', () => {
  it('сохраняет компонент при инициализации кольца и даёт +5 только при экипировке', () => {
    const {
      items: [item],
      expectForce,
    } = makeActor(ring);
    assert(item.isEquipment());
    Reflect.deleteProperty(item.system, 'kind');
    item.prepareBaseData();
    expect(item.system.components).toEqual(ring.system.components);
    expectForce(0);
    item.system.equipped = true;
    const sources = expectForce(5);
    expect(sources.equipment).toBe(5);
    expect(sources.components).toEqual([
      { source: 'equipment', sourceId: item.uuid, sourceName: item.name, stat: 'force', amount: 5 },
    ]);
    expectForce(5);
    item.system.equipped = false;
    expectForce(0);
  });

  it('однократно учитывает пассивку персонажа, связанную с экипировкой', () => {
    const {
      items: [item, equipment],
      world,
      expectForce,
    } = makeActor(passive, ring);
    assert(equipment.isEquipment() && item.id);
    equipment.system.equipped = true;
    delete equipment.system.components;
    equipment.system.linkedItemIds = [item.id];
    world.items.set(item.id, item);
    const sources = expectForce(5);
    expect(sources.abilities).toBe(5);
    expect(sources.components?.[0].sourceId).toBe(item.uuid);
  });

  it('заменяет только старый бонус той же характеристики на том же предмете', () => {
    const {
      actor,
      items: [item],
      expectForce,
    } = makeActor(ring);
    assert(item.isEquipment());
    item.system.equipped = true;
    item.system.statBonuses = {
      modifiers: [
        { stat: 'helpers.totalForce', mode: 'add', value: 5 },
        { stat: 'attributes.force.extra', mode: 'add', value: 3 },
      ],
    };
    expect(expectForce(5).equipment).toBe(5);
    expect(actor.system.attributeStatSources.force.extra.equipment).toBe(3);
    expect(actor.system.attributes.force.extra).toBe(0);
    delete item.system.components;
    expect(expectForce(5)).toEqual({ base: 15, equipment: 5, abilities: 0 });
  });
});

describe('Временные эффекты', () => {
  it('показывает остаток по часам мира и убирает таймер вместе с бонусом', async () => {
    const {
      actor,
      items: [item],
      world,
    } = makeActor(potion);
    const owner = actor as unknown as ShwActor;
    const countdown = () => {
      const entry = getActiveItemEffects(owner)[0]?.active[0];
      return entry && formatRemainingDuration(entry.duration);
    };
    await expect(item.use()).resolves.toBe(true);
    expect(countdown()).toBe('10:00');
    Object.assign(world.time, { serverTime: 600_000 });
    expect(countdown()).toBe('10:00');
    world.time.worldTime += 12;
    refreshTimedItemEffects();
    expect(countdown()).toBe('09:48');
    expect(actor.system.totals.force).toBe(20);
    world.time.worldTime += 49 * 12;
    refreshTimedItemEffects();
    expect(countdown()).toBeUndefined();
    expect(actor.system.totals.force).toBe(15);
  });

  it('тратит заряд и действует 600 игровых секунд даже после удаления зелья', async () => {
    const {
      actor,
      items: [item],
      world,
      expectForce,
    } = makeActor(potion);
    expectForce(0);
    await expect(item.use()).resolves.toBe(true);
    await expect(item.use()).resolves.toBe(false);
    actor.items.length = 0;
    world.time.worldTime = 699;
    const sources = expectForce(5);
    expect(sources.temporary).toBe(5);
    expect(sources.components?.[0].sourceId).toBe(item.uuid);
    world.time.worldTime = 700;
    refreshTimedItemEffects();
    expect(actor.system.totals.force).toBe(15);
  });

  it('не применяет зелье из пустой стопки даже при оставшемся заряде', async () => {
    const {
      actor,
      items: [item],
    } = makeActor(potion);
    assert(item.isConsumable());
    item.system.quantity = 0;
    await expect(item.use()).resolves.toBe(false);
    expect(item.system.uses.value).toBe(1);
    expect(actor.flags).toEqual({});
  });

  it('после истечения не обновляет лист повторно до перемотки времени', async () => {
    const {
      actor,
      items: [item],
      world,
      callAll,
    } = makeActor(potion);
    await item.use();
    world.time.worldTime = 700;
    refreshTimedItemEffects();
    expect(actor.system.totals.force).toBe(15);
    world.time.worldTime = 701;
    refreshTimedItemEffects();
    expect(callAll).toHaveBeenCalledTimes(1);
    world.time.worldTime = 699;
    refreshTimedItemEffects();
    expect(actor.system.totals.force).toBe(20);
    expect(callAll).toHaveBeenCalledTimes(2);
  });

  it('требует боя и обновляет эффект способности до следующего хода', async () => {
    const {
      actor,
      items: [item],
      startCombat,
      expectForce,
    } = makeActor(ability);
    await expect(item.use()).resolves.toBe(false);
    const combat = startCombat(1);
    await expect(item.use()).resolves.toBe(true);
    await expect(item.use()).resolves.toBe(true);
    expect(expectForce(5).temporary).toBe(5);
    Object.assign(combat, { round: 2, turn: 0 });
    refreshTimedItemEffects();
    expect(actor.system.totals.force).toBe(15);
  });

  it('складывает кольцо и пассивку с одним из двух равных временных бонусов', async () => {
    const {
      items: [equipment, , consumable, active],
      startCombat,
      expectForce,
    } = makeActor(ring, passive, potion, ability);
    assert(equipment.isEquipment());
    equipment.system.equipped = true;
    startCombat();
    await consumable.use();
    await active.use();
    const { components, ...totals } = expectForce(15);
    expect(totals).toEqual({ base: 15, equipment: 5, abilities: 5, temporary: 5 });
    expect(components?.filter((c) => c.source === 'temporary')).toHaveLength(1);
    expect(components?.map(({ amount }) => amount)).toEqual([5, 5, 5]);
  });

  it('возвращает заряд при ошибке и сохраняет поведение старых зелий', async () => {
    const {
      actor,
      items: [configured, legacy],
      expectForce,
    } = makeActor(potion, { ...potion, baseId: 'legacy-potion' });
    assert(configured.isConsumable() && legacy.isConsumable());
    vi.spyOn(actor, 'update').mockRejectedValueOnce(new Error('Actor update failed'));
    await expect(configured.use()).rejects.toThrow('Actor update failed');
    expect(configured.system.uses.value).toBe(1);
    expectForce(0);
    delete legacy.system.components;
    await expect(legacy.use()).resolves.toBe(true);
    expect(legacy.system.uses.value).toBe(0);
    expect(actor.flags).toEqual({});
  });
});

describe('Запись расхода и эффекта в Foundry', () => {
  it('не списывает заряд за частично допустимый набор компонентов', async () => {
    const {
      actor,
      items: [item],
    } = makeActor(potion);
    assert(item.isConsumable());
    item.system.components?.push({
      when: 'passive',
      primitive: { type: 'modifyStat', stat: 'will', amount: 2 },
    });
    await expect(item.use()).resolves.toBe(false);
    expect(item.system.uses.value).toBe(1);
    expect(actor.flags).toEqual({});
  });

  it('двойной клик списывает один заряд, следующее применение обновляет срок', async () => {
    const {
      items: [item],
      world,
      expectForce,
    } = makeActor(potion);
    assert(item.isConsumable());
    item.system.uses.value = 2;
    await expect(Promise.all([item.use(), item.use()])).resolves.toEqual([true, false]);
    expect(item.system.uses.value).toBe(1);
    world.time.worldTime = 200;
    await expect(item.use()).resolves.toBe(true);
    expect(item.system.uses.value).toBe(0);
    expectForce(5);
    world.time.worldTime = 700;
    expectForce(5);
    world.time.worldTime = 800;
    expectForce(0);
  });

  it('отмена списания оставляет персонажа без эффекта и позволяет повторить попытку', async () => {
    const {
      actor,
      items: [item],
    } = makeActor(potion);
    vi.spyOn(item, 'update').mockResolvedValueOnce(undefined);
    await expect(item.use()).resolves.toBe(false);
    expect(actor.flags).toEqual({});
    await expect(item.use()).resolves.toBe(true);
  });

  it('не расходует зелье с длительностью в ходах, если владелец вне боя', async () => {
    const {
      actor,
      items: [item],
      startCombat,
    } = makeActor(potion);
    assert(item.isConsumable());
    item.system.components?.push({
      when: 'used',
      primitive: { type: 'modifyStat', stat: 'will', amount: 2 },
      duration: { unit: 'turns', amount: 1 },
    });
    startCombat().combatants.length = 0;
    await expect(item.use()).resolves.toBe(false);
    expect(item.system.uses.value).toBe(1);
    expect(actor.flags).toEqual({});
  });
});

describe('Представление предмета на листе персонажа', () => {
  it('показывает условия кольца и пассивки без кнопки применения', () => {
    const {
      items: [equipment, skill],
      expectForce,
    } = makeActor(ring, passive);
    expect(describeItem(equipment)).toEqual({
      effects: [{ label: 'Напор', value: '+5', condition: 'Пока надето' }],
    });
    expect(describeItem(skill)).toEqual({
      effects: [{ label: 'Напор', value: '+5', condition: 'Пассивно' }],
    });
    expectForce(5);
  });

  it('собирает одно действие для нескольких эффектов без списания при просмотре', async () => {
    const {
      actor,
      items: [item],
    } = makeActor(potion);
    assert(item.isConsumable());
    item.system.components?.push({
      when: 'used',
      duration: { unit: 'seconds', amount: 45 },
      primitive: { type: 'modifyStat', stat: 'will', amount: -2 },
    });
    const snapshot = structuredClone(item.system);
    expect(describeItem(item)).toEqual({
      effects: [
        { label: 'Напор', value: '+5', condition: 'При применении · 10 мин' },
        { label: 'Воля', value: '-2', condition: 'При применении · 45 с' },
      ],
      action: { label: 'Выпить', charges: 1 },
    });
    expect(item.system).toEqual(snapshot);
    expect(actor.flags).toEqual({});
    await expect(item.use()).resolves.toBe(true);
    expect(describeItem(item).action).toMatchObject({ label: 'Выпить', blocked: 'Нет зарядов' });
  });

  it('сверяет доступность способности с боем при просмотре и повторно при применении', async () => {
    const {
      items: [skill],
      startCombat,
      actor,
    } = makeActor(ability);
    expect(describeItem(skill)).toEqual({
      effects: [{ label: 'Напор', value: '+5', condition: 'При применении · 1 ход' }],
      action: { label: 'Применить', blocked: 'Персонаж должен участвовать в бою' },
    });
    const combat = startCombat();
    expect(describeItem(skill).action).toEqual({ label: 'Применить' });
    combat.started = false;
    await expect(skill.use()).resolves.toBe(false);
    expect(actor.flags).toEqual({});
  });

  it('не придумывает действия старым предметам и не показывает часть повреждённого эффекта', () => {
    const {
      items: [item],
    } = makeActor(potion);
    const original = item.system.components;
    delete item.system.components;
    expect(describeItem(item)).toEqual({ effects: [] });
    item.system.components = [
      ...(original ?? []),
      { when: 'passive', primitive: { type: 'modifyStat', stat: 'force', amount: 10 } },
    ];
    expect(describeItem(item)).toEqual({
      effects: [],
      action: { label: 'Выпить', blocked: 'Некорректные эффекты предмета' },
    });
  });

  it('показывает названия под источниками без повторного сложения с итогом', async () => {
    const {
      items: [equipment, consumable],
      expectForce,
    } = makeActor(ring, potion);
    assert(equipment.isEquipment());
    equipment.system.equipped = true;
    await consumable.use();
    const sources = expectForce(10);
    const rows = describeStatSources(sources);
    expect(rows.map(({ key, value }) => [key, value])).toEqual([
      ['base', 15],
      ['equipment', 5],
      ['abilities', 0],
      ['temporary', 5],
    ]);
    expect(rows.find((row) => row.key === 'equipment')?.details).toEqual([
      { label: 'Кольцо напора', value: '+5' },
    ]);
    expect(rows.find((row) => row.key === 'temporary')?.details).toEqual([
      { label: 'Зелье напора', value: '+5' },
    ]);
    expect(describeStatSources(sources, false).map((row) => row.key)).toEqual(['base']);
  });
});

describe('Единое поведение компонентов в карточке и расчёте', () => {
  it('отклоняет несовместимую смесь условий целиком даже на надетом предмете', () => {
    const {
      items: [item],
      expectForce,
    } = makeActor(ring);
    assert(item.isEquipment());
    item.system.equipped = true;
    item.system.components?.push({
      when: 'passive',
      primitive: { type: 'modifyStat', stat: 'force', amount: 1 },
    });
    expect(describeItem(item)).toEqual({ effects: [] });
    expectForce(0);
  });

  it('не исполняет пассивку как действие', async () => {
    const {
      actor,
      items: [item],
    } = makeActor(passive);
    await expect(item.use()).resolves.toBe(false);
    expect(actor.flags).toEqual({});
  });

  it('не подменяет владельца у предмета из справочника', async () => {
    const {
      actor,
      items: [item],
    } = makeActor(ability);
    Object.assign(item, { actor: null });
    expect(describeItem(item).action?.blocked).toBe('Предмет должен принадлежать персонажу');
    await expect(item.use()).resolves.toBe(false);
    expect(actor.flags).toEqual({});
  });
});

describe('Контекст применения на листе', () => {
  it('использует активный бой владельца, даже если в трекере открыт другой бой', async () => {
    const {
      items: [item],
      startCombat,
      world,
      expectForce,
    } = makeActor(ability);
    const active = startCombat();
    Object.assign(world.combats, { active });
    world.combat = { ...active, id: 'other', combatants: [] };
    expect(describeItem(item).action?.blocked).toBeUndefined();
    await expect(item.use()).resolves.toBe(true);
    expectForce(5);
  });

  it('не применяет к владельцу способность, требующую другую цель', async () => {
    const {
      actor,
      items: [item],
      startCombat,
    } = makeActor(ability);
    assert(item.isAbility() && item.system.category === 'active');
    item.system.targeting.targetType = 'ally';
    startCombat();
    expect(describeItem(item).action?.blocked).toBe('Поддерживается только применение на себя');
    await expect(item.use()).resolves.toBe(false);
    expect(actor.flags).toEqual({});
  });

  it('при возврате к старому формату по baseId убирает эффекты предыдущей редакции', async () => {
    const { importItemCores } = await import('../src/modules/itemImport/lib/importItems');
    const update = vi.fn();
    vi.stubGlobal('game', {
      items: [{ id: 'test', system: { ...ring.system, baseId: ring.baseId }, update }],
    });
    const legacy = { ...ring, system: { slot: 'ring' } };
    await importItemCores([legacy], { dryRun: true });
    expect(update).not.toHaveBeenCalled();
    expect((await importItemCores([legacy])).updated).toBe(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        system: { slot: 'ring', baseId: ring.baseId, '-=components': null },
      }),
    );
    await importItemCores([ring]);
    expect(update.mock.calls.at(-1)?.[0].system).toEqual({ ...ring.system, baseId: ring.baseId });
  });
});

describe('Повторное применение и снятие', () => {
  it('при остановленном времени блокирует повтор до записи и вновь разрешает его через секунду', async () => {
    const {
      actor,
      items: [item],
      world,
      expectForce,
    } = makeActor(potion);
    assert(item.isConsumable());
    item.system.uses.value = 2;
    expect(await item.use()).toBe(true);
    const writeItem = vi.spyOn(item, 'update');
    const writeActor = vi.spyOn(actor, 'update');
    expect(describeItem(item).action).toMatchObject({
      charges: 1,
      blocked: expect.stringContaining('уже действует'),
    });
    expect(await item.use()).toBe(false);
    expect(writeItem).not.toHaveBeenCalled();
    expect(writeActor).not.toHaveBeenCalled();
    world.time.worldTime += 1;
    expect(describeItem(item).action?.blocked).toBeUndefined();
    expect(await item.use()).toBe(true);
    expect(item.system.uses.value).toBe(0);
    world.time.worldTime = 700;
    expectForce(5);
    expect(getActiveItemEffects(actor as unknown as ShwActor)[0].active[0].duration).toEqual({
      unit: 'seconds',
      amount: 1,
    });
    world.time.worldTime++;
    expectForce(0);
  });

  it('сохраняет ручной эффект при перемотке и позволяет снять только его после удаления предмета', async () => {
    const { actor, items, world, expectForce, startCombat } = makeActor(potion, ability);
    const [item, skill] = items;
    const owner = actor as unknown as ShwActor;
    assert(item.isConsumable());
    item.system.components = [
      {
        when: 'used',
        primitive: { type: 'modifyStat', stat: 'force', amount: 5 },
        duration: { unit: 'manual' },
      },
    ];
    item.system.uses.value = 2;
    expect(describeItem(item).effects[0].condition).toContain('До снятия');
    expect(await item.use()).toBe(true);
    world.time.worldTime += 900000;
    expect(await item.use()).toBe(false);
    expect(item.system.uses.value).toBe(1);
    items.shift();
    startCombat();
    expect(await skill.use()).toBe(true);
    expectForce(5);
    expect(getActiveItemEffects(owner)).toHaveLength(2);
    expect(await removeItemEffect(owner, item.uuid)).toBe(true);
    expect(await removeItemEffect(owner, item.uuid)).toBe(false);
    expectForce(5);
    expect(getActiveItemEffects(owner)[0].sourceId).toBe(skill.uuid);
  });
});

describe('Пересечение временных эффектов', () => {
  const strongPotion = schemas.ConsumableItemSchema.parse({
    ...potion,
    baseId: 'strong-force',
    name: 'Сильное зелье напора',
    system: {
      ...potion.system,
      components: [
        {
          when: 'used',
          primitive: { type: 'modifyStat', stat: 'force', amount: 10 },
          duration: { unit: 'seconds', amount: 180 },
        },
      ],
    },
  });

  it.each([
    true,
    false,
  ])('сохраняет независимые сроки +10 и +5, сильное первым — %s', async (strongFirst) => {
    const {
      actor,
      items: [weak, strong],
      world,
      expectForce,
    } = makeActor(potion, strongPotion);
    const owner = actor as unknown as ShwActor;
    for (const item of strongFirst ? [strong, weak] : [weak, strong]) {
      expect(await item.use()).toBe(true);
      assert(item.isConsumable());
      expect(item.system.uses.value).toBe(0);
    }
    const snapshots = structuredClone(actor.flags);
    const active = getActiveItemEffects(owner);
    expect(active.find((e) => e.sourceId === weak.uuid)?.active[0].suppressed).toBe(true);
    expect(active.find((e) => e.sourceId === strong.uuid)?.active[0].suppressed).toBe(false);
    world.time.worldTime = 279;
    expect(expectForce(10).components?.map((c) => c.sourceId)).toEqual([strong.uuid]);
    world.time.worldTime = 280;
    refreshTimedItemEffects();
    expect(actor.system.totals.force).toBe(20);
    expect(getActiveItemEffects(owner)).toMatchObject([
      {
        sourceId: weak.uuid,
        active: [{ suppressed: false, duration: { unit: 'seconds', amount: 420 } }],
      },
    ]);
    world.time.worldTime = 700;
    expectForce(0);
    world.time.worldTime = 200;
    expectForce(10);
    expect(actor.flags).toEqual(snapshots);
  });

  it('при снятии сильного эффекта возвращает слабый, не подавляя другую характеристику', async () => {
    const {
      actor,
      items: [weak, strong],
      expectForce,
    } = makeActor(potion, strongPotion);
    const owner = actor as unknown as ShwActor;
    weak.system.components?.push({
      when: 'used',
      primitive: { type: 'modifyStat', stat: 'will', amount: 3 },
      duration: { unit: 'manual' },
    });
    await weak.use();
    await strong.use();
    expectForce(10);
    expect(actor.system.attributeStatSources.will.value.temporary).toBe(3);
    expect(getActiveItemEffects(owner).find((e) => e.sourceId === weak.uuid)?.active).toMatchObject(
      [
        { stat: 'force', suppressed: true },
        { stat: 'will', suppressed: false },
      ],
    );
    expect(await removeItemEffect(owner, strong.uuid)).toBe(true);
    expectForce(5);
    expect(actor.system.attributeStatSources.will.value.temporary).toBe(3);
  });

  it('не возвращает слабый эффект, срок которого уже истёк', async () => {
    const {
      items: [weak, strong],
      world,
      expectForce,
    } = makeActor(potion, strongPotion);
    await weak.use();
    world.time.worldTime = 650;
    await strong.use();
    world.time.worldTime = 700;
    expectForce(10);
    world.time.worldTime = 830;
    expectForce(0);
  });
});

describe('Мгновенное лечение', () => {
  const heal = { when: 'used', primitive: { type: 'heal', amount: 7 } } as const;
  const healingPotion = schemas.ConsumableItemSchema.parse({
    ...potion,
    system: { ...potion.system, components: [heal] },
  });

  it('восстанавливает ОЗ до максимума, не создаёт таймер и сохраняет заряд при полном здоровье', async () => {
    const {
      actor,
      items: [item],
    } = makeActor(healingPotion);
    assert(item.isConsumable());
    actor.reset();
    const hp = actor.system.health;
    hp.value = actor.system.totals.health - 3;
    item.system.uses.value = 2;
    expect(describeItem(item).effects[0].value).toContain('+7');
    expect(await item.use()).toBe(true);
    expect(hp.value).toBe(actor.system.totals.health);
    expect(actor.flags).toEqual({});
    expect(describeItem(item).action?.blocked).toContain('полное');
    expect(await item.use()).toBe(false);
    expect(item.system.uses.value).toBe(1);
  });

  it('лечит и даёт бонус за один заряд, повтор с тем же сроком лечит без удвоения', async () => {
    const {
      actor,
      items: [item],
      expectForce,
    } = makeActor(potion);
    assert(item.isConsumable());
    item.system.components?.push(heal);
    item.system.uses.value = 2;
    actor.reset();
    actor.system.health.value = 1;
    const update = vi.spyOn(actor, 'update');
    expect(await item.use()).toBe(true);
    expect(update).toHaveBeenCalledTimes(1);
    expect(actor.system.health.value).toBe(8);
    expectForce(5);
    expect(await item.use()).toBe(true);
    expect(actor.system.health.value).toBe(15);
    expectForce(5);
    expect(item.system.uses.value).toBe(0);
  });

  it('отклоняет лечение с длительностью, пассивное лечение и отрицательную величину', () => {
    for (const component of [
      { ...heal, duration: { unit: 'manual' } },
      { ...heal, when: 'passive' },
      { ...heal, primitive: { type: 'heal', amount: -2 } },
    ]) {
      expect(
        schemas.ConsumableItemSchema.safeParse({
          ...potion,
          system: { ...potion.system, components: [component] },
        }).success,
      ).toBe(false);
    }
    expect(
      schemas.EquipmentItemSchema.safeParse({
        ...ring,
        system: { ...ring.system, components: [{ ...heal, when: 'equipped' }] },
      }).success,
    ).toBe(false);
  });
});

describe('Бонусы проверок и спасбросков', () => {
  it('проверяет целые знаковые величины и допустимые характеристики обоих примитивов', () => {
    for (const type of ['modifyCheck', 'modifySave']) {
      const withPrimitive = (stat: string, amount: unknown) => ({
        ...ring,
        system: {
          ...ring.system,
          components: [{ when: 'equipped', primitive: { type, stat, amount } }],
        },
      });
      for (const stat of ['all', 'force', 'will']) {
        expect(schemas.EquipmentItemSchema.safeParse(withPrimitive(stat, -2)).success).toBe(true);
      }
      for (const [stat, amount] of [
        ['health', 2],
        ['force', 1.5],
        ['force', '2'],
      ]) {
        expect(
          schemas.EquipmentItemSchema.safeParse(withPrimitive(String(stat), amount)).success,
        ).toBe(false);
      }
    }
  });

  it('применяет проверки и спасброски отдельно от значения характеристики и формирует броски', () => {
    const checkRing = schemas.EquipmentItemSchema.parse({
      ...ring,
      system: {
        ...ring.system,
        components: [
          { when: 'equipped', primitive: { type: 'modifyCheck', stat: 'all', amount: 2 } },
        ],
      },
    });
    const savePassive = schemas.AbilityItemSchema.parse({
      ...passive,
      system: {
        ...passive.system,
        components: [
          { when: 'passive', primitive: { type: 'modifySave', stat: 'force', amount: -1 } },
        ],
      },
    });
    const {
      actor,
      items: [equipment],
    } = makeActor(checkRing, savePassive);
    assert(equipment.isEquipment());
    equipment.system.equipped = true;
    actor.reset();
    const { attributes, totals, attributeStatSources } = actor.system;
    expect([attributes.force.value, totals.force]).toEqual([15, 15]);
    expect([attributes.force.charBonus, attributes.force.saveBonus]).toEqual([5, 2]);
    expect([attributes.will.charBonus, attributes.will.saveBonus]).toEqual([2, 0]);
    expect(attributeStatSources.force.charBonus.equipment).toBe(2);
    expect(attributeStatSources.force.saveBonus.abilities).toBe(-1);
    expect(buildCharacterRollExpression(attributes, 'force', false, 'adv', 20, 1)).toBe(
      '2d20kh1 + 6',
    );
    expect(buildCharacterRollExpression(attributes, 'force', true, 'dis', 20)).toBe('2d20kl1 + 2');
    expect(buildCharacterRollExpression(attributes, 'natural', true, 'normal', 20)).toBe('1d20');
    equipment.system.equipped = false;
    actor.reset();
    expect(attributes.force.charBonus).toBe(3);
  });

  it('перекрывает только совпадающий путь старого бонуса на том же предмете', () => {
    const checkRing = schemas.EquipmentItemSchema.parse({
      ...ring,
      system: {
        ...ring.system,
        components: [
          { when: 'equipped', primitive: { type: 'modifyCheck', stat: 'force', amount: 2 } },
        ],
      },
    });
    const {
      actor,
      items: [equipment],
    } = makeActor(checkRing);
    assert(equipment.isEquipment());
    equipment.system.equipped = true;
    equipment.system.statBonuses = {
      modifiers: [
        { stat: 'attributes.force.charBonus', mode: 'add', value: 99 },
        { stat: 'attributes.force.saveBonus', mode: 'add', value: 4 },
        { stat: 'attributes.force.value', mode: 'add', value: 5 },
      ],
    };
    actor.reset();
    expect(actor.system.totals.force).toBe(20);
    expect(actor.system.attributes.force.charBonus).toBe(6);
    expect(actor.system.attributes.force.saveBonus).toBe(8);
    expect(actor.system.attributeStatSources.force.charBonus.equipment).toBe(2);
  });

  it('сравнивает временные бонусы по характеристике, виду броска и знаку и возвращает слабый после истечения сильного', async () => {
    function timedPotion(id: string, seconds: number, type: string, stat: string, amount: number) {
      return schemas.ConsumableItemSchema.parse({
        ...potion,
        baseId: id,
        system: {
          ...potion.system,
          components: [
            {
              when: 'used',
              duration: { unit: 'seconds', amount: seconds },
              primitive: { type, stat, amount },
            },
          ],
        },
      });
    }
    const { actor, items, world } = makeActor(
      timedPotion('all-check', 600, 'modifyCheck', 'all', 2),
      timedPotion('force-check', 100, 'modifyCheck', 'force', 5),
      timedPotion('negative-check', 300, 'modifyCheck', 'force', -3),
      timedPotion('force-save', 600, 'modifySave', 'force', 4),
    );
    for (const item of items) await expect(item.use()).resolves.toBe(true);
    actor.reset();
    const { attributes, attributeStatSources } = actor.system;
    expect([
      attributes.force.charBonus,
      attributes.will.charBonus,
      attributes.force.saveBonus,
    ]).toEqual([5, 2, 7]);
    expect(attributeStatSources.force.charBonus.temporary).toBe(2);
    expect(attributeStatSources.force.saveBonus.temporary).toBe(4);
    world.time.worldTime = 200;
    refreshTimedItemEffects();
    expect([
      attributes.force.charBonus,
      attributes.will.charBonus,
      attributes.force.saveBonus,
    ]).toEqual([2, 2, 7]);
    expect(attributeStatSources.force.charBonus.temporary).toBe(-1);
    world.time.worldTime = 400;
    refreshTimedItemEffects();
    expect(attributes.force.charBonus).toBe(5);
    world.time.worldTime = 700;
    refreshTimedItemEffects();
    expect([
      attributes.force.charBonus,
      attributes.will.charBonus,
      attributes.force.saveBonus,
    ]).toEqual([3, 0, 3]);
  });
});

it('показывает раздельные источники проверок и спасбросков из примеров книги', async () => {
  const [aura, overload] = schemas.ItemCoresArraySchema.parse(rollExamples);
  const {
    actor,
    items: [faith, penalty],
  } = makeActor(aura, overload);
  actor.system.attributes.will.value = 15;
  expect(describeItem(faith).effects[0]).toMatchObject({ label: 'Проверка · Воля', value: '+1' });
  expect(describeItem(penalty).effects.map(({ label }) => label)).toEqual([
    'Все проверки',
    'Все спасброски',
  ]);
  await expect(penalty.use()).resolves.toBe(true);
  const will = actor.system.attributes.will;
  expect([will.value, will.charBonus, will.saveBonus]).toEqual([15, 3, 2]);
  const sources = actor.system.attributeStatSources.will;
  expect(sources.value.components).toBeUndefined();
  expect(sources.charBonus.components?.map((c) => c.sourceName)).toEqual([
    penalty.name,
    faith.name,
  ]);
  expect(sources.saveBonus.components?.map((c) => c.sourceName)).toEqual([penalty.name]);
  const owner = actor as unknown as ShwActor;
  expect(getActiveItemEffects(owner)).toHaveLength(1);
  await expect(removeItemEffect(owner, penalty.uuid)).resolves.toBe(true);
  expect([will.value, will.charBonus, will.saveBonus]).toEqual([15, 4, 3]);
});

describe('Преимущество и помеха от предметов', () => {
  const modePrimitive = (
    mode: 'advantage' | 'disadvantage',
    target: 'check' | 'save' = 'save',
    stat: 'force' | 'will' | 'all' = 'force',
  ) => ({ type: 'modifyRollMode', target, stat, mode }) as const;

  function withMode(
    source: ValidatedItemCore,
    when: 'equipped' | 'passive' | 'used',
    primitive: ReturnType<typeof modePrimitive>,
    seconds = 60,
  ) {
    const component =
      when === 'used'
        ? { when, primitive, duration: { unit: 'seconds', amount: seconds } }
        : { when, primitive };
    return schemas.ItemCoreSchema.parse({
      ...source,
      system: { ...source.system, components: [component] },
    });
  }

  it('проверяет параметры примитива и обязательную длительность применения', () => {
    const valid = withMode(ring, 'equipped', modePrimitive('advantage'));
    expect(schemas.ItemCoreSchema.safeParse(valid).success).toBe(true);
    for (const primitive of [
      { ...modePrimitive('advantage'), target: 'attack' },
      { ...modePrimitive('advantage'), target: 'damage' },
      { ...modePrimitive('advantage'), stat: 'health' },
      { ...modePrimitive('advantage'), mode: 'normal' },
      { ...modePrimitive('advantage'), amount: 1 },
    ]) {
      expect(
        schemas.ItemCoreSchema.safeParse({
          ...ring,
          system: { ...ring.system, components: [{ when: 'equipped', primitive }] },
        }).success,
      ).toBe(false);
    }
    expect(
      schemas.ItemCoreSchema.safeParse({
        ...potion,
        system: {
          ...potion.system,
          components: [{ when: 'used', primitive: modePrimitive('advantage') }],
        },
      }).success,
    ).toBe(false);
  });

  it('пересчитывает экипировку и пассивку, учитывает совпадение и отмену режимов', () => {
    const {
      actor,
      items: [equipment],
    } = makeActor(
      withMode(ring, 'equipped', modePrimitive('advantage')),
      withMode(passive, 'passive', modePrimitive('advantage', 'save', 'all')),
    );
    assert(equipment.isEquipment());
    const mode = (
      key: 'force' | 'will' | 'natural',
      target: 'check' | 'save',
      manual: 'normal' | 'adv' | 'dis' = 'normal',
    ) => resolveRollMode(actor.system.rollModes, key, target, manual);
    actor.reset();
    expect(mode('force', 'save')).toBe('adv');
    equipment.system.equipped = true;
    actor.reset();
    expect(actor.system.rollModes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'equipment',
          sourceId: equipment.uuid,
          sourceName: equipment.name,
          target: 'save',
          stat: 'force',
          mode: 'advantage',
        }),
        expect.objectContaining({
          source: 'abilities',
          target: 'save',
          stat: 'all',
          mode: 'advantage',
        }),
      ]),
    );
    expect(mode('force', 'save')).toBe('adv');
    expect(mode('will', 'save')).toBe('adv');
    expect(mode('force', 'check')).toBe('normal');
    expect(mode('force', 'save', 'dis')).toBe('adv');
    expect(mode('will', 'save', 'dis')).toBe('normal');
    expect(mode('natural', 'save')).toBe('normal');
    expect(mode('natural', 'save', 'dis')).toBe('dis');
    equipment.system.equipped = false;
    actor.reset();
    expect(actor.system.rollModes).toHaveLength(1);
  });

  it('попарно вычитает источники и меняет режим по мере их истечения', async () => {
    const timed = (id: string, mode: 'advantage' | 'disadvantage', seconds: number) =>
      withMode({ ...potion, baseId: id }, 'used', modePrimitive(mode), seconds);
    const { actor, items, world } = makeActor(
      timed('short-adv', 'advantage', 10),
      timed('long-adv', 'advantage', 20),
      timed('long-dis', 'disadvantage', 30),
    );
    for (const item of items) await expect(item.use()).resolves.toBe(true);
    const modeAt = (time: number) => {
      world.time.worldTime = time;
      refreshTimedItemEffects();
      return resolveRollMode(actor.system.rollModes, 'force', 'save');
    };
    expect([modeAt(100), modeAt(110), modeAt(120), modeAt(130)]).toEqual([
      'adv',
      'normal',
      'dis',
      'normal',
    ]);
  });

  it('показывает источники и отдельные формулы из импортированных примеров на листе', async () => {
    const {
      actor,
      items: [shield, intoxication],
    } = makeActor(...schemas.ItemCoresArraySchema.parse(modeExamples));
    const panel = () =>
      render(CharacterRollPanel, { props: { actor: actor as unknown as ShwActor } }).body;
    await expect(intoxication.use()).resolves.toBe(true);
    const body = panel();
    expect(body).toContain(shield.name);
    expect(body).toContain(intoxication.name);
    expect(body).toContain('Авто');
    expect(body).not.toContain('Атака');
    expect(body.match(/2d20kl1 \+ 3/g)).toHaveLength(1);
    expect(body).toContain('2d20kh1 + 3');
    expect(describeItem(intoxication).effects.map(({ label, value }) => [label, value])).toEqual([
      ['Проверка · Все характеристики', 'Помеха'],
    ]);
    await expect(removeItemEffect(actor as unknown as ShwActor, intoxication.uuid)).resolves.toBe(
      true,
    );
    const sober = panel();
    expect(sober).not.toContain(intoxication.name);
    expect(sober).not.toContain('2d20kl1');
    expect(sober).toContain('2d20kh1 + 3');
  });

  it('сохраняет снимок зелья, списывает заряд и убирает режим после истечения', async () => {
    const {
      actor,
      items: [item],
      world,
    } = makeActor(withMode(potion, 'used', modePrimitive('disadvantage')));
    assert(item.isConsumable());
    await expect(item.use()).resolves.toBe(true);
    expect(item.system.uses.value).toBe(0);
    await expect(item.use()).resolves.toBe(false);
    item.system.components = [];
    actor.items.length = 0;
    const owner = actor as unknown as ShwActor;
    expect(getActiveItemEffects(owner)).toHaveLength(1);
    world.time.worldTime = 159;
    refreshTimedItemEffects();
    expect(resolveRollMode(actor.system.rollModes, 'force', 'save', 'normal')).toBe('dis');
    expect(actor.system.rollModes).toEqual([
      expect.objectContaining({
        source: 'temporary',
        sourceId: item.uuid,
        sourceName: item.name,
        target: 'save',
        stat: 'force',
        mode: 'disadvantage',
      }),
    ]);
    world.time.worldTime = 160;
    refreshTimedItemEffects();
    expect(actor.system.rollModes).toEqual([]);
    expect(resolveRollMode(actor.system.rollModes, 'force', 'save', 'normal')).toBe('normal');
  });

  it('отменяет временный источник и пересчитывает оставшийся режим', async () => {
    const first = withMode(potion, 'used', modePrimitive('advantage', 'check'), 30);
    const second = withMode(
      { ...potion, baseId: 'mode-second', name: 'Второе зелье' },
      'used',
      modePrimitive('disadvantage', 'check'),
      60,
    );
    const {
      actor,
      items: [advantage, disadvantage],
      world,
    } = makeActor(first, second);
    await expect(advantage.use()).resolves.toBe(true);
    await expect(disadvantage.use()).resolves.toBe(true);
    const owner = actor as unknown as ShwActor;
    expect(actor.system.rollModes).toHaveLength(2);
    expect(resolveRollMode(actor.system.rollModes, 'force', 'check', 'normal')).toBe('normal');
    await expect(removeItemEffect(owner, advantage.uuid)).resolves.toBe(true);
    expect(resolveRollMode(actor.system.rollModes, 'force', 'check', 'normal')).toBe('dis');
    world.time.worldTime = 160;
    refreshTimedItemEffects();
    expect(actor.system.rollModes).toEqual([]);
  });
});
