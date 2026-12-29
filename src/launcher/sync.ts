/** What the console's screens say about saves kept in sync with the cloud. */
import { consoleState as sys } from './state.svelte';
import type { MenuItem } from './types';

/** How the saves stand with the cloud, in a word or two. Null where the console does not see to it. */
export function syncState(): { word: string; tone?: 'amber' } | null {
  if (!sys.settings.cloudSync) return null;
  // Only a link that the cloud has ended leaves the setting on: unlinking switches it off.
  if (!sys.cloud.linked) return { word: 'LINK ENDED', tone: 'amber' };
  if (sys.sync.busy) return { word: 'SYNCING' };
  if (sys.choices) return { word: `${sys.choices} TO CHOOSE`, tone: 'amber' };
  if (sys.sync.error) return { word: 'NOT REACHED', tone: 'amber' };
  return { word: sys.sync.at ? 'IN SYNC' : '...' };
}

/** The entry on a cloud's own screen that has the saves kept in sync. */
export function syncItem(): MenuItem {
  const { cloudSync } = sys.settings;
  const flip = () => sys.setCloudSync(!cloudSync);
  return {
    key: 's',
    label: 'Keep saves in sync',
    state: cloudSync ? 'ON' : 'OFF',
    icon: 'update',
    note: cloudSync
      ? `Each save goes to your ${sys.cloud.name} as the game makes it, and those of your other devices come here. A slot saved on two devices is left as it is until you choose.`
      : `Sends each save to your ${sys.cloud.name} as the game makes it, and brings those of your other devices here. Switch it on on every device you play on.`,
    action: flip,
    adjust: flip,
  };
}
