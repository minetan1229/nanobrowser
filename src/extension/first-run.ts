// What a new install starts with: one shortcut, `/summarize`, in the browser's language. It is not pinned, so the
// panel's new-chat page keeps its fixed starters. An update from the old version adds it too, under a fixed id so a
// second run of that update does not add it twice.
import {
  DEFAULT_KILO_MODEL,
  DEFAULT_KILO_PROVIDER,
  providersStorage,
  saveShortcut,
  settingsStorage,
} from '@src/store';
import { setLanguage, t } from '@src/ui/i18n';

export async function addFirstShortcuts(id?: string): Promise<void> {
  await setLanguage('auto');
  await saveShortcut({
    ...(id ? { id } : {}),
    name: 'summarize',
    description: t('panel.starter.summarize'),
    text: t('panel.starter.summarizeText'),
  });
}

/** Seeds Kilo Gateway as the default provider on a fresh install without touching existing providers or models. */
export async function addDefaultProvider(): Promise<void> {
  const existing = await providersStorage.get();
  if (existing.length > 0) return;
  await providersStorage.set([DEFAULT_KILO_PROVIDER]);
  const settings = await settingsStorage.get();
  if (settings.defaultModel === null) {
    await settingsStorage.set({ ...settings, defaultModel: DEFAULT_KILO_MODEL });
  }
}
