<script lang="ts">
  import { onDestroy } from 'svelte';
  import { localize, t, type I18nKey } from '../../../shared/i18n';
  import { importItemCores, parseItemCores, validateItemCores } from '../lib';
  import { IMPORT_ITEM_TYPES, type ImportReport, type ShwItemType } from '../model';
  import { itemCatalog } from '../model/catalog';
  import { getSchemas } from '../model/schemas';
  import { generateErrorPrompt, generateIconsPrompt, generateSchemaPrompt } from '../prompts';
  import './import-items.css';

  const types: Record<ShwItemType, I18nKey> = {
    consumable: 'inventory.categories.consumable',
    ability: 'newUi.abilities',
    spell: 'newUi.spells',
    equipment: 'inventory.categories.equipment',
    resource: 'inventory.categories.resource',
  };

  let jsonText = $state('');
  let fileName = $state('');
  let fileInput: HTMLInputElement;
  let skipImages = $state(false);
  let dragging = $state(false);
  let processing = $state<'validate' | 'preview' | 'import' | 'file' | null>(null);
  let error = $state('');
  let validatedCount = $state(0);
  let report = $state.raw<ImportReport | null>(null);
  let copied = $state('');
  let selectedType = $state<ShwItemType>('consumable');
  let selectedSubtype = $state(itemCatalog.consumable[0].id);
  const options = $derived(itemCatalog[selectedType]);
  const template = $derived(options.find(option => option.id === selectedSubtype) ?? options[0]);
  let copyTimer: ReturnType<typeof setTimeout>;
  const empty = $derived(!jsonText.trim());
  const busy = $derived(processing !== null);
  const unavailable = $derived(empty || busy);
  const editorId = $props.id();

  onDestroy(() => clearTimeout(copyTimer));

  function resetReport() {
    error = '';
    validatedCount = 0;
    report = null;
    copied = '';
  }

  function edit(value: string, name = '') {
    resetReport();
    jsonText = value;
    fileName = name;
  }

  async function loadFile(files: FileList | null) {
    if (busy || !files?.length) return;
    const file = files[0];
    resetReport();
    if (files.length !== 1 || !/\.json$/i.test(file.name)) {
      error = t('import.fileError');
      return;
    }
    processing = 'file';
    try {
      edit(await file.text(), file.name);
    } catch {
      error = t('import.fileError');
    } finally {
      processing = null;
    }
  }

  function dragOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    dragging = !busy;
  }

  function drop(event: DragEvent) {
    dragging = false;
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    void loadFile(event.dataTransfer.files);
  }

  function formatJson() {
    try {
      edit(JSON.stringify(JSON.parse(jsonText), null, 2), fileName);
    } catch (e) {
      resetReport();
      error = e instanceof Error ? e.message : t('import.parseError');
    }
  }

  async function copy(kind: 'schema' | 'icons' | 'errors') {
    const source = jsonText;
    const issue = error;
    const selection = template;
    try {
      if (kind === 'icons') {
        const items = JSON.parse(source);
        if (!Array.isArray(items) || !items.length || items.some(item => !item?.type)) {
          throw new Error(t('import.noJsonForIcons'));
        }
      }
      if (kind !== 'schema') await getSchemas();
      const text = kind === 'schema' ? generateSchemaPrompt(selection)
        : kind === 'icons' ? generateIconsPrompt(source) : generateErrorPrompt(issue, source);
      await navigator.clipboard.writeText(text);
      if (selection !== template || source !== jsonText) return;
      copied = t(kind === 'schema' ? 'import.schemaCopied' : kind === 'icons' ? 'import.iconsCopied' : 'import.errorsCopied');
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copied = ''), 2500);
    } catch (e) {
      ui.notifications?.error(e instanceof Error && !(e instanceof DOMException) ? e.message : t('import.copyFailed'));
    }
  }

  async function run(mode: 'validate' | 'preview' | 'import') {
    if (unavailable) return;
    resetReport();
    processing = mode;
    try {
      const items = await parseItemCores(jsonText);
      if (!items.length) throw new Error(t('import.empty'));
      const validation = validateItemCores(items);
      if (!validation.valid) {
        error = validation.errors.map(e => `[${e.index}] ${e.baseId} — ${e.message}`).join('\n');
        return;
      }
      if (mode === 'validate') {
        validatedCount = items.length;
        return;
      }
      report = await importItemCores(items, { dryRun: mode === 'preview', skipImages });
      if (mode === 'import') {
        if (report.errors) {
          ui.notifications?.warn(localize('import.importWarning', { errors: String(report.errors) }));
        } else {
          ui.notifications?.info(localize('import.importSuccess', {
            created: String(report.created), updated: String(report.updated),
          }));
        }
      }
    } catch (e) {
      error = e instanceof Error ? e.message : t('import.parseError');
    } finally {
      processing = null;
    }
  }
</script>

<div class="shw-import-dialog" aria-busy={busy}>
  <div class="import-workspace">
    <main class="config">
      <div class="config-heading">
        <h2><i class="fas fa-code" aria-hidden="true"></i>{t('import.jsonData')}</h2>
        <input hidden type="file" accept=".json,application/json" bind:this={fileInput}
          onchange={(event) => {
            void loadFile(event.currentTarget.files);
            event.currentTarget.value = '';
          }} />
        <button type="button" disabled={busy} onclick={() => fileInput.click()}>
          <i class="far fa-folder-open" aria-hidden="true"></i>{t('import.openFile')}
        </button>
      </div>
      <div class="input-area" class:dragging class:invalid={!!error}>
        <textarea id={editorId} aria-label={t('import.jsonData')} aria-invalid={!!error}
          spellcheck="false" autocomplete="off" autocapitalize="off" readonly={busy}
          value={jsonText} oninput={(event) => edit(event.currentTarget.value)}
          ondragover={dragOver} ondragleave={() => (dragging = false)} ondrop={drop}></textarea>
        {#if !jsonText || dragging}
          <label for={editorId} class="empty-config">
            <svg aria-hidden="true" viewBox="0 0 56 60" width="56" height="60" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
              <path d="M13 4h19l13 13v33a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5Z" fill="#282038"/>
              <path d="M32 4v10a3 3 0 0 0 3 3h10M22 25q-4 0-4 4v2q0 4-4 4 4 0 4 4v2q0 4 4 4m9-20q4 0 4 4v2q0 4 4 4-4 0-4 4v2q0 4-4 4"/>
            </svg>
            <strong>{t('import.dropFile')}</strong>
            <span>{t('import.placeholder')}</span>
          </label>
        {/if}
        {#if !empty}
          <div class="editor-tools">
            <span title={fileName}>{fileName || 'JSON'}</span>
            <button type="button" disabled={busy} onclick={formatJson}>{t('import.format')}</button>
            <button type="button" disabled={busy} onclick={() => edit('')}>{t('import.clear')}</button>
          </div>
        {/if}
      </div>
      {#if error}
        <div class="feedback issue" role="alert">
          <div class="issue-title">
            <strong>{t('import.error')}</strong>
            <button type="button" onclick={() => copy('errors')}>{t('import.copyForAi')}</button>
          </div>
          <pre>{error}</pre>
        </div>
      {:else if validatedCount}
        <div class="feedback" role="status">
          <strong>{t('import.validationSuccess')}</strong> · {localize('import.itemCount', { count: String(validatedCount) })}
        </div>
      {:else if report}
        <div class="feedback" class:issue={report.errors > 0} role="status">
          <strong>{t(report.dryRun ? 'import.dryRunLabel' : 'import.importResultLabel')}</strong>
          <div class="counts">
            <span>{t(report.dryRun ? 'import.willCreate' : 'import.created')} {report.created}</span>
            <span>{t(report.dryRun ? 'import.willUpdate' : 'import.updated')} {report.updated}</span>
            {#if report.skipped}<span>{t('import.skipped')} {report.skipped}</span>{/if}
            {#if report.errors}<span>{t('import.errors')} {report.errors}</span>{/if}
          </div>
          {#each report.results as result}
            {#if result.error || report.dryRun}
              <div class="result">
                <code>{result.baseId}</code>
                <span>{result.error ?? t(result.status === 'created' ? 'import.willCreate' : 'import.willUpdate')}</span>
              </div>
            {/if}
          {/each}
        </div>
      {/if}
    </main>

    <aside>
      <h2><i class="fas fa-book-open" aria-hidden="true"></i>{t('import.catalog')}</h2>
      <div class="type-options">
        <label>
          {t('import.typesForSchema')}
          <select value={selectedType} onchange={(event) => {
            selectedType = event.currentTarget.value as ShwItemType;
            selectedSubtype = itemCatalog[selectedType][0].id;
            copied = '';
          }}>
            {#each IMPORT_ITEM_TYPES as type}
              <option value={type}>{t(types[type])}</option>
            {/each}
          </select>
        </label>
        <label>
          {t('import.subtype')}
          <select value={template.id} onchange={(event) => {
            selectedSubtype = event.currentTarget.value;
            copied = '';
          }}>
            {#each options as option (option.id)}
              <option value={option.id}>{t(option.label)}</option>
            {/each}
          </select>
        </label>
      </div>
      <div class="example">
        <span>{t('import.example')}</span>
        <strong>{template.example.name}</strong>
        <button type="button" disabled={!empty || busy} title={!empty ? t('import.exampleHint') : undefined}
          onclick={() => edit(JSON.stringify([template.example], null, 2))}>
          <i class="fas fa-file-code" aria-hidden="true"></i>{t('import.insertExample')}
        </button>
      </div>
      <div class="copy-tools">
        <span>{t('import.aiTools')}</span>
        <button type="button" onclick={() => copy('schema')}>
          <i class="far fa-copy" aria-hidden="true"></i>{t('import.schemaForAi')}
        </button>
        <button type="button" onclick={() => copy('icons')} disabled={unavailable} title={empty ? t('import.noJsonForIcons') : undefined}>
          <i class="far fa-image" aria-hidden="true"></i>{t('import.iconsForAi')}
        </button>
      </div>
      <span role="status" class="copied">{copied}</span>
    </aside>
  </div>

  <div class="import-footer">
    <label class="skip">
      <input type="checkbox" bind:checked={skipImages} disabled={busy} onchange={resetReport} />
      {t('import.skipImages')}
    </label>
    <div class="actions">
      <button type="button" disabled={unavailable} onclick={() => run('validate')}>
        <i class="fas fa-check" aria-hidden="true"></i>{t(processing === 'validate' ? 'import.processing' : 'import.validate')}
      </button>
      <button type="button" disabled={unavailable} onclick={() => run('preview')}>
        <i class="far fa-eye" aria-hidden="true"></i>{t(processing === 'preview' ? 'import.processing' : 'import.dryRun')}
      </button>
      <button type="button" class="primary" disabled={unavailable} onclick={() => run('import')} title={t('import.actionsHint')}>
        <i class="fas fa-file-import" aria-hidden="true"></i>{t(processing === 'import' ? 'import.processing' : 'import.importBtn')}
      </button>
    </div>
  </div>
</div>
