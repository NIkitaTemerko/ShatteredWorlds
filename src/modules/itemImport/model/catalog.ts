import { z } from 'zod';
import type { I18nKey } from '../../../shared/i18n';
import { ActiveAbilitySystemSchema, PassiveAbilitySystemSchema } from './schemas/ability';
import {
  BombSystemSchema,
  FoodSystemSchema,
  PoisonSystemSchema,
  PotionSystemSchema,
  ScrollSystemSchema,
} from './schemas/consumable';
import { EquipmentSystemSchema } from './schemas/equipment';
import { itemIdentity } from './schemas/itemCore';
import { ResourceSystemSchema } from './schemas/resource';
import { SpellSystemSchema } from './schemas/spell';
import type { ItemCore, ShwItemType } from './types';

export interface ItemTemplate {
  id: string;
  label: I18nKey;
  example: ItemCore;
  schema: z.ZodType;
  hint?: string;
}

// A template narrows the authoring schema only. Imported arrays still use the full item schemas.
function template<S extends z.ZodType<unknown, Record<string, unknown>>>(
  type: ShwItemType,
  id: string,
  label: I18nKey,
  schema: S,
  slug: string,
  name: string,
  system: z.input<NoInfer<S>>,
  hint?: string,
): ItemTemplate {
  const item = z.strictObject({ ...itemIdentity, type: z.literal(type), system: schema });
  return {
    id,
    label,
    hint,
    schema: z.array(item).min(1),
    example: { baseId: `${type}-${id}-${slug}`, type, name, system },
  };
}

const rollHint =
  'Для самой характеристики используй modifyStat, для проверки — modifyCheck, для спасброска — modifySave. Для двух последних amount — целое со знаком, stat — одна характеристика или all для всех пяти. Для преимущества или помехи используй modifyRollMode: target = check или save, stat = характеристика или all, mode = advantage или disadvantage. Поле amount не нужно. Условные эффекты опиши словами, если они зависят от ситуации.';
const onUse = `${rollHint} Лечение мгновенное, без duration. Для временного изменения характеристики или броска задай duration. Если срок не указан, используй {"unit":"manual"}. Длительность в ходах работает только в бою.`;
const bonus = <T extends 'passive' | 'equipped'>(when: T) => ({
  when,
  primitive: { type: 'modifyStat' as const, stat: 'fortune' as const, amount: 2 },
});

// New potions use components. The import validator also accepts legacy effects.
const potion = z
  .object({
    ...PotionSystemSchema.shape,
    components: PotionSystemSchema.shape.components.unwrap(),
  })
  .omit({ effects: true, quantity: true, name: true })
  .strict();

const consumables = [
  template(
    'consumable',
    'potion',
    'inventory.consumableTypes.potion',
    potion,
    'healing',
    'Зелье лечения',
    {
      consumableType: 'potion',
      description:
        'На дне склянки переливается красная смола. Один глоток затягивает раны и восстанавливает 7 ОЗ.',
      components: [{ when: 'used', primitive: { type: 'heal', amount: 7 } }],
    },
    onUse,
  ),
  template(
    'consumable',
    'bomb',
    'inventory.consumableTypes.bomb',
    BombSystemSchema.omit({ quantity: true, name: true }).strict(),
    'fire',
    'Огненная бомба',
    {
      consumableType: 'bomb',
      description:
        'В глиняной сфере запечатан алхимический огонь. При ударе она разлетается дождём искр.',
      damage: { amount: 12, type: 'elemental' },
      radius: 3,
      save: { type: 'finesse', dc: 14 },
    },
  ),
  template(
    'consumable',
    'scroll',
    'inventory.consumableTypes.scroll',
    ScrollSystemSchema.omit({ quantity: true, name: true }).strict(),
    'spark',
    'Свиток искры',
    {
      consumableType: 'scroll',
      description:
        'По краю пергамента тлеют руны. Последнее слово высвобождает искру и сжигает свиток.',
      spell: { name: 'Искра', level: 1, school: 'elemental' },
      requirements: { ability: 'will', dc: 12 },
    },
  ),
  template(
    'consumable',
    'food',
    'inventory.consumableTypes.food',
    FoodSystemSchema.omit({ quantity: true, name: true }).strict(),
    'bread',
    'Походный хлеб',
    {
      consumableType: 'food',
      description: 'Плотную лепёшку пекут на горячих камнях. Даже через неделю она пахнет тмином.',
      nutrition: { value: 4, duration: 8 },
    },
  ),
  template(
    'consumable',
    'poison',
    'inventory.consumableTypes.poison',
    PoisonSystemSchema.omit({ quantity: true, name: true }).strict(),
    'thorn',
    'Шиповник ночи',
    {
      consumableType: 'poison',
      description:
        'Тёмный сок колючего кустарника густеет на клинке. Попав в рану, он вызывает жгучую боль.',
      damage: { initial: '1d4', recurring: '1d4', duration: 3 },
      save: { type: 'force', dc: 14 },
      application: 'injury',
    },
  ),
];

// Only self-targeted components can be activated. Other abilities retain the existing effect format.
const active = ActiveAbilitySystemSchema.omit({ name: true }).strict();
const activeTemplate = z.union([
  active.omit({ effects: true }).extend({
    components: active.shape.components.unwrap(),
    range: z.strictObject({ kind: z.literal('self') }),
    targeting: z.strictObject({ targetType: z.literal('self') }),
  }),
  active.omit({ components: true }),
]);

const abilities = [
  template(
    'ability',
    'active',
    'ability.category.active',
    activeTemplate,
    'resolve',
    'Прилив решимости',
    {
      category: 'active',
      activeKind: 'support',
      range: { kind: 'self' },
      targeting: { targetType: 'self' },
      description:
        'Боец вспоминает данное товарищам обещание. До снятия эффекта его Воля возрастает на 2.',
      components: [
        {
          when: 'used',
          primitive: { type: 'modifyStat', stat: 'will', amount: 2 },
          duration: { unit: 'manual' },
        },
      ],
    },
    'Для components обязательны range.kind и targeting.targetType со значением self. Не дублируй их в effects. ' +
      onUse,
  ),
  template(
    'ability',
    'passive',
    'ability.category.passive',
    PassiveAbilitySystemSchema.omit({ name: true }).strict(),
    'luck',
    'Чутьё на удачу',
    {
      category: 'passive',
      passiveKind: 'stat-bonus',
      description: 'Ты замечаешь благоприятные знаки даже в мелочах. Фортуна увеличивается на 2.',
      components: [bonus('passive')],
    },
    `${rollHint} Для постоянной прибавки используй components с when = passive. Не дублируй бонус в statBonuses.`,
  ),
];

type Slot = z.infer<typeof EquipmentSystemSchema.shape.slot>;
const equipmentNames: Record<Slot, string> = {
  head: 'Шлем',
  cloak: 'Плащ',
  amulet: 'Амулет',
  hands: 'Перчатки',
  body: 'Кольчуга',
  belt: 'Пояс',
  'one-hand': 'Кинжал',
  'two-hand': 'Двуручный меч',
  boots: 'Сапоги',
  ring: 'Кольцо',
};
const equipment = EquipmentSystemSchema.shape.slot.options.map((slot) => {
  const key = slot === 'one-hand' ? 'oneHand' : slot === 'two-hand' ? 'twoHand' : slot;
  return template(
    'equipment',
    slot,
    `equipment.slot.${key}`,
    EquipmentSystemSchema.omit({ name: true, equipped: true })
      .extend({ slot: z.literal(slot) })
      .strict(),
    'luck',
    `${equipmentNames[slot]} удачи`,
    {
      slot,
      description:
        'На металле выгравирован знак семи дорог. Пока предмет надет, Фортуна владельца увеличивается на 2.',
      components: [bonus('equipped')],
    },
    `${rollHint} Для прибавки при экипировке используй components с when = equipped. Не дублируй бонус в statBonuses.`,
  );
});

type School = z.infer<typeof SpellSystemSchema.shape.category>;
const spellNames: Record<School, string> = {
  code: 'Разрыв кода',
  elemental: 'Огненная искра',
  dark: 'Стрела тени',
  holy: 'Луч рассвета',
  arcane: 'Импульс маны',
};
const spells = SpellSystemSchema.shape.category.options.map((category) =>
  template(
    'spell',
    category,
    `spell.category.${category}`,
    SpellSystemSchema.omit({ name: true })
      .extend({ category: z.literal(category) })
      .strict(),
    'bolt',
    spellNames[category],
    {
      category,
      spellKind: 'attack',
      range: { kind: 'ranged', distance: 30 },
      targeting: { targetType: 'enemy', maxTargets: 1 },
      description: 'С ладони срывается сгусток энергии. Он поражает одного противника.',
      effects: [
        {
          type: 'damage',
          damage: {
            formula: '1d6',
            damageType: category === 'elemental' ? 'elemental' : 'magical',
          },
        },
      ],
    },
  ),
);

type ResourceCategory = z.infer<typeof ResourceSystemSchema.shape.category>;
const materials: Record<ResourceCategory, [string, string, string]> = {
  raw: [
    'ore',
    'Железная руда',
    'В сером камне блестят прожилки железа. Из него выплавляют металл.',
  ],
  refined: [
    'ingot',
    'Слиток стали',
    'На грани слитка стоит клеймо кузницы. Такую сталь ценят оружейники.',
  ],
  magical: [
    'essence',
    'Эссенция грозы',
    'Внутри колбы вспыхивают молнии. Эссенцией заряжают амулеты.',
  ],
  organic: [
    'scale',
    'Чешуя виверны',
    'Пластина переливается на свету. Ею укрепляют кожаную броню.',
  ],
  special: ['resin', 'Янтарная смола', 'Густая смола пахнет хвоей. Ею запечатывают сосуды.'],
};
const resources = ResourceSystemSchema.shape.category.options.map((category) => {
  const [resourceType, name, description] = materials[category];
  return template(
    'resource',
    category,
    `resource.category.${category}`,
    ResourceSystemSchema.omit({ name: true, quantity: true })
      .extend({ category: z.literal(category) })
      .strict(),
    resourceType,
    name,
    { category, resourceType, description },
  );
});

export const itemCatalog: Record<ShwItemType, ItemTemplate[]> = {
  consumable: consumables,
  equipment,
  ability: abilities,
  spell: spells,
  resource: resources,
};
