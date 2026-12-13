// ModelSwitcher: an overlay inside the side panel to browse configured and live Kilo Gateway models,
// search by model or provider name, enter a custom model ID, and switch the active/default model in one click.
import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listModels } from '@src/llm/connection';
import { DEFAULT_KILO_PROVIDER, providersStorage, settingsStorage } from '@src/store/settings';
import type { ProviderConfig } from '@src/store/settings';
import type { ModelRef } from '@src/store/types';
import { t } from '@src/ui/i18n';
import { CheckIcon, CloseIcon, RestartIcon, SettingsIcon, SpinnerIcon } from '@src/ui/icons';

export interface ConfiguredModelItem {
  ref: ModelRef;
  modelName: string;
  providerName: string;
}

const sameRef = (a: ModelRef | null | undefined, b: ModelRef | null | undefined): boolean =>
  !!a && !!b && a.providerId === b.providerId && a.model === b.model;

/**
 * Ensures a Kilo Gateway provider exists (creating one from `DEFAULT_KILO_PROVIDER` when missing)
 * and includes `rawModelName` (trimmed) without duplicating an existing entry.
 * Returns null when the trimmed model name is empty.
 */
export function upsertKiloModel(
  providers: ProviderConfig[],
  rawModelName: string,
): { providers: ProviderConfig[]; ref: ModelRef; changed: boolean } | null {
  const modelName = rawModelName.trim();
  if (!modelName) return null;

  const existing = providers.find(p => p.kind === 'kilo');
  if (!existing) {
    const baseModels = DEFAULT_KILO_PROVIDER.models;
    const hasModel = baseModels.some(m => m.name === modelName);
    const created: ProviderConfig = {
      ...DEFAULT_KILO_PROVIDER,
      models: hasModel ? [...baseModels] : [...baseModels, { name: modelName }],
    };
    return {
      providers: [...providers, created],
      ref: { providerId: created.id, model: modelName },
      changed: true,
    };
  }

  const ref: ModelRef = { providerId: existing.id, model: modelName };
  if (existing.models.some(m => m.name === modelName)) {
    return { providers, ref, changed: false };
  }

  const nextProviders = providers.map(p =>
    p.id === existing.id ? { ...p, models: [...p.models, { name: modelName }] } : p,
  );
  return { providers: nextProviders, ref, changed: true };
}

export interface SelectKiloModelDeps {
  providersStore?: Pick<typeof providersStorage, 'set'>;
  settingsStore?: Pick<typeof settingsStorage, 'set'>;
}

/**
 * Adds a Kilo Gateway model if not already registered (creating the Kilo Gateway provider if absent),
 * sets `settingsStorage.defaultModel` to that model, and returns its `ModelRef`.
 * Returns null if `rawModelName` is empty after trimming.
 */
export async function selectKiloModel(
  rawModelName: string,
  deps: SelectKiloModelDeps = {},
): Promise<ModelRef | null> {
  const modelName = rawModelName.trim();
  if (!modelName) return null;

  const pStore = deps.providersStore ?? providersStorage;
  const sStore = deps.settingsStore ?? settingsStorage;

  let resolvedRef: ModelRef | null = null;
  await pStore.set(list => {
    const result = upsertKiloModel(list, modelName);
    if (!result) return list;
    resolvedRef = result.ref;
    return result.changed ? result.providers : list;
  });

  if (!resolvedRef) return null;
  const ref: ModelRef = resolvedRef;
  await sStore.set(s => ({ ...s, defaultModel: ref }));
  return ref;
}

/** Filters configured models by model name or provider name (case-insensitive). */
export function filterConfiguredModels(items: ConfiguredModelItem[], query: string): ConfiguredModelItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    item => item.modelName.toLowerCase().includes(q) || item.providerName.toLowerCase().includes(q),
  );
}

/** Filters Kilo Gateway model names by query (case-insensitive, also matching "kilo" / "kilo gateway"). */
export function filterKiloModels(names: string[], query: string, providerName = DEFAULT_KILO_PROVIDER.name): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return names;
  if (providerName.toLowerCase().includes(q)) return names;
  return names.filter(name => name.toLowerCase().includes(q));
}

export function ModelSwitcher({
  open,
  onOpenChange,
  providers,
  apiKeys,
  currentModel,
  onModel,
  onOpenProviders,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: ProviderConfig[];
  apiKeys: Record<string, string>;
  currentModel: ModelRef | null;
  onModel: (ref: ModelRef) => void;
  onOpenProviders?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [customModel, setCustomModel] = useState('');
  const [kiloModels, setKiloModels] = useState<string[]>([]);
  const [loadingKilo, setLoadingKilo] = useState(false);
  const [kiloError, setKiloError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const requestId = useRef(0);

  const kiloProvider = useMemo(() => providers.find(p => p.kind === 'kilo') ?? null, [providers]);
  const kiloApiKey = kiloProvider ? apiKeys[kiloProvider.id] : undefined;
  const kiloBaseUrl = kiloProvider?.baseUrl;

  const configured = useMemo<ConfiguredModelItem[]>(
    () =>
      providers.flatMap(p =>
        p.models
          .filter(m => !m.noToolCalling)
          .map(m => ({
            ref: { providerId: p.id, model: m.name },
            modelName: m.name,
            providerName: p.name,
          })),
      ),
    [providers],
  );

  const filteredConfigured = useMemo(() => filterConfiguredModels(configured, query), [configured, query]);
  const filteredKilo = useMemo(
    () => filterKiloModels(kiloModels, query, kiloProvider?.name ?? DEFAULT_KILO_PROVIDER.name),
    [kiloModels, query, kiloProvider?.name],
  );

  const fetchKilo = useCallback(async () => {
    const id = ++requestId.current;
    setLoadingKilo(true);
    setKiloError(null);
    try {
      const list = await listModels({
        kind: 'kilo',
        ...(kiloApiKey ? { apiKey: kiloApiKey } : {}),
        ...(kiloBaseUrl ? { baseUrl: kiloBaseUrl } : {}),
      });
      if (requestId.current !== id) return;
      setKiloModels(list.models);
    } catch (error) {
      if (requestId.current !== id) return;
      setKiloError(error instanceof Error ? error.message : String(error));
    } finally {
      if (requestId.current === id) setLoadingKilo(false);
    }
  }, [kiloApiKey, kiloBaseUrl]);

  useEffect(() => {
    if (!open) return;
    void fetchKilo();
    return () => {
      requestId.current += 1;
    };
  }, [open, fetchKilo]);

  const pickConfigured = async (ref: ModelRef) => {
    if (saving) return;
    setSaving(true);
    try {
      await settingsStorage.set(s => ({ ...s, defaultModel: ref }));
      onModel(ref);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  const pickKilo = async (modelName: string) => {
    if (saving) return;
    const trimmed = modelName.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const ref = await selectKiloModel(trimmed);
      if (!ref) return;
      onModel(ref);
      setCustomModel('');
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  const openProviderSettings = () => {
    onOpenChange(false);
    if (onOpenProviders) {
      onOpenProviders();
    } else {
      void chrome.tabs.create({ url: chrome.runtime.getURL('/options.html#providers') });
    }
  };

  const kiloProviderId = kiloProvider?.id ?? DEFAULT_KILO_PROVIDER.id;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Content
          onOpenAutoFocus={e => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).querySelector<HTMLInputElement>('input[type="search"]')?.focus();
          }}
          className="fixed inset-0 z-20 flex flex-col gap-3 bg-nb-canvas px-4 pb-3 pt-4 focus:outline-none">
          <div className="flex items-center gap-2 pl-1">
            <Dialog.Title className="flex-1 text-2xl font-semibold tracking-tight text-nb-fg">
              {t('modelSwitcher.title')}
            </Dialog.Title>
            <Dialog.Close
              className="flex size-8 items-center justify-center rounded-lg text-nb-muted hover:bg-nb-surface hover:text-nb-fg"
              aria-label={t('common.close')}>
              <CloseIcon size={18} />
            </Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">{t('modelSwitcher.description')}</Dialog.Description>
          <input
            type="search"
            value={query}
            placeholder={t('modelSwitcher.search')}
            aria-label={t('modelSwitcher.search')}
            className="rounded-lg border border-nb-border bg-nb-bg px-2.5 py-1.5 text-sm text-nb-fg placeholder:text-nb-muted focus:border-nb-accent focus:outline-none focus:ring-2 focus:ring-nb-accent/25"
            onChange={e => setQuery(e.target.value)}
          />
          <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1 pb-1">
            <section className="flex flex-col gap-1.5" aria-label={t('modelSwitcher.configured')}>
              <h2 className="px-1 text-xs font-medium text-nb-muted">{t('modelSwitcher.configured')}</h2>
              {filteredConfigured.length === 0 ? (
                <p className="px-1 text-xs text-nb-muted">{t('modelSwitcher.noConfigured')}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {filteredConfigured.map(item => {
                    const active = sameRef(currentModel, item.ref);
                    return (
                      <li key={`${item.ref.providerId}:${item.ref.model}`}>
                        <button
                          type="button"
                          disabled={saving}
                          aria-current={active || undefined}
                          className={`flex w-full items-center gap-2 rounded-xl border bg-nb-bg/80 px-3 py-2 text-left transition-colors hover:border-nb-accent/30 hover:bg-nb-bg disabled:opacity-50 ${active ? 'border-nb-accent/40' : 'border-nb-border/60'}`}
                          onClick={() => void pickConfigured(item.ref)}>
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-sm text-nb-fg">{item.modelName}</span>
                            <span className="truncate text-xs text-nb-muted">{item.providerName}</span>
                          </span>
                          <CheckIcon size={15} className={active ? 'text-nb-accent' : 'invisible'} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="flex flex-col gap-1.5" aria-label={t('modelSwitcher.kiloHeading')}>
              <div className="flex items-center gap-2 px-1">
                <h2 className="flex-1 text-xs font-medium text-nb-muted">
                  {loadingKilo
                    ? t('modelSwitcher.kiloHeading')
                    : t('modelSwitcher.kiloSection', { count: filteredKilo.length })}
                </h2>
                <button
                  type="button"
                  disabled={loadingKilo}
                  aria-label={t('modelSwitcher.refresh')}
                  title={t('modelSwitcher.refresh')}
                  className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-nb-muted hover:bg-nb-surface hover:text-nb-fg disabled:opacity-50"
                  onClick={() => void fetchKilo()}>
                  {loadingKilo ? (
                    <SpinnerIcon size={12} className="motion-safe:animate-spin" />
                  ) : (
                    <RestartIcon size={12} />
                  )}
                  <span>{t('modelSwitcher.refresh')}</span>
                </button>
              </div>
              {!kiloApiKey?.trim() ? (
                <p className="px-1 text-xs text-nb-muted">{t('modelSwitcher.kiloFreeHint')}</p>
              ) : null}
              {loadingKilo ? (
                <div className="flex items-center gap-2 rounded-xl border border-nb-border/60 bg-nb-bg/60 px-3 py-2.5 text-xs text-nb-muted">
                  <SpinnerIcon size={14} className="text-nb-accent motion-safe:animate-spin" />
                  <span>{t('modelSwitcher.loading')}</span>
                </div>
              ) : kiloError ? (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                  <span className="min-w-0 flex-1 break-words">{t('modelSwitcher.error', { error: kiloError })}</span>
                  <button
                    type="button"
                    className="shrink-0 rounded-md border border-current px-2 py-0.5 font-medium hover:bg-red-100 dark:hover:bg-red-900/50"
                    onClick={() => void fetchKilo()}>
                    {t('modelSwitcher.retry')}
                  </button>
                </div>
              ) : filteredKilo.length === 0 ? (
                <p className="px-1 text-xs text-nb-muted">{t('modelSwitcher.noKiloMatches')}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {filteredKilo.map(name => {
                    const active = sameRef(currentModel, { providerId: kiloProviderId, model: name });
                    return (
                      <li key={name}>
                        <button
                          type="button"
                          disabled={saving}
                          aria-current={active || undefined}
                          className={`flex w-full items-center gap-2 rounded-xl border bg-nb-bg/80 px-3 py-2 text-left transition-colors hover:border-nb-accent/30 hover:bg-nb-bg disabled:opacity-50 ${active ? 'border-nb-accent/40' : 'border-nb-border/60'}`}
                          onClick={() => void pickKilo(name)}>
                          <span className="min-w-0 flex-1 truncate font-mono text-xs text-nb-fg">{name}</span>
                          <CheckIcon size={15} className={active ? 'text-nb-accent' : 'invisible'} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="flex flex-col gap-1.5" aria-label={t('modelSwitcher.customHeading')}>
              <h2 className="px-1 text-xs font-medium text-nb-muted">{t('modelSwitcher.customHeading')}</h2>
              <form
                className="flex gap-1.5"
                onSubmit={e => {
                  e.preventDefault();
                  void pickKilo(customModel);
                }}>
                <input
                  type="text"
                  value={customModel}
                  placeholder={t('modelSwitcher.customPlaceholder')}
                  aria-label={t('modelSwitcher.customPlaceholder')}
                  disabled={saving}
                  className="min-w-0 flex-1 rounded-lg border border-nb-border bg-nb-bg px-2.5 py-1.5 text-sm text-nb-fg placeholder:text-nb-muted focus:border-nb-accent focus:outline-none focus:ring-2 focus:ring-nb-accent/25 disabled:opacity-50"
                  onChange={e => setCustomModel(e.target.value)}
                />
                <button
                  type="submit"
                  disabled={saving || !customModel.trim()}
                  className="shrink-0 rounded-lg bg-nb-accent px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-nb-accent-strong disabled:opacity-40 disabled:hover:bg-nb-accent">
                  {t('modelSwitcher.apply')}
                </button>
              </form>
            </section>
          </div>
          <div className="border-t border-nb-border pt-2.5">
            <button
              type="button"
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-nb-border bg-nb-bg px-3 py-2 text-xs font-medium text-nb-fg transition-colors hover:bg-nb-surface"
              onClick={openProviderSettings}>
              <SettingsIcon size={14} className="text-nb-muted" />
              <span>{t('modelSwitcher.openProviders')}</span>
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
