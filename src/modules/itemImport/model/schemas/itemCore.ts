import { z } from 'zod';
import { AbilitySystemSchema } from './ability';
import { ConsumableSystemSchema } from './consumable';
import { EquipmentSystemSchema } from './equipment';
import { ResourceSystemSchema } from './resource';
import { SpellSystemSchema } from './spell';

export const itemIdentity = {
  baseId: z.string().min(1, 'baseId обязателен'),
  name: z.string().min(1, 'name обязателен'),
};

export function createItemCoreSchemas(foundryIcons: Set<string>) {
  const foundryIcon = z.string().refine((p) => foundryIcons.has(p), {
    message: 'Иконка не найдена в встроенном наборе Foundry',
  });

  const item = z.object({
    ...itemIdentity,
    img: foundryIcon.optional(),
    effects: z.array(z.unknown()).optional(),
    flags: z.record(z.string(), z.unknown()).optional(),
    pendingLinks: z.unknown().optional(),
  });

  const ConsumableItemSchema = item.extend({
    type: z.literal('consumable'),
    system: ConsumableSystemSchema,
  });
  const AbilityItemSchema = item.extend({
    type: z.literal('ability'),
    system: AbilitySystemSchema,
  });
  const SpellItemSchema = item.extend({
    type: z.literal('spell'),
    system: SpellSystemSchema,
  });
  const EquipmentItemSchema = item.extend({
    type: z.literal('equipment'),
    system: EquipmentSystemSchema,
  });
  const ResourceItemSchema = item.extend({
    type: z.literal('resource'),
    system: ResourceSystemSchema,
  });

  const ItemCoreSchema = z.discriminatedUnion('type', [
    ConsumableItemSchema,
    AbilityItemSchema,
    SpellItemSchema,
    EquipmentItemSchema,
    ResourceItemSchema,
  ]);

  const ItemCoresArraySchema = z.array(ItemCoreSchema);

  return {
    ItemCoreSchema,
    ItemCoresArraySchema,
    ConsumableItemSchema,
    AbilityItemSchema,
    SpellItemSchema,
    EquipmentItemSchema,
    ResourceItemSchema,
  };
}

export type ValidatedItemCore = z.infer<ReturnType<typeof createItemCoreSchemas>['ItemCoreSchema']>;
