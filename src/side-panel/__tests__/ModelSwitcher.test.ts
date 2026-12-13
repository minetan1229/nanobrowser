import { describe, expect, it } from 'vitest';
import { DEFAULT_KILO_PROVIDER, DEFAULT_SETTINGS } from '@src/store/settings';
import type { ProviderConfig, Settings } from '@src/store/settings';
import {
  filterConfiguredModels,
  filterKiloModels,
  selectKiloModel,
  upsertKiloModel,
} from '../ModelSwitcher';

function createMemoryStore<T>(initial: T) {
  let value = initial;
  return {
    getValue: () => value,
    set: async (next: T | ((prev: T) => T)) => {
      value = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
    },
  };
}

describe('upsertKiloModel', () => {
  it('creates a Kilo Gateway provider from DEFAULT_KILO_PROVIDER when absent and appends the model', () => {
    const existing: ProviderConfig[] = [
      { id: 'openai-1', kind: 'openai', name: 'OpenAI', models: [{ name: 'gpt-4o' }] },
    ];
    const result = upsertKiloModel(existing, 'openai/gpt-4o-mini');
    expect(result).not.toBeNull();
    expect(result!.changed).toBe(true);
    expect(result!.ref).toEqual({ providerId: DEFAULT_KILO_PROVIDER.id, model: 'openai/gpt-4o-mini' });
    expect(result!.providers).toHaveLength(2);
    const kilo = result!.providers.find(p => p.kind === 'kilo');
    expect(kilo?.id).toBe(DEFAULT_KILO_PROVIDER.id);
    expect(kilo?.models.map(m => m.name)).toEqual(['kilo-auto/free', 'openai/gpt-4o-mini']);
  });

  it('does not duplicate the default model when creating the Kilo Gateway provider with it', () => {
    const result = upsertKiloModel([], 'kilo-auto/free');
    expect(result).not.toBeNull();
    expect(result!.changed).toBe(true);
    expect(result!.providers[0].models.map(m => m.name)).toEqual(['kilo-auto/free']);
  });

  it('appends an unregistered model to an existing Kilo Gateway provider', () => {
    const existing: ProviderConfig[] = [
      { id: 'my-kilo', kind: 'kilo', name: 'Kilo Gateway', models: [{ name: 'kilo-auto/free' }] },
    ];
    const result = upsertKiloModel(existing, 'anthropic/claude-3.7-sonnet');
    expect(result).not.toBeNull();
    expect(result!.changed).toBe(true);
    expect(result!.ref).toEqual({ providerId: 'my-kilo', model: 'anthropic/claude-3.7-sonnet' });
    expect(result!.providers[0].models.map(m => m.name)).toEqual([
      'kilo-auto/free',
      'anthropic/claude-3.7-sonnet',
    ]);
  });

  it('does not duplicate an already registered model', () => {
    const existing: ProviderConfig[] = [
      {
        id: 'my-kilo',
        kind: 'kilo',
        name: 'Kilo Gateway',
        models: [{ name: 'kilo-auto/free' }, { name: 'google/gemini-2.5-flash' }],
      },
    ];
    const result = upsertKiloModel(existing, 'google/gemini-2.5-flash');
    expect(result).not.toBeNull();
    expect(result!.changed).toBe(false);
    expect(result!.ref).toEqual({ providerId: 'my-kilo', model: 'google/gemini-2.5-flash' });
    expect(result!.providers[0].models).toHaveLength(2);
  });

  it('trims surrounding whitespace and returns null for blank input', () => {
    expect(upsertKiloModel([], '   ')).toBeNull();
    expect(upsertKiloModel([], '')).toBeNull();
    const result = upsertKiloModel([], '  deepseek/deepseek-r1  ');
    expect(result?.ref).toEqual({ providerId: DEFAULT_KILO_PROVIDER.id, model: 'deepseek/deepseek-r1' });
  });
});

describe('selectKiloModel', () => {
  it('registers an unregistered Kilo model and updates settings.defaultModel', async () => {
    const providersStore = createMemoryStore<ProviderConfig[]>([
      { id: 'kilo-1', kind: 'kilo', name: 'Kilo Gateway', models: [{ name: 'kilo-auto/free' }] },
    ]);
    const settingsStore = createMemoryStore<Settings>({ ...DEFAULT_SETTINGS });

    const ref = await selectKiloModel('  openai/gpt-4.1-mini  ', { providersStore, settingsStore });

    expect(ref).toEqual({ providerId: 'kilo-1', model: 'openai/gpt-4.1-mini' });
    expect(providersStore.getValue()[0].models.map(m => m.name)).toEqual([
      'kilo-auto/free',
      'openai/gpt-4.1-mini',
    ]);
    expect(settingsStore.getValue().defaultModel).toEqual({ providerId: 'kilo-1', model: 'openai/gpt-4.1-mini' });
  });

  it('auto-creates the Kilo provider when none exists and sets defaultModel', async () => {
    const providersStore = createMemoryStore<ProviderConfig[]>([]);
    const settingsStore = createMemoryStore<Settings>({ ...DEFAULT_SETTINGS });

    const ref = await selectKiloModel('mistralai/devstral', { providersStore, settingsStore });

    expect(ref).toEqual({ providerId: DEFAULT_KILO_PROVIDER.id, model: 'mistralai/devstral' });
    expect(providersStore.getValue()).toHaveLength(1);
    expect(providersStore.getValue()[0].kind).toBe('kilo');
    expect(providersStore.getValue()[0].models.map(m => m.name)).toEqual([
      'kilo-auto/free',
      'mistralai/devstral',
    ]);
    expect(settingsStore.getValue().defaultModel).toEqual({
      providerId: DEFAULT_KILO_PROVIDER.id,
      model: 'mistralai/devstral',
    });
  });

  it('does not add duplicate entries when selecting an existing Kilo model', async () => {
    const providersStore = createMemoryStore<ProviderConfig[]>([
      {
        id: 'kilo-1',
        kind: 'kilo',
        name: 'Kilo Gateway',
        models: [{ name: 'kilo-auto/free' }, { name: 'openai/gpt-4o-mini' }],
      },
    ]);
    const settingsStore = createMemoryStore<Settings>({ ...DEFAULT_SETTINGS });

    const ref = await selectKiloModel('openai/gpt-4o-mini', { providersStore, settingsStore });

    expect(ref).toEqual({ providerId: 'kilo-1', model: 'openai/gpt-4o-mini' });
    expect(providersStore.getValue()[0].models).toHaveLength(2);
    expect(settingsStore.getValue().defaultModel).toEqual({ providerId: 'kilo-1', model: 'openai/gpt-4o-mini' });
  });

  it('returns null and leaves storage untouched for empty or whitespace-only input', async () => {
    const providersStore = createMemoryStore<ProviderConfig[]>([]);
    const settingsStore = createMemoryStore<Settings>({ ...DEFAULT_SETTINGS });

    const ref = await selectKiloModel('   \t\n ', { providersStore, settingsStore });

    expect(ref).toBeNull();
    expect(providersStore.getValue()).toEqual([]);
    expect(settingsStore.getValue().defaultModel).toBeNull();
  });
});

describe('ModelSwitcher search filters', () => {
  it('filters configured models by model name or provider name case-insensitively', () => {
    const items = [
      { ref: { providerId: 'p1', model: 'gpt-4o' }, modelName: 'gpt-4o', providerName: 'OpenAI' },
      { ref: { providerId: 'p2', model: 'claude-3.7' }, modelName: 'claude-3.7', providerName: 'Anthropic' },
    ];
    expect(filterConfiguredModels(items, '')).toHaveLength(2);
    expect(filterConfiguredModels(items, 'ANTHROPIC').map(i => i.modelName)).toEqual(['claude-3.7']);
    expect(filterConfiguredModels(items, '4O').map(i => i.modelName)).toEqual(['gpt-4o']);
    expect(filterConfiguredModels(items, 'gemini')).toEqual([]);
  });

  it('filters Kilo Gateway models by model ID or provider name', () => {
    const names = ['kilo-auto/free', 'openai/gpt-4o-mini', 'google/gemini-2.5-flash'];
    expect(filterKiloModels(names, 'gemini')).toEqual(['google/gemini-2.5-flash']);
    expect(filterKiloModels(names, 'kilo gateway')).toEqual(names);
    expect(filterKiloModels(names, 'missing')).toEqual([]);
  });
});
