import type { ShwActor } from '../../../documents/Actor/ShwActor';
import type { AttributeRollSources } from '../../../documents/Actor/types/ShwActorSystem';
import type { ShwItem } from '../../../documents/Item/ShwItem';
import type {
  AbilitySystem,
  StatModifierBlock,
} from '../../../documents/Item/types/AbilityDataTypes';
import type { CharacterStatPath } from '../../model/characterStatPaths';
import {
  expandStatEffect,
  getItemEffects,
  type ItemComponentContribution,
  type ItemContribution,
  type RollModeContribution,
} from '../../model/itemComponents/components';
import type { ModifierMode } from '../../model/types/characterBonuses';
import { migrateLegacyStatPath } from '../migrateLegacyStatKeys';
import { getCharacterAbilityPool } from './getCharacterAbilityPool';
import { getEquippedItems } from './getEquippedItems';

export interface ItemSourcedBonuses {
  equipment: Map<CharacterStatPath, number>;
  abilities: Map<CharacterStatPath, number>;
  temporary: Map<CharacterStatPath, number>;
  components: ItemComponentContribution[];
  rollModes: RollModeContribution[];
}

export function applyModifier(current: number, value: number, mode: ModifierMode): number {
  switch (mode) {
    case 'add':
    case 'mul':
      return current + value;
    case 'override':
      return Math.max(current, value);
  }
}

const hasStatBonuses = (system: unknown): system is { statBonuses: StatModifierBlock } => {
  if (typeof system !== 'object' || system === null) return false;

  const statBonuses = (system as { statBonuses?: StatModifierBlock | null }).statBonuses;
  return (
    statBonuses?.modifiers !== undefined &&
    Array.isArray(statBonuses.modifiers) &&
    statBonuses.modifiers.length > 0
  );
};

function accumulateModifiers(
  target: Map<CharacterStatPath, number>,
  itemSystem: unknown,
  componentPaths: ReadonlySet<CharacterStatPath>,
): void {
  if (!hasStatBonuses(itemSystem)) return;

  for (const modifier of itemSystem.statBonuses.modifiers) {
    const stat = migrateLegacyStatPath(modifier.stat) as CharacterStatPath;
    if (componentPaths.has(stat)) continue;
    const currentBonus = target.get(stat) ?? 0;
    target.set(stat, applyModifier(currentBonus, modifier.value, modifier.mode));
  }
}

function componentPath({
  stat,
  field,
}: Pick<ItemComponentContribution, 'stat' | 'field'>): CharacterStatPath {
  return `attributes.${stat}.${field ?? 'value'}`;
}

function collectItemBonuses(
  items: readonly ShwItem[],
  when: 'equipped' | 'passive',
  source: 'equipment' | 'abilities',
  sourced: ItemSourcedBonuses,
): void {
  for (const item of items) {
    const componentPaths = new Set<CharacterStatPath>();
    for (const effect of getItemEffects(item)) {
      if (effect.when !== when) continue;
      const origin = { source, sourceId: item.uuid, sourceName: item.name };
      if ('mode' in effect) {
        const { stat, target, mode } = effect;
        sourced.rollModes.push({ ...origin, stat, target, mode });
        continue;
      }
      for (const target of expandStatEffect(effect)) {
        sourced.components.push({ ...target, ...origin });
        componentPaths.add(componentPath(target));
        // totals.<stat> is a legacy alias only for the raw attribute.
        if (!target.field) componentPaths.add(`totals.${target.stat}`);
      }
    }

    accumulateModifiers(sourced[source], item.system, componentPaths);
  }
}

export function collectStatBonusesBySource(
  actor: ShwActor<'character'>,
  temporary: readonly ItemContribution[] = [],
): ItemSourcedBonuses {
  const sourced: ItemSourcedBonuses = {
    equipment: new Map(),
    abilities: new Map(),
    temporary: new Map(),
    components: temporary.filter((entry) => 'amount' in entry),
    rollModes: temporary.filter((entry) => 'mode' in entry),
  };
  collectItemBonuses(getEquippedItems(actor), 'equipped', 'equipment', sourced);
  collectItemBonuses(
    getCharacterAbilityPool(actor).filter(
      (item) => (item.system as AbilitySystem).category === 'passive',
    ),
    'passive',
    'abilities',
    sourced,
  );

  // Fold additive components in after the legacy modes so override keeps its old behavior.
  for (const component of sourced.components) {
    const bonuses = sourced[component.source];
    const path = componentPath(component);
    bonuses.set(path, (bonuses.get(path) ?? 0) + component.amount);
  }

  return sourced;
}

export function mergeSourcedBonuses(sourced: ItemSourcedBonuses): Map<CharacterStatPath, number> {
  const merged = new Map<CharacterStatPath, number>();

  for (const map of [sourced.equipment, sourced.abilities, sourced.temporary]) {
    for (const [path, value] of map.entries()) {
      merged.set(path, (merged.get(path) ?? 0) + value);
    }
  }

  return merged;
}

export function sumBonusForAdditionalStat(
  bonuses: Map<CharacterStatPath, number>,
  key: string,
): number {
  return (
    (bonuses.get(`additionalAttributes.${key}` as CharacterStatPath) ?? 0) +
    (bonuses.get(`totals.${key}` as CharacterStatPath) ?? 0)
  );
}

export function sumBonusForHealth(bonuses: Map<CharacterStatPath, number>): number {
  return (
    (bonuses.get('health.max' as CharacterStatPath) ?? 0) +
    (bonuses.get('totals.health' as CharacterStatPath) ?? 0)
  );
}

export function sumHealthStatSources(sources: {
  base: number;
  equipment: number;
  abilities: number;
  extra: number;
}): number {
  return sources.base + sources.equipment + sources.abilities + sources.extra;
}

export function sumStatSources(sources: {
  base: number;
  growth: number;
  equipment: number;
  abilities: number;
  extra: number;
}): number {
  return sources.base + sources.growth + sources.equipment + sources.abilities + sources.extra;
}

export type AttributeBonusField = 'value' | 'extra' | 'charBonus' | 'saveBonus' | 'coefficient';

export function sumBonusForAttributeField(
  bonuses: Map<CharacterStatPath, number>,
  key: string,
  field: AttributeBonusField,
): number {
  let sum = bonuses.get(`attributes.${key}.${field}` as CharacterStatPath) ?? 0;
  if (field === 'value') {
    sum += bonuses.get(`totals.${key}` as CharacterStatPath) ?? 0;
  }
  return sum;
}

export function sumAttributeValueSources(sources: {
  base: number;
  equipment: number;
  abilities: number;
  temporary?: number;
}): number {
  return sources.base + sources.equipment + sources.abilities + (sources.temporary ?? 0);
}

export function sumAttributeExtraSources(sources: {
  equipment: number;
  abilities: number;
  extra: number;
}): number {
  return sources.equipment + sources.abilities + sources.extra;
}

export function sumAttributeRollSources(sources: AttributeRollSources): number {
  return sumAttributeValueSources(sources) + sources.extra;
}
