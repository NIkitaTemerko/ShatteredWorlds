import { assert, describe, expect, it } from 'vitest';
import { planActivation, planConsumption } from '../src/shared/model/itemComponents/activation';
import { resolveTimedItemEffects } from '../src/shared/model/itemComponents/timing';

const boost = {
  when: 'used',
  duration: { unit: 'seconds', amount: 600 },
  primitive: { type: 'modifyStat', stat: 'force', amount: 5 },
} as const;
const focus = {
  when: 'used',
  duration: { unit: 'turns', amount: 1 },
  primitive: { type: 'modifyStat', stat: 'will', amount: 2 },
} as const;
const potion = {
  sourceId: 'potion-1',
  sourceName: 'Зелье напора',
  quantity: 1,
  charges: 2,
  components: [boost],
};
const combat = { id: 'battle', round: 1, turn: 1, turnsPerRound: 2 };

describe('Применение расходника', () => {
  it('планирует расход одного заряда и сохраняет независимый снимок эффекта', () => {
    const input = structuredClone(potion);
    const plan = planConsumption(input, { worldTime: 100 });
    assert(plan.ok);
    expect(input).toEqual(potion);
    expect(plan.charges).toEqual({ before: 2, after: 1 });
    assert(plan.effect);
    expect(plan.effect).toEqual({
      sourceId: 'potion-1',
      sourceName: 'Зелье напора',
      components: [
        {
          primitive: boost.primitive,
          expiry: { unit: 'seconds', start: 100, end: 700 },
        },
      ],
    });
    expect(plan.effect.components[0].primitive).not.toBe(input.components[0].primitive);
  });

  it('берёт остаток из стопки только при отсутствии счётчика зарядов', () => {
    const plan = planConsumption({ ...potion, charges: undefined, quantity: 3 }, { worldTime: 0 });
    assert(plan.ok);
    expect(plan.charges).toEqual({ before: 3, after: 2 });
  });

  it.each([
    { quantity: 0 },
    { charges: 0 },
    { charges: -1 },
    { charges: Number.NaN },
  ])('запрещает расход при %o', (change) => {
    expect(planConsumption({ ...potion, ...change }, { worldTime: 0 })).toEqual({
      ok: false,
      reason: 'depleted',
    });
  });

  it.each([
    { components: [] },
    { components: [boost, { ...boost, duration: { unit: 'seconds', amount: 0 } }] },
    { components: [boost, { when: 'passive', primitive: boost.primitive }] },
  ])('отклоняет весь набор при некорректном составе $components', ({ components }) => {
    expect(planConsumption({ ...potion, components }, { worldTime: 0 })).toEqual({
      ok: false,
      reason: 'invalid-components',
    });
  });

  it('не списывает заряд и не применяет часть эффектов, если для одного из них нужен бой', () => {
    expect(planConsumption({ ...potion, components: [boost, focus] }, { worldTime: 100 })).toEqual({
      ok: false,
      reason: 'combat-required',
    });
  });

  it('за один заряд применяет оба эффекта, каждый истекает в свой момент', () => {
    const plan = planConsumption(
      { ...potion, components: [boost, focus] },
      { worldTime: 100, combat },
    );
    assert(plan.ok);
    expect(plan.charges.after).toBe(1);
    const { effect } = plan;
    assert(effect);
    const active = (worldTime: number, position: typeof combat) => {
      return resolveTimedItemEffects([effect], { worldTime, combat: () => position }).map((c) =>
        'amount' in c ? [c.stat, c.amount] : c,
      );
    };
    const next = { ...combat, round: 2, turn: 0 };
    expect(active(100, combat)).toEqual([
      ['force', 5],
      ['will', 2],
    ]);
    expect(active(699, next)).toEqual([['force', 5]]);
    expect(active(700, next)).toEqual([]);
  });
});

describe('Время действия компонентов', () => {
  it('запоминает стартовый ход, даже если вызывающий код меняет текущую позицию на месте', () => {
    const position = { ...combat };
    const plan = planActivation(
      { sourceId: 'ability', sourceName: 'Фокус', components: [focus] },
      { worldTime: 100, combat: position },
    );
    assert(plan.ok);
    assert(plan.effect);
    expect(plan.charges).toBeNull();
    Object.assign(position, { round: 2, turn: 0 });
    expect(
      resolveTimedItemEffects([plan.effect], { worldTime: 100, combat: () => position }),
    ).toEqual([]);
  });

  it('после завершения боя сохраняет бонус в секундах и снимает бонус в ходах', () => {
    const plan = planConsumption(
      { ...potion, components: [boost, focus] },
      { worldTime: 100, combat },
    );
    assert(plan.ok);
    assert(plan.effect);
    const active = resolveTimedItemEffects([plan.effect], {
      worldTime: 110,
      combat: () => undefined,
    });
    expect(active).toEqual([
      {
        source: 'temporary',
        sourceName: potion.sourceName,
        sourceId: potion.sourceId,
        stat: 'force',
        amount: 5,
      },
    ]);
  });
});

it('планирует мгновенный эффект без снимка и таймера', () => {
  const components = [{ when: 'used', primitive: { type: 'heal', amount: 5 } }];
  expect(planConsumption({ ...potion, components }, { worldTime: 0 })).toEqual({
    ok: true,
    effect: null,
    healing: 5,
    charges: { before: 2, after: 1 },
  });
});

it('выбирает сильнейшие бонус и штраф по отдельности, включая повторы внутри предмета', () => {
  const components = [5, -3, 10, -4, 10].map((amount) => ({
    ...boost,
    primitive: { ...boost.primitive, amount },
  }));
  const plan = planConsumption({ ...potion, components }, { worldTime: 100 });
  assert(plan.ok && plan.effect);
  const contributions = resolveTimedItemEffects([plan.effect], {
    worldTime: 100,
    combat: () => undefined,
  });
  expect(contributions.map((c) => 'amount' in c && c.amount)).toEqual([10, -4]);
});
