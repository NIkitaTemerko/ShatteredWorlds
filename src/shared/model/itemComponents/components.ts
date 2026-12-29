import { z } from 'zod';
import { STAT_KEYS } from '../constants/actorKeys';
import type { RollModeEffect, StatContribution, StatEffect } from './definePrimitive';
import { instantPrimitiveSchema, modifierPrimitiveSchema, resolvePrimitive } from './registry';

export const durationSchema = z.union([
  z.strictObject({ unit: z.literal('manual') }),
  z.strictObject({
    unit: z.enum(['seconds', 'turns']),
    amount: z.int().positive(),
  }),
]);

export const equippedComponentSchema = z.strictObject({
  when: z.literal('equipped'),
  primitive: modifierPrimitiveSchema,
});
export const passiveComponentSchema = z.strictObject({
  when: z.literal('passive'),
  primitive: modifierPrimitiveSchema,
});
const timedComponentSchema = z.strictObject({
  when: z.literal('used'),
  primitive: modifierPrimitiveSchema,
  duration: durationSchema,
});

export const usedComponentSchema = z.union([
  timedComponentSchema,
  z.strictObject({ when: z.literal('used'), primitive: instantPrimitiveSchema }),
]);

export const usedComponentsSchema = z.array(usedComponentSchema).min(1);

export const itemComponentsSchema = z
  .array(z.union([equippedComponentSchema, passiveComponentSchema, usedComponentSchema]))
  .min(1);

export type ItemComponent = z.output<typeof itemComponentsSchema>[number];
export type TimedItemComponent = z.output<typeof timedComponentSchema>;

interface ItemSource {
  sourceId: string;
  sourceName: string;
  source: 'equipment' | 'abilities' | 'temporary';
}

export type ItemComponentContribution = ItemSource & StatContribution;
export type RollModeContribution = ItemSource & RollModeEffect;
export type ItemContribution = ItemComponentContribution | RollModeContribution;

// Expand only for calculation. The item and its saved snapshot keep a single component.
export function expandStatEffect({ stat, amount, field }: StatEffect): StatContribution[] {
  const targets = stat === 'all' ? STAT_KEYS : [stat];
  return targets.map((key) => (field ? { stat: key, amount, field } : { stat: key, amount }));
}

interface ComponentItem {
  type: string;
  system: { category?: string; consumableType?: string; components?: unknown };
}

// The existing item formats decide which interaction exposes a component.
export function getItemBehavior({ type, system }: ComponentItem) {
  if (system.components === undefined) return;
  if (type === 'equipment') return 'equipped';
  if (type === 'ability' && system.category === 'passive') return 'passive';
  if (type === 'ability' && system.category === 'active') return 'activate';
  if (type === 'consumable' && system.consumableType === 'potion') return 'consume';
}

export type ItemEffect =
  | ((StatEffect | RollModeEffect) &
      ({ when: 'equipped' | 'passive' } | Pick<TimedItemComponent, 'when' | 'duration'>))
  | { when: 'used'; heal: number };

export function getItemEffects(item: ComponentItem): ItemEffect[] {
  const behavior = getItemBehavior(item);
  if (!behavior) return [];
  const when = behavior === 'consume' || behavior === 'activate' ? 'used' : behavior;
  const result = itemComponentsSchema.safeParse(item.system.components);
  if (!result.success || result.data.some((component) => component.when !== when)) return [];

  return result.data.map((component): ItemEffect => {
    const effect = resolvePrimitive(component.primitive);
    if ('heal' in effect) return { when: 'used', ...effect };
    if (component.when !== 'used') return { when: component.when, ...effect };
    if (!('duration' in component)) throw new Error('Missing duration for modifier');
    return { when: 'used', duration: component.duration, ...effect };
  });
}
