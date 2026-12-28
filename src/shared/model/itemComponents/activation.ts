import { usedComponentsSchema } from './components';
import { resolvePrimitive } from './registry';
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
  | { ok: true; effect: TimedItemEffect | null; healing: number; charges: null }
  | { ok: false; reason: 'invalid-components' | 'combat-required' };

export function planActivation(
  { sourceId, sourceName, components }: ActivationSource,
  { worldTime, combat }: ActivationTime,
): ActivationPlan {
  const parsed = usedComponentsSchema.safeParse(components);
  if (!parsed.success) return { ok: false, reason: 'invalid-components' };

  const timed = parsed.data.filter((component) => 'duration' in component);
  let healing = 0;
  for (const component of parsed.data) {
    if ('duration' in component) continue;
    const result = resolvePrimitive(component.primitive);
    if ('heal' in result) healing += result.heal;
  }
  if (!timed.length) return { ok: true, healing, effect: null, charges: null };
  const effect = startTimedItemEffect({ sourceId, sourceName }, timed, worldTime, combat);
  return effect
    ? { ok: true, effect, healing, charges: null }
    : { ok: false, reason: 'combat-required' };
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
