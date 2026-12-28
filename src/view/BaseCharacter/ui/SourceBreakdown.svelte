<script lang="ts">
  import { t, type I18nKey } from '../../../shared/i18n';
  import type { ItemComponentContribution } from '../../../shared/model/itemComponents/components';
  import { describeStatSources } from '../itemPresentation';
  let {
    sources,
    total,
    editable = 'extra',
    onChange,
    fromAttribute = false,
    includeItemSources = true,
  }: {
    sources: {
      base?: number;
      growth?: number;
      equipment: number;
      abilities: number;
      temporary?: number;
      extra?: number;
      components?: ItemComponentContribution[];
    };
    total: number;
    editable?: string;
    onChange: (value: number) => unknown;
    fromAttribute?: boolean;
    includeItemSources?: boolean;
  } = $props();
  const rows = $derived(describeStatSources(sources, includeItemSources));
</script>

<div class="source-breakdown">
  {#each rows as { key, value, details } (key)}
    <div class="source-value-row">
      <span
        >{t(
          `character.statSources.${key === 'base' && fromAttribute ? 'fromAttribute' : key}` as I18nKey,
        )}</span
      >
      {#if key === editable}
        <div class="number-stepper">
          <button
            type="button"
            class="outline-button"
            aria-label="−"
            onclick={() => onChange(value - 1)}>−</button
          >
          <input
            type="number"
            aria-label={t(`character.statSources.${key}` as I18nKey)}
            {value}
            onchange={(e) => {
              const n = e.currentTarget.valueAsNumber;
              if (Number.isFinite(n)) onChange(n);
            }}
          />
          <button
            type="button"
            class="outline-button"
            aria-label="+"
            onclick={() => onChange(value + 1)}>+</button
          >
        </div>
      {:else}<strong>{value}</strong>{/if}
    </div>
    {#if details.length}
      <ul class="source-details" role="list">
        {#each details as detail}
          <li class="source-value-row source-detail-row">
            <span>{detail.label}</span><strong>{detail.value}</strong>
          </li>
        {/each}
      </ul>
    {/if}
  {/each}
  <div class="source-value-row source-total">
    <span>{t('character.statTotal')}</span><strong>{total}</strong>
  </div>
</div>
