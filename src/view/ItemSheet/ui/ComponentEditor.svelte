<script lang="ts">
  import type { ShwItem } from '../../../documents/Item/ShwItem';
  import { t } from '../../../shared/i18n';
  import { STAT_KEYS } from '../../../shared/model/constants/actorKeys';
  import { STAT_NAME_KEYS } from '../../../shared/model/constants/characterDefaults';
  import { itemComponentsSchema, type ItemComponent } from '../../../shared/model/itemComponents/components';
  import { describeEffects } from '../../BaseCharacter/itemPresentation';
  import ItemField from './ItemField.svelte';

  let { item, disabled = false, revision = 0 }: {
    item: ShwItem;
    disabled?: boolean;
    revision?: number;
  } = $props();

  let saving = $state(false);
  let edits = $state(0);
  let error = $state('');
  const locked = $derived(disabled || saving || item.isOwner === false);
  const view = $derived.by(() => {
    void edits;
    void revision;
    const system = item.system;
    const when = item.type === 'equipment' ? 'equipped'
      : 'category' in system && system.category === 'passive' ? 'passive' : 'used';
    const legacy = 'consumableType' in system && system.consumableType === 'potion' && system.effects.length > 0;
    const parsed = itemComponentsSchema.safeParse(system.components);
    const components = parsed.success ? parsed.data : [];
    const descriptions = describeEffects(item);
    const invalid = system.components !== undefined && (!parsed.success || !descriptions.length);
    return { when, components, descriptions, invalid, legacy };
  });

  const stats = STAT_KEYS.map(value => ({ value, label: STAT_NAME_KEYS[value] }));
  const rollStats = [...stats, { value: 'all', label: 'itemEffects.allAttributes' }];
  const rollTargets = [
    { value: 'check', label: 'itemEffects.checkTarget' },
    { value: 'save', label: 'itemEffects.saveTarget' },
  ];
  const rollModes = [
    { value: 'advantage', label: 'roll.advantage' },
    { value: 'disadvantage', label: 'roll.disadvantage' },
  ];
  const units = [
    { value: 'manual', label: 'itemEffects.manual' },
    { value: 'seconds', label: 'itemEffects.secondsUnit' },
    { value: 'turns', label: 'itemEffects.turnsUnit' },
  ];

  async function save(next: unknown[]) {
    if (locked) return;
    const parsed = itemComponentsSchema.safeParse(next);
    if (next.length && (!parsed.success || parsed.data.some(c => c.when !== view.when))) {
      error = t('itemEffects.invalid-components');
      return;
    }
    error = '';
    saving = true;
    try {
      const patch = parsed.success ? { 'system.components': parsed.data } : { 'system.-=components': null };
      if (!await item.update(patch)) error = t('itemUi.saveFailed');
    } catch {
      error = t('itemUi.saveFailed');
    } finally {
      edits++;
      saving = false;
    }
  }
  function add(type: ItemComponent['primitive']['type']) {
    const primitive = type === 'heal' ? { type, amount: 1 }
      : type === 'modifyRollMode' ? { type, target: 'check', stat: 'all', mode: 'advantage' }
      : { type, stat: 'force', amount: 1 };
    const when = view.when;
    const duration = when === 'used' && type !== 'heal' ? { duration: { unit: 'manual' } } : {};
    return save([...view.components, { when, primitive, ...duration }]);
  }
  function replace(index: number, patch: object) {
    return save(view.components.map((component, i) => i === index ? { ...component, ...patch } : component));
  }
  function editDuration(index: number, component: ItemComponent, unit: string, amount?: number) {
    if (!('duration' in component)) return;
    const duration = unit === 'manual' ? { unit } : { unit, amount: amount ?? (unit === 'turns' ? 1 : 60) };
    return replace(index, { duration });
  }
</script>

<section class="components shw-component-editor" aria-label={t('itemEffects.title')}>
  <div class="item-section-heading"><h2>{t('itemEffects.title')}</h2></div>
  {#if view.invalid}
    <p role="alert">{t('itemEffects.invalid-components')}</p>
  {:else}
    {#each view.components as component, index}
      {@const description = view.descriptions[index]}
      {@const primitive = component.primitive}
      <details>
        <summary>
          <strong>{description.label} {description.value}</strong>
          <span>{description.condition}</span>
        </summary>
        <div class="fields">
          {#if primitive.type === 'modifyRollMode'}
            <ItemField label={t('itemEffects.rollTarget')} options={rollTargets} value={primitive.target} disabled={locked}
              onChange={target => replace(index, { primitive: { ...primitive, target } })} />
          {/if}
          {#if 'stat' in primitive}
            <ItemField label={t('itemUi.parameter')} options={primitive.type === 'modifyStat' ? stats : rollStats} value={primitive.stat} disabled={locked}
              onChange={stat => replace(index, { primitive: { ...primitive, stat } })} />
          {/if}
          {#if primitive.type === 'modifyRollMode'}
            <ItemField label={t('itemEffects.rollMode')} options={rollModes} value={primitive.mode} disabled={locked}
              onChange={mode => replace(index, { primitive: { ...primitive, mode } })} />
          {:else}
            <ItemField label={t('itemUi.value')} type="number" value={primitive.amount} disabled={locked}
              min={primitive.type === 'heal' ? 1 : undefined} step={primitive.type === 'modifyStat' ? 'any' : 1}
              onChange={amount => replace(index, { primitive: { ...primitive, amount } })} />
          {/if}
          {#if 'duration' in component}
            {@const duration = component.duration}
            <ItemField label={t('itemUi.unit')} options={units} value={duration.unit} disabled={locked}
              onChange={unit => editDuration(index, component, String(unit))} />
            {#if duration.unit !== 'manual'}
              <ItemField label={t('common.duration')} type="number" min={1} step={1} value={duration.amount} disabled={locked}
                onChange={amount => editDuration(index, component, duration.unit, Number(amount))} />
            {/if}
          {/if}
        </div>
        <button type="button" class="remove" disabled={locked}
          onclick={() => save(view.components.filter((_, i) => i !== index))}>{t('itemEffects.delete')}</button>
      </details>
    {/each}
    {#if view.legacy && !view.components.length}
      <p class="item-hint">{t('itemEffects.legacy')}</p>
    {:else if item.isOwner !== false}
      <div class="actions">
        <button type="button" disabled={locked} onclick={() => add('modifyStat')}>+ {t('itemEffects.modifier')}</button>
        <button type="button" disabled={locked} onclick={() => add('modifyCheck')}>+ {t('itemEffects.checkModifier')}</button>
        <button type="button" disabled={locked} onclick={() => add('modifySave')}>+ {t('itemEffects.saveModifier')}</button>
        <button type="button" disabled={locked} onclick={() => add('modifyRollMode')}>+ {t('itemEffects.rollMode')}</button>
        {#if view.when === 'used'}
          <button type="button" disabled={locked} onclick={() => add('heal')}>+ {t('newUi.heal')}</button>
        {/if}
      </div>
    {/if}
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</section>

<style>
  .components { display: grid; gap: 8px; min-width: 0; color: inherit; }
  .components .item-section-heading { margin: 0; }
  .components h2 { font-size: 15px; margin: 0; border: 0; }
  details { background: var(--item-surface, #211c2d); border: 1px solid var(--item-border, #443b53); border-radius: 8px; padding: 10px 12px; }
  summary { cursor: pointer; overflow-wrap: anywhere; }
  summary span { color: var(--item-muted, #b4aabe); font-size: 12px; margin-inline-start: 8px; }
  .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(145px, 100%), 1fr)); gap: 10px; margin: 12px 0; }
  .fields :global(.item-field) { display: grid; gap: 4px; min-width: 0; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .components button { color: var(--item-accent, #ba98f3); width: auto; padding: 4px 8px; font-size: 13px; }
  .components .remove, [role="alert"] { color: #ff9bab; }
</style>
