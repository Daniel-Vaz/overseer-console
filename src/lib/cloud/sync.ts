/**
 * Saves kept in sync with the player's cloud, without asking each time: what
 * is saved here goes there, and what was saved on another device comes here.
 * Off until the player switches it on.
 *
 * What it does unasked cannot cost a save:
 *   - a save takes the place only of the one both sides last held;
 *   - what a save from the cloud replaces here goes into the slot's history;
 *   - a slot saved on both sides since is left as it is on both, for the
 *     player to choose;
 *   - nothing is erased for being missing on the other side. A browser short
 *     of room can lose its saves and still remember having sent them: those
 *     come back.
 */
import type { GameId } from '../games';
import { briefSaves } from '../saves';
import { requireCloud } from './clouds';
import { CloudError } from './errors';
import type { Cloud } from './provider';
import {
  EmptySlotError,
  UnusableSaveError,
  eraseCloudSave,
  fetchSave,
  keepSave,
  noteSame,
  sendSave,
  surveyGames,
  surveySaves,
  type SlotStanding,
} from './saves';

/** What is to be done about a slot. 'ask': only the player can say. */
export type Move = 'send' | 'fetch' | 'erase' | 'ask';

export function moveFor({ standing, both, erased }: SlotStanding): Move | null {
  if (both) return 'ask';
  switch (standing) {
    case 'newer-here':
      return 'send';
    case 'newer-there':
      return 'fetch';
    case 'only-here':
      // Erased in the cloud, from another device or by hand: it stays here, and goes there again once it is saved again.
      return erased ? null : 'send';
    case 'only-there':
      return erased ? 'erase' : 'fetch';
    case 'same':
      return null;
  }
}

/** How a game's saves stand once they were seen to. */
export interface GameSync {
  /** The slots sent to the cloud, and those fetched from it. */
  sent: number[];
  fetched: number[];
  /** Slots saved on both sides since they last matched. */
  asks: SlotStanding[];
  /** What was wrong with zips in the cloud that are no saves. */
  problems: string[];
  /** The cloud holds every save that is here. */
  complete: boolean;
}

export interface SyncHooks {
  /** A save is about to move: the nth of so many. */
  moving?(move: 'send' | 'fetch', game: GameId, slot: number, nth: number, of: number): void;
  /** A save from the cloud has taken its slot. */
  arrived?(game: GameId, slot: number): void;
  /** Whether a game is being played in another tab: its slots are not touched under it. */
  running?(game: GameId): Promise<boolean>;
}

/** How long one tab waits for another that is at the same work, before it goes on regardless. */
const PATIENCE_MS = 20_000;

/** One tab at a time: two at once would send and fetch everything twice. */
async function alone<T>(work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) return work();
  let begun = false;
  try {
    return await navigator.locks.request('overseer-console:sync', { signal: AbortSignal.timeout(PATIENCE_MS) }, () => {
      begun = true;
      return work();
    });
  } catch (err) {
    if (begun) throw err;
    return work();
  }
}

const nothingYet = (): GameSync => ({ sent: [], fetched: [], asks: [], problems: [], complete: true });

/** Does about one slot what is to be done about it, and notes it in `result`. */
async function carryOut(game: GameId, item: SlotStanding, cloud: Cloud, hooks: SyncHooks, result: GameSync): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      switch (moveFor(item)) {
        case 'send':
          await sendSave(game, item, cloud);
          result.sent.push(item.slot);
          break;
        case 'fetch':
          if (await hooks.running?.(game)) return;
          await fetchSave(game, item, cloud);
          result.fetched.push(item.slot);
          hooks.arrived?.(game, item.slot);
          break;
        case 'erase':
          await eraseCloudSave(game, item.slot, cloud);
          break;
        case 'ask':
          result.asks.push(item);
          result.complete = false;
          break;
        default:
          noteSame(game, item, cloud);
          if (item.erased) result.complete = false;
      }
      return;
    } catch (err) {
      if (err instanceof UnusableSaveError) {
        result.problems.push(err.message);
        return;
      }
      // Another device was quicker, or the player has just erased the slot here. What does it hold now?
      const changed = err instanceof EmptySlotError || (err instanceof CloudError && (err.conflict || err.notFound));
      if (!changed || attempt === 3) throw err;
      const now = (await surveySaves(game, cloud)).find((other) => other.slot === item.slot);
      if (!now) return;
      item = now;
    }
  }
}

const savedAt = ({ here, there }: SlotStanding) => Math.max(here?.savedAt ?? 0, there?.savedAt ?? 0);

/** Brings the saves of these games up to date on both sides. */
export function syncGames(games: readonly GameId[], hooks: SyncHooks = {}, cloud: Cloud = requireCloud()): Promise<Map<GameId, GameSync>> {
  return alone(async () => {
    const results = new Map<GameId, GameSync>(games.map((game) => [game, nothingYet()]));
    const work: { game: GameId; item: SlotStanding }[] = [];
    for (const [game, standings] of await surveyGames(games, cloud)) {
      for (const item of standings) work.push({ game, item });
    }
    // The latest save first, whichever way it goes: should the page be left halfway, it is the one that matters.
    work.sort((a, b) => savedAt(b.item) - savedAt(a.item));
    const moves = work.filter(({ item }) => ['send', 'fetch'].includes(moveFor(item) ?? '')).length;
    let nth = 0;
    for (const { game, item } of work) {
      const move = moveFor(item);
      if (move === 'send' || move === 'fetch') hooks.moving?.(move, game, item.slot, ++nth, moves);
      await carryOut(game, item, cloud, hooks, results.get(game)!);
    }
    // The player is asked about them in the order of the list of saves.
    for (const { asks } of results.values()) asks.sort((a, b) => a.slot - b.slot);
    return results;
  });
}

/**
 * Sends one slot, just saved by a game that is running. The cloud is not
 * looked at first: it refuses the save by itself when it holds another than
 * the one last shared, and only then is asked what that is. False when the
 * slot holds saves from two devices now, which the player has to choose from.
 */
export function pushSave(game: GameId, slot: number, cloud: Cloud = requireCloud()): Promise<boolean> {
  return alone(async () => {
    const last = cloud.loadSynced(game)[slot];
    const there = last?.rev ? { slot, file: '', rev: last.rev, savedAt: last.savedAt, bytes: 0 } : undefined;
    const result = nothingYet();
    await carryOut(game, { slot, standing: 'newer-here', there }, cloud, { running: () => Promise.resolve(true) }, result);
    return !result.asks.length;
  });
}

/** The player has chosen which of a slot's two saves it keeps, on both sides. */
export function settle(game: GameId, item: SlotStanding, keep: 'here' | 'there', cloud: Cloud = requireCloud()): Promise<void> {
  return alone(() => (keep === 'here' ? keepSave : fetchSave)(game, item, cloud));
}

/**
 * After a slot was erased here: erases it in the cloud as well. Not before
 * what is under way has ended: the save may be on its way there right now,
 * and would come back from it.
 */
export function eraseEverywhere(game: GameId, slot: number, cloud: Cloud = requireCloud()): ReturnType<typeof eraseCloudSave> {
  return alone(() => eraseCloudSave(game, slot, cloud));
}

/**
 * Sends what a running game saved earlier and nobody sent: its page was
 * left before it could be. Null when there is nothing of the kind, which is
 * known without asking the cloud.
 */
export async function sendRest(game: GameId, cloud: Cloud = requireCloud()): Promise<GameSync | null> {
  const synced = cloud.loadSynced(game);
  if ((await briefSaves(game)).every(({ slot, savedAt }) => synced[slot]?.savedAt === savedAt)) return null;
  return (await syncGames([game], { running: () => Promise.resolve(true) }, cloud)).get(game) ?? null;
}

/** The slots of a game the cloud holds a newer save for, made on another device. */
export async function newerThere(game: GameId, cloud: Cloud = requireCloud()): Promise<number[]> {
  return (await surveySaves(game, cloud)).filter((item) => moveFor(item) === 'fetch').map((item) => item.slot);
}
