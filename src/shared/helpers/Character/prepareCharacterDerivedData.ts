import type { ShwActor } from '../../../documents/Actor/ShwActor';
import type {
  AdditionalAttributes,
  HealthStatSources,
  ShwActorSystem,
  StatSourceValues,
} from '../../../documents/Actor/types/ShwActorSystem';
import type { CharacterStatPath } from '../../model/characterStatPaths';
import { STAT_KEYS } from '../../model/constants/actorKeys';
import {
  ADDITIONAL_STAT_BASE,
  type AdditionalStatBaseKey,
  ALL_ADDITIONAL_KEYS,
  HEALTH_BASE,
  SPEED_BASE,
} from '../../model/constants/characterDefaults';
import type { ItemComponentContribution } from '../../model/itemComponents/components';
import {
  type AttributeProgressionBonuses,
  calculateAttributeProgressionBonuses,
} from './attributeProgression';
import {
  applyManualItemBonuses,
  getItemBonus,
  sumItemBonuses,
} from './calculateItemBonuses';
import {
  ATTRIBUTE_COEFFICIENT_MAX,
  attributeCoefficientValue,
  healthCoefficientValue,
} from './coefficients';
import {
  collectStatBonusesBySource,
  mergeSourcedBonuses,
  sumAttributeExtraSources,
  sumAttributeValueSources,
  sumBonusForAdditionalStat,
  sumBonusForAttributeField,
  sumBonusForHealth,
  sumHealthStatSources,
  sumStatSources,
} from './collectStatBonusesBySource';
import { clampMassCategoryTotal, syncBarrierValue } from './syncBarrierValue';

function ensureTotals(
  sys: ShwActorSystem,
): asserts sys is ShwActorSystem & { totals: ShwActorSystem['totals'] } {
  if (!sys.totals) {
    sys.totals = {} as ShwActorSystem['totals'];
  }
}

function ensureAdditionalStatSources(sys: ShwActorSystem): asserts sys is ShwActorSystem & {
  additionalStatSources: ShwActorSystem['additionalStatSources'];
} {
  if (!sys.additionalStatSources) {
    sys.additionalStatSources = {} as ShwActorSystem['additionalStatSources'];
  }
}

function getGrowthBonus(
  key: keyof AdditionalAttributes,
  progression: AttributeProgressionBonuses,
): number {
  switch (key) {
    case 'impulse':
      return progression.impulse;
    case 'reactions':
      return progression.reactions;
    case 'bonusActions':
      return progression.bonusActions;
    case 'initiative':
      return progression.initiative;
    case 'barrier':
      return progression.barrier;
    case 'psiDefense':
      return progression.psiDefense;
    case 'damageReduction':
      return progression.absorption;
    default:
      return 0;
  }
}

function getBaseBonus(key: keyof AdditionalAttributes): number {
  if (key in ADDITIONAL_STAT_BASE) {
    return ADDITIONAL_STAT_BASE[key as AdditionalStatBaseKey];
  }
  return 0;
}

function ensureHealthStatSources(
  sys: ShwActorSystem,
): asserts sys is ShwActorSystem & { healthStatSources: ShwActorSystem['healthStatSources'] } {
  if (!sys.healthStatSources) {
    sys.healthStatSources = {} as ShwActorSystem['healthStatSources'];
  }
}

function syncHealthStatSources(
  sys: ShwActorSystem,
  itemBonuses: ReturnType<typeof collectStatBonusesBySource>,
): void {
  ensureHealthStatSources(sys);

  const sources: HealthStatSources = {
    base: HEALTH_BASE,
    equipment: sumBonusForHealth(itemBonuses.equipment),
    abilities: sumBonusForHealth(itemBonuses.abilities),
    extra: sys.health.extra,
  };

  sys.healthStatSources = sources;
  sys.totals.health = sumHealthStatSources(sources);
}

function syncAdditionalStatSources(
  sys: ShwActorSystem,
  progression: AttributeProgressionBonuses,
  itemBonuses: ReturnType<typeof collectStatBonusesBySource>,
): void {
  ensureAdditionalStatSources(sys);

  for (const key of ALL_ADDITIONAL_KEYS) {
    const sources: StatSourceValues = {
      base: getBaseBonus(key),
      growth: getGrowthBonus(key, progression),
      equipment: sumBonusForAdditionalStat(itemBonuses.equipment, key),
      abilities: sumBonusForAdditionalStat(itemBonuses.abilities, key),
      extra: sys.additionalAttributes[key],
    };

    sys.additionalStatSources[key] = sources;
    sys.totals[key] = sumStatSources(sources);
    if (key === 'massCategory') {
      sys.totals.massCategory = Math.max(1, sys.totals.massCategory);
    }
  }
}

const SPEED_ITEM_PATHS = ['utility.speed', 'totals.speed'] as const;

function ensureSpeedStatSources(
  sys: ShwActorSystem,
): asserts sys is ShwActorSystem & { speedStatSources: ShwActorSystem['speedStatSources'] } {
  if (!sys.speedStatSources) {
    sys.speedStatSources = {} as ShwActorSystem['speedStatSources'];
  }
}

function syncSpeedStatSources(
  sys: ShwActorSystem,
  progression: AttributeProgressionBonuses,
  itemBonuses: ReturnType<typeof collectStatBonusesBySource>,
): void {
  ensureSpeedStatSources(sys);

  const sources: StatSourceValues = {
    base: SPEED_BASE,
    growth: progression.speedBonus,
    equipment: sumItemBonuses(itemBonuses.equipment, SPEED_ITEM_PATHS),
    abilities: sumItemBonuses(itemBonuses.abilities, SPEED_ITEM_PATHS),
    extra: sys.utility.speedExtra,
  };

  sys.speedStatSources = sources;
  sys.utility.speed = sumStatSources(sources);
  sys.totals.speed = sys.utility.speed;
}

function syncResourceTotals(
  sys: ShwActorSystem,
  progression: AttributeProgressionBonuses,
  totalsDirectBonuses: Map<CharacterStatPath, number>,
  itemBonuses: ReturnType<typeof collectStatBonusesBySource>,
): void {
  syncSpeedStatSources(sys, progression, itemBonuses);

  syncAdditionalStatSources(sys, progression, itemBonuses);
  syncHealthStatSources(sys, itemBonuses);

  sys.totals.healthCoefficient =
    healthCoefficientValue(sys.totals.health) +
    getItemBonus(totalsDirectBonuses, 'totals.healthCoefficient');
}

function updateAttributeBonuses(
  totals: ShwActorSystem['totals'],
  attributes: ShwActorSystem['attributes'],
  bonuses: Map<CharacterStatPath, number>,
): void {
  for (const k of STAT_KEYS) {
    const a = attributes[k];
    const fromTotal = Math.floor(totals[k] / 5);
    a.charBonus =
      fromTotal + (a.charBonusBase ?? 0) + getItemBonus(bonuses, `attributes.${k}.charBonus`);
    a.saveBonus =
      fromTotal + (a.saveBonusBase ?? 0) + getItemBonus(bonuses, `attributes.${k}.saveBonus`);
  }
}

function syncAttributeCoefficients(
  sys: ShwActorSystem,
  bonuses: Map<CharacterStatPath, number>,
): void {
  for (const k of STAT_KEYS) {
    const sources = sys.attributeStatSources?.[k];
    const extraTotal = sources ? sumAttributeExtraSources(sources.extra) : sys.attributes[k].extra;
    sys.attributes[k].coefficient = Math.min(
      ATTRIBUTE_COEFFICIENT_MAX,
      attributeCoefficientValue(extraTotal) + getItemBonus(bonuses, `attributes.${k}.coefficient`),
    );
  }
}

function ensureAttributeStatSources(sys: ShwActorSystem): asserts sys is ShwActorSystem & {
  attributeStatSources: ShwActorSystem['attributeStatSources'];
} {
  if (!sys.attributeStatSources) {
    sys.attributeStatSources = {} as ShwActorSystem['attributeStatSources'];
  }
}

function syncAttributeStatSources(
  sys: ShwActorSystem,
  itemBonuses: ReturnType<typeof collectStatBonusesBySource>,
): void {
  ensureAttributeStatSources(sys);

  for (const k of STAT_KEYS) {
    const attr = sys.attributes[k];
    const components = itemBonuses.components.filter(({ stat }) => stat === k);
    const value = {
      base: attr.value,
      equipment: sumBonusForAttributeField(itemBonuses.equipment, k, 'value'),
      abilities: sumBonusForAttributeField(itemBonuses.abilities, k, 'value'),
      ...(components.some(({ source }) => source === 'temporary') && {
        temporary: sumBonusForAttributeField(itemBonuses.temporary, k, 'value'),
      }),
      ...(components.length > 0 && { components }),
    };
    sys.totals[k] = sumAttributeValueSources(value);
    const rollBase = Math.floor(sys.totals[k] / 5);

    sys.attributeStatSources[k] = {
      value,
      extra: {
        equipment: sumBonusForAttributeField(itemBonuses.equipment, k, 'extra'),
        abilities: sumBonusForAttributeField(itemBonuses.abilities, k, 'extra'),
        extra: attr.extra,
      },
      charBonus: {
        base: rollBase,
        equipment: sumBonusForAttributeField(itemBonuses.equipment, k, 'charBonus'),
        abilities: sumBonusForAttributeField(itemBonuses.abilities, k, 'charBonus'),
        extra: attr.charBonusBase ?? 0,
      },
      saveBonus: {
        base: rollBase,
        equipment: sumBonusForAttributeField(itemBonuses.equipment, k, 'saveBonus'),
        abilities: sumBonusForAttributeField(itemBonuses.abilities, k, 'saveBonus'),
        extra: attr.saveBonusBase ?? 0,
      },
    };
  }
}

export function prepareCharacterDerivedData(
  sys: ShwActorSystem,
  actor: ShwActor<'character'>,
  temporary: readonly ItemComponentContribution[] = [],
) {
  ensureTotals(sys);

  const itemBonusesBySource = collectStatBonusesBySource(actor, temporary);
  const bonuses = mergeSourcedBonuses(itemBonusesBySource);
  applyManualItemBonuses(sys, bonuses);

  syncAttributeStatSources(sys, itemBonusesBySource);
  updateAttributeBonuses(sys.totals, sys.attributes, bonuses);
  syncAttributeCoefficients(sys, bonuses);

  const fortuneExtra = sys.attributeStatSources?.fortune
    ? sumAttributeExtraSources(sys.attributeStatSources.fortune.extra)
    : sys.attributes.fortune.extra;

  const progression = calculateAttributeProgressionBonuses(
    sys.attributes,
    sys.totals,
    fortuneExtra,
  );
  syncResourceTotals(sys, progression, bonuses, itemBonusesBySource);
  // The compact resource UI can grant a temporary reserve above the normal barrier.
  syncBarrierValue(sys);
}
