import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  closeDb,
  DEFAULT_KILO_MODEL,
  DEFAULT_KILO_PROVIDER,
  listShortcuts,
  providersStorage,
  settingsStorage,
} from '@src/store';
import { addDefaultProvider, addFirstShortcuts } from '../first-run';

function fakeChromeStorage(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial };
  const area = {
    get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.filter(k => k in data).map(k => [k, data[k]]))),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(data, items);
    }),
    onChanged: { addListener: vi.fn() },
  };
  return { data, area };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await closeDb();
  globalThis.indexedDB = new IDBFactory();
});

describe('first run', () => {
  it('adds an unpinned /summarize shortcut', async () => {
    vi.stubGlobal('navigator', { language: 'en-US' });
    await addFirstShortcuts();
    const [only, ...rest] = await listShortcuts();
    expect(rest).toEqual([]);
    expect(only).toMatchObject({
      name: 'summarize',
      description: 'Summarize this page',
      text: 'Summarize this page in a few bullet points.',
      pinned: false,
    });
  });

  it("writes it in the browser's language", async () => {
    vi.stubGlobal('navigator', { language: 'zh-CN' });
    await addFirstShortcuts();
    const [only] = await listShortcuts();
    expect(only).toMatchObject({ description: '总结这个页面', text: '用几个要点总结这个页面。' });
  });

  it('seeds Kilo Gateway as the default provider and model when storage is empty', async () => {
    const { area } = fakeChromeStorage();
    vi.stubGlobal('chrome', { storage: { local: area } });
    await addDefaultProvider();
    expect(await providersStorage.get()).toEqual([DEFAULT_KILO_PROVIDER]);
    expect((await settingsStorage.get()).defaultModel).toEqual(DEFAULT_KILO_MODEL);
  });

  it('does not overwrite existing providers or default model', async () => {
    const existingProvider = { id: 'openai', kind: 'openai', name: 'OpenAI', models: [{ name: 'gpt-5' }] };
    const existingModel = { providerId: 'openai', model: 'gpt-5' };
    const { area } = fakeChromeStorage({
      'nb.providers': [existingProvider],
      'nb.settings': { defaultModel: existingModel },
    });
    vi.stubGlobal('chrome', { storage: { local: area } });
    await addDefaultProvider();
    expect(await providersStorage.get()).toEqual([existingProvider]);
    expect((await settingsStorage.get()).defaultModel).toEqual(existingModel);
  });

  it('keeps an existing defaultModel if already set even when providers list is empty', async () => {
    const existingModel = { providerId: 'other', model: 'm' };
    const { area } = fakeChromeStorage({
      'nb.settings': { defaultModel: existingModel },
    });
    vi.stubGlobal('chrome', { storage: { local: area } });
    await addDefaultProvider();
    expect(await providersStorage.get()).toEqual([DEFAULT_KILO_PROVIDER]);
    expect((await settingsStorage.get()).defaultModel).toEqual(existingModel);
  });
});
