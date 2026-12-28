import { z } from 'zod';
import type { ItemComponentContribution, UsedItemComponent } from './components';
import { primitiveConfigSchema, resolvePrimitive } from './registry';

const combatPositionSchema = z.strictObject({
  id: z.string().min(1),
  round: z.int().nonnegative(),
  turn: z.int().nonnegative(),
  turnsPerRound: z.int().positive(),
});

const expirySchema = z.discriminatedUnion('unit', [
  z.strictObject({ unit: z.literal('seconds'), start: z.number(), end: z.number() }),
  z.strictObject({
    unit: z.literal('turns'),
    start: combatPositionSchema,
    amount: z.int().positive(),
  }),
]);

export const timedItemEffectSchema = z.strictObject({
  sourceId: z.string().min(1),
  sourceName: z.string(),
  components: z
    .array(z.strictObject({ primitive: primitiveConfigSchema, expiry: expirySchema }))
    .min(1),
});

export type CombatPosition = z.output<typeof combatPositionSchema>;
export type TimedItemEffect = z.output<typeof timedItemEffectSchema>;

export interface EffectClock {
  worldTime: number;
  combat: (id: string) => CombatPosition | undefined;
}

export function startTimedItemEffect(
  source: Pick<TimedItemEffect, 'sourceId' | 'sourceName'>,
  components: readonly UsedItemComponent[],
  worldTime: number,
  combat?: CombatPosition,
): TimedItemEffect | undefined {
  if (!components.length) return undefined;

  const timedComponents: TimedItemEffect['components'] = [];
  for (const { primitive, duration } of components) {
    if (duration.unit === 'seconds') {
      timedComponents.push({
        primitive,
        expiry: { unit: 'seconds', start: worldTime, end: worldTime + duration.amount },
      });
    } else {
      if (!combat) return undefined;
      timedComponents.push({
        primitive,
        expiry: { unit: 'turns', start: { ...combat }, amount: duration.amount },
      });
    }
  }

  return { ...source, components: timedComponents };
}

function isActive(expiry: z.output<typeof expirySchema>, clock: EffectClock): boolean {
  if (expiry.unit === 'seconds') {
    return clock.worldTime >= expiry.start && clock.worldTime < expiry.end;
  }

  const { start, amount } = expiry;
  const current = clock.combat(start.id);
  if (!current) return false;

  const elapsed = (current.round - start.round) * start.turnsPerRound + current.turn - start.turn;
  return elapsed >= 0 && elapsed < amount;
}

export function resolveTimedItemEffects(
  effects: readonly TimedItemEffect[],
  clock: EffectClock,
): ItemComponentContribution[] {
  return effects.flatMap(({ sourceId, sourceName, components }) =>
    components
      .filter(({ expiry }) => isActive(expiry, clock))
      .map(({ primitive }) => ({
        ...resolvePrimitive(primitive),
        sourceId,
        sourceName,
        source: 'temporary',
      })),
  );
}
