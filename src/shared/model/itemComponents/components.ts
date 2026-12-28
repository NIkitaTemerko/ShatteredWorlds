import { z } from 'zod';
import type { StatContribution } from './definePrimitive';
import { primitiveConfigSchema, resolvePrimitive } from './registry';

export const durationSchema = z.strictObject({
  unit: z.enum(['seconds', 'turns']),
  amount: z.int().positive(),
});

export const equippedComponentSchema = z.strictObject({
  when: z.literal('equipped'),
  primitive: primitiveConfigSchema,
});
export const passiveComponentSchema = z.strictObject({
  when: z.literal('passive'),
  primitive: primitiveConfigSchema,
});
export const usedComponentSchema = z.strictObject({
  when: z.literal('used'),
  primitive: primitiveConfigSchema,
  duration: durationSchema,
});

export const usedComponentsSchema = z.array(usedComponentSchema).min(1);

export const itemComponentsSchema = z
  .array(
    z.discriminatedUnion('when', [
      equippedComponentSchema,
      passiveComponentSchema,
      usedComponentSchema,
    ]),
  )
  .min(1);

export type ItemComponent = z.output<typeof itemComponentsSchema>[number];
export type UsedItemComponent = Extract<ItemComponent, { when: 'used' }>;

export interface ItemComponentContribution extends StatContribution {
  sourceId: string;
  sourceName: string;
  source: 'equipment' | 'abilities' | 'temporary';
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

export type ItemEffect = StatContribution &
  ({ when: 'equipped' | 'passive' } | Pick<UsedItemComponent, 'when' | 'duration'>);

export function getItemEffects(item: ComponentItem): ItemEffect[] {
  const behavior = getItemBehavior(item);
  if (!behavior) return [];
  const when = behavior === 'consume' || behavior === 'activate' ? 'used' : behavior;
  const result = itemComponentsSchema.safeParse(item.system.components);
  if (!result.success || result.data.some((component) => component.when !== when)) return [];

  return result.data.map(({ primitive, ...trigger }) => ({
    ...trigger,
    ...resolvePrimitive(primitive),
  }));
}
