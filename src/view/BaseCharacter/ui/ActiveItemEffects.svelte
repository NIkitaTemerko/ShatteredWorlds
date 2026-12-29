<script lang="ts">
  import { onMount } from 'svelte';
  import type { ShwActor } from '../../../documents/Actor/ShwActor';
  import { getActiveItemEffects, removeItemEffect } from '../../../documents/Actor/timedItemEffects';
  import { t } from '../../../shared/i18n';
  import { STAT_NAME_KEYS } from '../../../shared/model/constants/characterDefaults';
  import { formatDuration } from '../itemPresentation';
  import SheetPanel from './SheetPanel.svelte';

  let { actor }: { actor: ShwActor } = $props();
  let revision = $state(0);
  let open = $state(false);
  let busy = $state(false);
  let error = $state(false);
  const effects = $derived.by(() => {
    void revision;
    return getActiveItemEffects(actor);
  });
  onMount(() => {
    if (typeof Hooks === 'undefined') return;
    const hooks = ['updateWorldTime', 'updateCombat', 'deleteCombat'] as const;
    const refresh = () => { revision++; };
    const refreshOwner: Hooks.Function<'updateActor'> = (document) => {
      if (document.uuid === actor.uuid) refresh();
    };
    Hooks.on('updateActor', refreshOwner);
    for (const hook of hooks) Hooks.on(hook, refresh);
    return () => {
      Hooks.off('updateActor', refreshOwner);
      for (const hook of hooks) Hooks.off(hook, refresh);
    };
  });

  async function remove(sourceId: string) {
    if (busy) return;
    busy = true;
    try {
      error = !await removeItemEffect(actor, sourceId);
    } catch {
      error = true;
    } finally {
      revision++;
      busy = false;
      if (!effects.length) open = false;
    }
  }
</script>

{#if effects.length}
  <button class="outline-button" type="button" onclick={() => { open = true; error = false; }}>
    {t('itemEffects.active')} · {effects.length}
  </button>
  {#if open}
    <SheetPanel title={t('itemEffects.active')} onClose={() => { open = false; }}>
      {#each effects as effect (effect.sourceId)}
        <section>
          <h3>{effect.sourceName}</h3>
          {#each effect.active as entry}
            <div class="row" class:muted={entry.suppressed}>
              <span>{t(STAT_NAME_KEYS[entry.stat])} {entry.amount > 0 ? '+' : ''}{entry.amount}</span>
              <span class="muted">{formatDuration(entry.duration)}</span>
              {#if entry.suppressed}<small>{t('itemEffects.suppressed')}</small>{/if}
            </div>
          {/each}
          {#if actor.isOwner}
            <button type="button" class="outline-button" disabled={busy}
              onclick={() => remove(effect.sourceId)}>{t('itemEffects.remove')}</button>
          {/if}
        </section>
      {/each}
      {#if error}<p role="alert">{t('itemEffects.removeFailed')}</p>{/if}
    </SheetPanel>
  {/if}
{/if}

<style>
  section { display: grid; gap: 10px; padding-block: 12px; border-bottom: 1px solid #ffffff24; }
  .row { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .row small { flex-basis: 100%; }
  h3 { margin: 0; overflow-wrap: anywhere; }
</style>
