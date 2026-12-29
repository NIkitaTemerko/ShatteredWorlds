import { t } from '../../shared/i18n';
import { planActivation, planConsumption } from '../../shared/model/itemComponents/activation';
import { getItemBehavior } from '../../shared/model/itemComponents/components';
import {
  activeItemEffects,
  type CombatPosition,
  resolveTimedItemEffects,
  type TimedItemEffect,
  timedItemEffectSchema,
} from '../../shared/model/itemComponents/timing';
import type { ShwItem } from '../Item/ShwItem';
import type { ShwActor } from './ShwActor';

const SYSTEM_ID = 'shattered-worlds';
const FLAG = 'timedItemEffects';

function getStoredEffects(actor: ShwActor): TimedItemEffect[] {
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

function clock() {
  return {
    worldTime: game.time.worldTime,
    combat: (id: string) => getCombatPosition(game.combats?.get(id) as Combat | undefined),
  };
}

export function getTimedItemContributions(actor: ShwActor<'character'>) {
  const effects = getStoredEffects(actor);
  return effects.length ? resolveTimedItemEffects(effects, clock()) : [];
}

export function getActiveItemEffects(actor: ShwActor) {
  const effects = getStoredEffects(actor);
  return effects.length ? activeItemEffects(effects, clock()) : [];
}

function effectKey(sourceId: string) {
  return encodeURIComponent(sourceId).replaceAll('.', '%2E');
}

export async function removeItemEffect(actor: ShwActor, sourceId: string) {
  if (actor.isOwner === false || !getStoredEffects(actor).some((e) => e.sourceId === sourceId))
    return false;
  return Boolean(
    await actor.update({ [`flags.${SYSTEM_ID}.${FLAG}.-=${effectKey(sourceId)}`]: null }),
  );
}

const pendingActivations = new WeakSet<ShwItem>();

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
  if (!plan.ok) return { kind, plan } as const;

  // Compare parsed snapshots, including expiry, before reserving a charge.
  const previous =
    plan.effect && getStoredEffects(actor).find((e) => e.sourceId === source.sourceId);
  const refresh =
    plan.effect && JSON.stringify(previous?.components) !== JSON.stringify(plan.effect.components);
  const changes: Record<string, unknown> = {};
  if (refresh) changes[`flags.${SYSTEM_ID}.${FLAG}.${effectKey(source.sourceId)}`] = plan.effect;
  if (plan.healing) {
    const health = actor.system.health.value;
    const nextHealth = Math.min(actor.system.totals.health, health + plan.healing);
    if (nextHealth > health) changes['system.health.value'] = nextHealth;
  }

  if (!Object.keys(changes).length && (plan.charges || plan.healing)) {
    const reason = plan.effect ? 'already-active' : 'full-health';
    return { kind, plan: { ok: false, reason, charges: plan.charges } } as const;
  }
  return { kind, plan: { ...plan, changes } } as const;
}

export async function activateTimedItem(item: ShwItem): Promise<boolean> {
  if (pendingActivations.has(item)) return false;
  const action = getItemAction(item);
  if (!action) return false;
  const { plan } = action;
  if (!plan.ok) {
    ui.notifications?.warn(t(`itemEffects.${plan.reason}`));
    return false;
  }
  const actor = item.actor;
  if (!actor) return false;

  const apply = () => actor.update(plan.changes);
  pendingActivations.add(item);
  try {
    if (!plan.charges) return !Object.keys(plan.changes).length || Boolean(await apply());
    if (!(await item.update({ 'system.uses.value': plan.charges.after }))) return false;

    let applied = false;
    try {
      applied = Boolean(await apply());
      return applied;
    } finally {
      if (!applied) await item.update({ 'system.uses.value': plan.charges.before });
    }
  } finally {
    pendingActivations.delete(item);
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
      ({ value, charBonus, saveBonus }) =>
        [value, charBonus, saveBonus].some((sources) => sources?.temporary !== undefined),
    );
    const hadMode = actor.system.rollModes?.some((entry) => entry.source === 'temporary');
    if (!hadBonus && !hadMode && !getTimedItemContributions(actor).length) continue;

    actor.reset();
    // Foundry's declarations cannot infer this system-specific hook.
    (Hooks.callAll as (hook: string, actor: ShwActor) => void)('shwRefreshCharacter', actor);
  }
}
