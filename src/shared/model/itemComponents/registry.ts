/// <reference types="vite/client" />
import { z } from 'zod';
import type { PrimitiveConfig, PrimitiveDefinition } from './definePrimitive';

const definitions = Object.values(
  import.meta.glob<PrimitiveDefinition>('./primitives/*.ts', { eager: true, import: 'default' }),
);
const registry = new Map(definitions.map((definition) => [definition.type, definition]));
if (registry.size !== definitions.length) {
  throw new Error('Duplicate item primitive type');
}

export const modifierPrimitiveSchema = z.union(
  definitions.filter((d) => d.kind !== 'instant').map((d) => d.schema),
);
export const instantPrimitiveSchema = z.union(
  definitions.filter((d) => d.kind === 'instant').map((d) => d.schema),
);

export function resolvePrimitive(config: PrimitiveConfig) {
  const definition = registry.get(config.type);
  if (!definition) throw new Error(`Unknown item primitive: ${config.type}`);
  return definition.resolve(config);
}
