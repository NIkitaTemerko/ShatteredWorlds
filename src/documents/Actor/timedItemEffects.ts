import { t } from '../../shared/i18n';
import { planActivation, planConsumption } from '../../shared/model/itemComponents/activation';
import { getItemBehavior } from '../../shared/model/itemComponents/components';
import {
  type CombatPosition,
  resolveTimedItemEffects,
  type TimedItemEffect,
  timedItemEffectSchema,
} from '../../shared/model/itemComponents/timing';
import type { ShwItem } from '../Item/ShwItem';
import type { ShwActor } from './ShwActor';

const SYSTEM_ID = 'shattered-worlds';
const FLAG = 'timedItemEffects';

function getStoredEffects(actor: ShwActor<'character'>): TimedItemEffect[] {
  const flags = actor.flags as Record<string, Record<string, unknown>>;
  const stored = flags?.[SYSTEM_ID]?.[FLAG];
  if (!stored || typeof stored !== 'object') return [];

  return Object.values(stored).flatMap((effect) => {
    const parsed = timedItemEffectSchema.safeParse(effect);
    return parsed.success ? [parsed.data] : [];
  });
}

function getCombatPosition(combat: Combat | null | undefined): CombatPosition | undefined {
  if (!combat?.id || !combat.started || combat.turn == null || !combat.turns.length) {
    return undefined;
  }

  return {
    id: combat.id,
    round: combat.round,
    turn: combat.turn,
    turnsPerRound: combat.turns.length,
  };
}

export function getTimedItemContributions(actor: ShwActor<'character'>) {
  const effects = getStoredEffects(actor);
  if (!effects.length) return [];

  return resolveTimedItemEffects(effects, {
    worldTime: game.time.worldTime,
    combat: (id) => getCombatPosition(game.combats?.get(id) as Combat | undefined),
  });
}

const pendingConsumptions = new WeakSet<ShwItem>();

// A preview never reserves a charge. Execution requests a fresh plan from the same document.
export function getItemAction(item: ShwItem) {
  const kind = getItemBehavior(item);
  if (kind !== 'consume' && kind !== 'activate') return;
  const actor = item.actor as ShwActor | null;
  if (actor?.type !== 'character') {
    return { kind, plan: { ok: false, reason: 'owner-required' } } as const;
  }

  if (
    item.isAbility() &&
    item.system.category === 'active' &&
    (item.system.targeting?.targetType !== 'self' || item.system.range?.kind !== 'self')
  ) {
    return { kind, plan: { ok: false, reason: 'target-required' } } as const;
  }

  // The encounter viewed in the tracker may differ from the active encounter.
  const encounters = [game.combats?.active, game.combat] as (Combat | null | undefined)[];
  const combat = encounters.find(
    (candidate) =>
      candidate?.started && candidate.combatants.some((c) => c.actor?.uuid === actor.uuid),
  );
  const time = { worldTime: game.time.worldTime, combat: getCombatPosition(combat) };
  const source = { sourceId: item.uuid, sourceName: item.name, components: item.system.components };
  const plan =
    kind === 'consume' && item.isConsumable()
      ? planConsumption(
          { ...source, quantity: item.system.quantity, charges: item.system.uses?.value },
          time,
        )
      : planActivation(source, time);
  return { kind, plan } as const;
}

export async function activateTimedItem(item: ShwItem): Promise<boolean> {
  if (pendingConsumptions.has(item)) return false;
  const action = getItemAction(item);
  if (!action) return false;
  const { plan } = action;
  if (!plan.ok) {
    ui.notifications?.warn(t(`itemEffects.${plan.reason}`));
    return false;
  }
  const actor = item.actor;
  if (!actor) return false;

  // One flag per instance: reuse refreshes the effect, distinct sources stack.
  const key = encodeURIComponent(plan.effect.sourceId).replaceAll('.', '%2E');
  const apply = () => actor.update({ [`flags.${SYSTEM_ID}.${FLAG}.${key}`]: plan.effect });
  if (!plan.charges) return Boolean(await apply());

  pendingConsumptions.add(item);
  try {
    if (!(await item.update({ 'system.uses.value': plan.charges.after }))) return false;

    let applied = false;
    try {
      applied = Boolean(await apply());
      return applied;
    } finally {
      if (!applied) await item.update({ 'system.uses.value': plan.charges.before });
    }
  } finally {
    pendingConsumptions.delete(item);
  }
}

export function refreshTimedItemEffects() {
  const actors = new Set([
    ...(game.actors?.contents ?? []),
    ...(canvas?.tokens?.placeables.map((token) => token.actor) ?? []),
  ]);
  for (const document of actors) {
    const actor = document as ShwActor | null;
    if (!actor?.isCharacter()) continue;
    // Recalculate once on expiry. Keep the snapshot so rewinding the game clock still works.
    const hadBonus = Object.values(actor.system.attributeStatSources ?? {}).some(
      ({ value }) => value.temporary !== undefined,
    );
    if (!hadBonus && !getTimedItemContributions(actor).length) continue;

    actor.reset();
    // Foundry's declarations cannot infer this system-specific hook.
    (Hooks.callAll as (hook: string, actor: ShwActor) => void)('shwRefreshCharacter', actor);
  }
}
