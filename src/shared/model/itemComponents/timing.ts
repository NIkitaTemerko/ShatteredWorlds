import { z } from 'zod';
import { expandStatEffect, type ItemContribution, type TimedItemComponent } from './components';
import type { RollModeEffect, StatContribution } from './definePrimitive';
import { modifierPrimitiveSchema, resolvePrimitive } from './registry';

const combatPositionSchema = z.strictObject({
  id: z.string().min(1),
  round: z.int().nonnegative(),
  turn: z.int().nonnegative(),
  turnsPerRound: z.int().positive(),
});

const expirySchema = z.discriminatedUnion('unit', [
  z.strictObject({ unit: z.literal('manual') }),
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
    .array(z.strictObject({ primitive: modifierPrimitiveSchema, expiry: expirySchema }))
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
  components: readonly TimedItemComponent[],
  worldTime: number,
  combat?: CombatPosition,
): TimedItemEffect | undefined {
  if (!components.length) return;
  const timedComponents: TimedItemEffect['components'] = [];
  for (const { primitive, duration } of components) {
    if (duration.unit === 'manual') {
      timedComponents.push({ primitive, expiry: { unit: 'manual' } });
    } else if (duration.unit === 'seconds') {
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

export function remainingDuration(expiry: z.output<typeof expirySchema>, clock: EffectClock) {
  if (expiry.unit === 'manual') return expiry;
  if (expiry.unit === 'seconds') {
    if (clock.worldTime < expiry.start || clock.worldTime >= expiry.end) return;
    return { unit: expiry.unit, amount: Math.ceil(expiry.end - clock.worldTime) };
  }
  const { start, amount } = expiry;
  const current = clock.combat(start.id);
  if (!current) return;
  const elapsed = (current.round - start.round) * start.turnsPerRound + current.turn - start.turn;
  if (elapsed >= 0 && elapsed < amount) return { unit: expiry.unit, amount: amount - elapsed };
}

type ActiveModifier = (StatContribution | RollModeEffect) & {
  duration: TimedItemComponent['duration'];
  suppressed: boolean;
};

export function activeItemEffects(effects: readonly TimedItemEffect[], clock: EffectClock) {
  // Only mark the derived rows. Each stored component keeps its own expiry.
  const strongest = new Map<string, { amount: number; suppressed: boolean }>();
  return effects.flatMap(({ sourceId, sourceName, components }) => {
    const active = components.flatMap<ActiveModifier>(({ primitive, expiry }) => {
      const duration = remainingDuration(expiry, clock);
      if (!duration) return [];
      const result = resolvePrimitive(primitive);
      if ('heal' in result) return [];
      // A mode may apply to several rolls. Resolve opposing modes per roll, after expiry.
      if ('mode' in result) return [{ ...result, duration, suppressed: false }];

      // An all-stat check can lose to a stronger check on only one attribute.
      return expandStatEffect(result).map((target) => {
        const key = `${primitive.type}:${target.stat}:${Math.sign(target.amount)}`;
        const entry = { ...target, duration, suppressed: false };
        const best = strongest.get(key);
        if (best && Math.abs(best.amount) >= Math.abs(entry.amount)) {
          entry.suppressed = true;
        } else {
          if (best) best.suppressed = true;
          strongest.set(key, entry);
        }
        return entry;
      });
    });
    return active.length ? [{ sourceId, sourceName, active }] : [];
  });
}

export function resolveTimedItemEffects(
  effects: readonly TimedItemEffect[],
  clock: EffectClock,
): ItemContribution[] {
  return activeItemEffects(effects, clock).flatMap(({ sourceId, sourceName, active }) =>
    active
      .filter((entry) => !entry.suppressed)
      .map(({ duration, suppressed, ...bonus }) => ({
        ...bonus,
        sourceId,
        sourceName,
        source: 'temporary' as const,
      })),
  );
}
