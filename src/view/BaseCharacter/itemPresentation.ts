import { getItemAction } from '../../documents/Actor/timedItemEffects';
import type {
  AttributeKey,
  AttributeValueSources,
  StatSourceValues,
} from '../../documents/Actor/types/ShwActorSystem';
import type { ShwItem } from '../../documents/Item/ShwItem';
import { localize, t } from '../../shared/i18n';
import { STAT_NAME_KEYS } from '../../shared/model/constants/characterDefaults';
import {
  getItemEffects,
  type TimedItemComponent,
} from '../../shared/model/itemComponents/components';
import type { RollModeEffect } from '../../shared/model/itemComponents/definePrimitive';

function signed(amount: number) {
  return amount > 0 ? `+${amount}` : String(amount);
}

export function describeRollMode({ target, stat, mode }: RollModeEffect) {
  const targetLabel = t(target === 'check' ? 'itemEffects.checkTarget' : 'itemEffects.saveTarget');
  const statLabel = t(stat === 'all' ? 'itemEffects.allAttributes' : STAT_NAME_KEYS[stat]);
  return { label: `${targetLabel} · ${statLabel}`, value: t(`roll.${mode}`) };
}

export function describeEffectLabel(stat: AttributeKey | 'all', field?: 'charBonus' | 'saveBonus') {
  if (stat === 'all') {
    return t(field === 'saveBonus' ? 'itemEffects.allSaves' : 'itemEffects.allChecks');
  }
  const name = t(STAT_NAME_KEYS[stat]);
  if (!field) return name;
  return localize(field === 'saveBonus' ? 'itemEffects.saveLabel' : 'itemEffects.checkLabel', {
    stat: name,
  });
}

export function formatDuration(value: TimedItemComponent['duration']) {
  if (value.unit === 'manual') return t('itemEffects.manual');
  const { unit, amount } = value;
  let duration: string;
  if (unit === 'turns') {
    const locale = typeof game !== 'undefined' ? game.i18n?.lang : undefined;
    const form = new Intl.PluralRules(locale ?? 'ru').select(amount);
    const key = form === 'one' || form === 'few' ? form : 'other';
    duration = localize(`itemEffects.turns.${key}`, { count: String(amount) });
  } else if (amount % 60 === 0) {
    duration = localize('itemEffects.minutes', { count: String(amount / 60) });
  } else {
    duration = localize('itemEffects.seconds', { count: String(amount) });
  }
  return duration;
}

export function formatRemainingDuration(value: TimedItemComponent['duration']) {
  if (value.unit !== 'seconds') return formatDuration(value);
  const minutes = Math.floor(value.amount / 60);
  const seconds = value.amount % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

interface ItemPresentation {
  effects: { label: string; value: string; condition: string }[];
  action?: { label: string; charges?: number; blocked?: string };
}

export function describeEffects(item: ShwItem) {
  return getItemEffects(item).map((effect) => {
    if ('heal' in effect)
      return {
        label: t('newUi.heal'),
        value: `${signed(effect.heal)} ${t('newUi.hp')}`,
        condition: t('itemUi.instant'),
      };
    const description =
      'mode' in effect
        ? describeRollMode(effect)
        : { label: describeEffectLabel(effect.stat, effect.field), value: signed(effect.amount) };
    return {
      ...description,
      condition:
        effect.when === 'used'
          ? localize('itemEffects.used', { duration: formatDuration(effect.duration) })
          : t(`itemEffects.${effect.when}`),
    };
  });
}

export function describeItem(item: ShwItem): ItemPresentation {
  const result: ItemPresentation = { effects: describeEffects(item) };
  const action = getItemAction(item);
  if (action) {
    const { kind, plan } = action;
    result.action = { label: t(`itemEffects.${kind}`) };
    if (!plan.ok) result.action.blocked = t(`itemEffects.${plan.reason}`);
    if ('charges' in plan && plan.charges) result.action.charges = plan.charges.before;
  }
  return result;
}

export function describeStatSources(
  sources: Partial<StatSourceValues & AttributeValueSources>,
  includeItemSources = true,
) {
  const { components = [], ...values } = sources;
  return Object.entries(values).flatMap(([key, value]) => {
    if (typeof value !== 'number') return [];
    if (!includeItemSources && ['equipment', 'abilities', 'temporary'].includes(key)) return [];
    const details = components
      .filter(({ source }) => source === key)
      .map(({ sourceName, amount }) => ({ label: sourceName, value: signed(amount) }));
    return [{ key, value, details }];
  });
}
