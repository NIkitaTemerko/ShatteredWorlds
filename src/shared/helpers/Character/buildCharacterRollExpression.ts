import type {
  AttributeKey,
  ShwActorSystem,
  ShwNpcSystem,
} from '../../../documents/Actor/types/ShwActorSystem';
import type { RollModeEffect } from '../../model/itemComponents/definePrimitive';

export type RollAttribute = AttributeKey | 'natural';
export type RollMode = 'adv' | 'normal' | 'dis';
export type RollTarget = RollModeEffect['target'];

export function resolveRollMode(
  modes: readonly RollModeEffect[] | undefined,
  key: RollAttribute,
  target: RollTarget,
  manual: RollMode = 'normal',
): RollMode {
  if (key === 'natural') return manual;
  let balance = manual === 'adv' ? 1 : manual === 'dis' ? -1 : 0;
  for (const effect of modes ?? []) {
    if (effect.target !== target || (effect.stat !== 'all' && effect.stat !== key)) continue;
    balance += effect.mode === 'advantage' ? 1 : -1;
  }
  return balance > 0 ? 'adv' : balance < 0 ? 'dis' : 'normal';
}

export function buildCharacterRollExpression(
  attributes: ShwActorSystem['attributes'],
  key: RollAttribute,
  isSave: boolean,
  mode: RollMode,
  sides: number,
  bonus = 0,
): string {
  const dice = mode === 'normal' ? `1d${sides}` : `2d${sides}${mode === 'adv' ? 'kh1' : 'kl1'}`;
  const statBonus = key === 'natural' ? 0 : attributes[key][isSave ? 'saveBonus' : 'charBonus'];
  const modifier = statBonus + (Number.isFinite(bonus) ? bonus : 0);

  if (modifier === 0) return dice;
  return `${dice} ${modifier < 0 ? '-' : '+'} ${Math.abs(modifier)}`;
}

// Both the sheet preview and actual chat roll must resolve the same sources exactly once.
export function planCharacterRoll(
  system: ShwActorSystem | ShwNpcSystem,
  key: RollAttribute,
  target: RollTarget,
  manual: RollMode,
  sides: number,
  bonus = 0,
) {
  const mode = resolveRollMode(
    'rollModes' in system ? system.rollModes : undefined,
    key,
    target,
    manual,
  );
  const formula = buildCharacterRollExpression(
    system.attributes,
    key,
    target === 'save',
    mode,
    sides,
    bonus,
  );
  return { mode, formula };
}
