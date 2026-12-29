import type { GameId } from '../lib/games';
import { closeAudio } from './sfx';
import { consoleState as sys } from './state.svelte';

export interface Launch {
  /** The save to load as soon as the game is up, instead of stopping at its main menu. */
  slot?: number;
  /** The slot was offered as the latest save there is, not chosen by its number. */
  latest?: boolean;
  /** The console's screen to come back to, where that is not the game's own. */
  from?: string;
}

/** Leaves the console for the player page. */
export async function launchGame(game: GameId, { slot, latest = false, from }: Launch = {}): Promise<void> {
  // Where saves are kept in sync, a later one may be about to come in from another device.
  const start = await sys.beforeLaunch(game, slot, latest);
  if (!start) return;
  // The game needs the sound card to itself.
  await closeAudio();
  const query = new URLSearchParams({ game });
  if (start.slot !== undefined) query.set('slot', String(start.slot));
  if (from !== undefined) query.set('from', from);
  location.href = `${import.meta.env.BASE_URL}play.html?${query.toString().replace(/%2F/g, '/')}`;
}

/** Leaves the console for the Van Buren tech demo's own player page. */
export async function launchDemo(): Promise<void> {
  await closeAudio();
  location.href = `${import.meta.env.BASE_URL}vanburen.html`;
}
