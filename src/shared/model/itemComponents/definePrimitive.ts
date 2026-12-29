import type { z } from 'zod';
import type { AttributeKey } from '../../../documents/Actor/types/ShwActorSystem';

// biome-ignore lint/suspicious/noEmptyInterface: Primitive modules extend this map.
export interface RollModeConfigs {}

// biome-ignore lint/suspicious/noEmptyInterface: Primitive modules extend this map.
export interface PrimitiveConfigs {}
// biome-ignore lint/suspicious/noEmptyInterface: Instant actions never enter stored effect snapshots.
export interface InstantPrimitiveConfigs {}

interface ConfigByKind {
  rollMode: RollModeConfigs[keyof RollModeConfigs];
  stat: PrimitiveConfigs[keyof PrimitiveConfigs];
  instant: InstantPrimitiveConfigs[keyof InstantPrimitiveConfigs];
}

export type RollModeEffect = Omit<ConfigByKind['rollMode'], 'type'>;

export interface StatContribution {
  stat: AttributeKey;
  amount: number;
  /** The original modifyStat result targets the attribute itself. */
  field?: 'charBonus' | 'saveBonus';
}

export type StatEffect =
  | StatContribution
  | { stat: 'all'; amount: number; field: 'charBonus' | 'saveBonus' };

interface ResultByKind {
  rollMode: RollModeEffect;
  stat: StatEffect;
  instant: { heal: number };
}

type Kind = keyof ConfigByKind;
export type PrimitiveConfig = ConfigByKind[Kind];

interface Definition<K extends Kind> {
  kind: K;
  type: ConfigByKind[K]['type'];
  schema: z.ZodType<ConfigByKind[K]>;
  resolve(config: PrimitiveConfig): ResultByKind[K];
}

export type PrimitiveDefinition = { [K in Kind]: Definition<K> }[Kind];

export function definePrimitive<
  K extends Kind,
  Type extends ConfigByKind[K]['type'],
  Schema extends z.ZodType<ConfigByKind[K] & { type: Type }>,
>(
  kind: K,
  type: Type,
  schema: Schema,
  resolve: (config: z.output<Schema>) => ResultByKind[K],
): Definition<K> {
  return { kind, type, schema, resolve: (config) => resolve(schema.parse(config)) };
}
