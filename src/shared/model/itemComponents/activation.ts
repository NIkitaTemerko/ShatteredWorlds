import { usedComponentsSchema } from './components';
import { type CombatPosition, startTimedItemEffect, type TimedItemEffect } from './timing';

interface ActivationSource {
  sourceId: string;
  sourceName: string;
  components: unknown;
}

interface ActivationTime {
  worldTime: number;
  combat?: CombatPosition;
}

interface Consumable extends ActivationSource {
  quantity: number;
  charges?: number;
}

type ActivationPlan =
  | { ok: true; effect: TimedItemEffect; charges: null }
  | { ok: false; reason: 'invalid-components' | 'combat-required' };

export function planActivation(
  { sourceId, sourceName, components }: ActivationSource,
  { worldTime, combat }: ActivationTime,
): ActivationPlan {
  const parsed = usedComponentsSchema.safeParse(components);
  if (!parsed.success) return { ok: false, reason: 'invalid-components' };

  const effect = startTimedItemEffect({ sourceId, sourceName }, parsed.data, worldTime, combat);
  return effect ? { ok: true, effect, charges: null } : { ok: false, reason: 'combat-required' };
}

export function planConsumption(item: Consumable, time: ActivationTime) {
  const before = item.charges ?? item.quantity;
  if (
    !Number.isSafeInteger(item.quantity) ||
    item.quantity < 1 ||
    !Number.isSafeInteger(before) ||
    before < 1
  ) {
    return { ok: false, reason: 'depleted' } as const;
  }

  const plan = planActivation(item, time);
  if (!plan.ok) return plan;
  return { ...plan, charges: { before, after: before - 1 } };
}
