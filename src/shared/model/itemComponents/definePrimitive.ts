import type { z } from 'zod';
import type { AttributeKey } from '../../../documents/Actor/types/ShwActorSystem';

// biome-ignore lint/suspicious/noEmptyInterface: Primitive modules add schema outputs through declaration merging.
export interface PrimitiveConfigs {}

export type PrimitiveConfig = PrimitiveConfigs[keyof PrimitiveConfigs];

export interface StatContribution {
  stat: AttributeKey;
  amount: number;
}

export interface PrimitiveDefinition {
  type: PrimitiveConfig['type'];
  schema: z.ZodType<PrimitiveConfig>;
  resolve(config: PrimitiveConfig): StatContribution;
}

export function definePrimitive<
  Type extends PrimitiveConfig['type'],
  Schema extends z.ZodType<Extract<PrimitiveConfig, { type: Type }>>,
>(
  type: Type,
  schema: Schema,
  resolve: (config: z.output<Schema>) => StatContribution,
): PrimitiveDefinition {
  return { type, schema, resolve: (config) => resolve(schema.parse(config)) };
}
