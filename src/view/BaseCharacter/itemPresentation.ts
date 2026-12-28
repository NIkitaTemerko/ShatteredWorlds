import { getItemAction } from '../../documents/Actor/timedItemEffects';
import type {
  AttributeValueSources,
  StatSourceValues,
} from '../../documents/Actor/types/ShwActorSystem';
import type { ShwItem } from '../../documents/Item/ShwItem';
import { localize, t } from '../../shared/i18n';
import { STAT_NAME_KEYS } from '../../shared/model/constants/characterDefaults';
import { getItemEffects, type ItemEffect } from '../../shared/model/itemComponents/components';

function signed(amount: number) {
  return amount > 0 ? `+${amount}` : String(amount);
}

function condition(component: ItemEffect) {
  if (component.when !== 'used') return t(`itemEffects.${component.when}`);
  const { unit, amount } = component.duration;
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
  return localize('itemEffects.used', { duration });
}

interface ItemPresentation {
  effects: { label: string; value: string; condition: string }[];
  action?: { label: string; charges?: number; blocked?: string };
}

export function describeItem(item: ShwItem): ItemPresentation {
  const result: ItemPresentation = {
    effects: getItemEffects(item).map((effect) => ({
      label: t(STAT_NAME_KEYS[effect.stat]),
      value: signed(effect.amount),
      condition: condition(effect),
    })),
  };
  const action = getItemAction(item);
  if (action) {
    const { kind, plan } = action;
    result.action = { label: t(`itemEffects.${kind}`) };
    if (!plan.ok) result.action.blocked = t(`itemEffects.${plan.reason}`);
    else if (plan.charges) result.action.charges = plan.charges.before;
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
