/**
 * Saved games in the player's cloud.
 *
 * Each slot is one zip, <saves folder>/<game>/SLOTnn.zip, the same archive
 * the console exports: it can be unpacked into a desktop install as it is.
 * One file per slot means a save arrives whole or not at all.
 *
 * The player uploads and fetches, or has the console do it by itself (see
 * sync.ts). Either way a save only ever replaces an older one, and what it
 * replaces in this browser goes into the slot's history.
 */
import { unzipSync } from 'fflate';
import { gameDef, type GameId } from '../games';
import { isSaveData, slotPrefix } from '../savefile';
import { briefSaves, packSlot, readSaveArchive } from '../saves';
import { restoreVersion } from '../storage/history';
import { activeCloud, requireCloud } from './clouds';
import { CloudError } from './errors';
import type { Cloud, CloudFile, SyncedSave } from './provider';

/** A save zip larger than this is not a save. */
const MAX_SAVE_BYTES = 256 << 20;

/** A zip in the cloud that does not hold the save its name says. */
export class UnusableSaveError extends Error {
  override name = 'UnusableSaveError';
}

/** The slot to send holds nothing to send: erased since it was looked at. */
export class EmptySlotError extends Error {
  override name = 'EmptySlotError';
}

export interface CloudSave {
  slot: number;
  /** The zip, by an address that survives renaming. */
  file: string;
  rev: string;
  /** When the save was written, as its uploader said (Dropbox keeps whole seconds). */
  savedAt: number;
  bytes: number;
}

export interface LocalSave {
  slot: number;
  savedAt: number;
}

/**
 * How a slot here stands against the same slot in the cloud. "Newer" is the
 * side that changed since the two last matched; when that is unknown or both
 * did, the one saved later.
 */
export type Standing = 'same' | 'newer-here' | 'newer-there' | 'only-here' | 'only-there';

export interface SlotStanding {
  slot: number;
  standing: Standing;
  here?: LocalSave;
  there?: CloudSave;
  /** Both sides hold a save, and neither is the one they last shared, if they ever shared one: only the clocks tell them apart. */
  both?: true;
  /**
   * Erased on the side that lacks it, and nothing new since on the other:
   * here, by the player; or in the cloud, where the save both held is gone.
   */
  erased?: true;
}

/** The folder a game's saves are kept in. */
export function cloudSavesFolder(game: GameId, cloud: Cloud = requireCloud()): string {
  // Dropbox will not have some characters in a name, and a mod's may hold any.
  const name = gameDef(game).title.replace(/[\\/:*?"<>|]/g, '-').trim() || game;
  return `${cloud.folders().savesFolder}/${name}`;
}

function zipName(slot: number): string {
  return `SLOT${String(slot).padStart(2, '0')}.zip`;
}

/** The files in a folder of the cloud's. None when it is not there yet. */
async function filesIn(folder: string, cloud: Cloud, recursive = false): Promise<CloudFile[]> {
  try {
    return await cloud.listFiles(folder, recursive);
  } catch (err) {
    if (err instanceof CloudError && err.notFound) return [];
    throw err;
  }
}

/** The saves among the files of a game's folder. */
function savesAmong(files: CloudFile[]): CloudSave[] {
  const saves: CloudSave[] = [];
  for (const file of files) {
    const match = /^slot(\d{1,3})\.zip$/i.exec(file.name);
    const slot = match ? Number(match[1]) : 0;
    if (slot < 1) continue;
    saves.push({ slot, file: file.id, rev: file.rev, savedAt: file.modified, bytes: file.size });
  }
  return saves.sort((a, b) => a.slot - b.slot);
}

/** The saves the cloud holds for a game. */
export async function listCloudSaves(game: GameId, cloud: Cloud = requireCloud()): Promise<CloudSave[]> {
  return savesAmong(await filesIn(cloudSavesFolder(game, cloud), cloud));
}

/** The same for several games, asking the cloud once where that can be done. */
async function listAllCloudSaves(games: readonly GameId[], cloud: Cloud): Promise<Map<GameId, CloudSave[]>> {
  const { savesFolder } = cloud.folders();
  // Kept at the very top of the console's folder, the saves lie among the games: thousands of files.
  if (!savesFolder) return new Map(await Promise.all(games.map(async (game) => [game, await listCloudSaves(game, cloud)] as const)));
  const byFolder = new Map<string, CloudFile[]>();
  for (const file of await filesIn(savesFolder, cloud, true)) {
    const folder = file.path.slice(0, file.path.lastIndexOf('/')).toLowerCase();
    const files = byFolder.get(folder);
    if (files) files.push(file);
    else byFolder.set(folder, [file]);
  }
  return new Map(games.map((game) => [game, savesAmong(byFolder.get(cloudSavesFolder(game, cloud).toLowerCase()) ?? [])]));
}

function seconds(timestamp: number): number {
  return Math.floor(timestamp / 1000);
}

/**
 * What a slot last held on both sides. Where the save sent last did arrive,
 * though the page that sent it never heard, that is the one.
 */
function lastShared(synced: SyncedSave | undefined, theirs: CloudSave | undefined): Pick<SyncedSave, 'rev' | 'savedAt'> | null {
  if (theirs && synced?.sending !== undefined && seconds(synced.sending) === seconds(theirs.savedAt)) return { rev: theirs.rev, savedAt: synced.sending };
  return synced?.rev ? synced : null;
}

/** Works out, slot by slot, which side holds the save to keep. */
export function compareSaves(here: LocalSave[], there: CloudSave[], synced: Record<string, SyncedSave>): SlotStanding[] {
  const local = new Map(here.map((save) => [save.slot, save]));
  const cloud = new Map(there.map((save) => [save.slot, save]));
  const standings: SlotStanding[] = [];
  for (const slot of [...new Set([...local.keys(), ...cloud.keys()])].sort((a, b) => a - b)) {
    const mine = local.get(slot);
    const theirs = cloud.get(slot);
    // Against the state both sides last shared, clocks do not matter.
    const last = lastShared(synced[slot], theirs);
    const unchangedHere = last !== null && last.savedAt === mine?.savedAt;
    const unchangedThere = last !== null && last.rev === theirs?.rev;
    const item: SlotStanding = { slot, standing: 'same', here: mine, there: theirs };
    if (!mine) {
      item.standing = 'only-there';
      if (unchangedThere && synced[slot]?.erased) item.erased = true;
    } else if (!theirs) {
      item.standing = 'only-here';
      if (unchangedHere) item.erased = true;
    } else if (unchangedHere !== unchangedThere) {
      item.standing = unchangedHere ? 'newer-there' : 'newer-here';
    } else if (!unchangedHere && seconds(mine.savedAt) !== seconds(theirs.savedAt)) {
      item.standing = mine.savedAt > theirs.savedAt ? 'newer-here' : 'newer-there';
      item.both = true;
    }
    standings.push(item);
  }
  return standings;
}

/** Looks at this browser and at the cloud, and compares. */
export async function surveySaves(game: GameId, cloud: Cloud = requireCloud()): Promise<SlotStanding[]> {
  const [here, there] = await Promise.all([briefSaves(game), listCloudSaves(game, cloud)]);
  return compareSaves(here, there, cloud.loadSynced(game));
}

/** The same for several games at once. */
export async function surveyGames(games: readonly GameId[], cloud: Cloud = requireCloud()): Promise<Map<GameId, SlotStanding[]>> {
  const [here, there] = await Promise.all([Promise.all(games.map((game) => briefSaves(game))), listAllCloudSaves(games, cloud)]);
  return new Map(games.map((game, index) => [game, compareSaves(here[index]!, there.get(game) ?? [], cloud.loadSynced(game))]));
}

/** Whether a slot was ever uploaded from, or fetched into, this browser. */
export function isSynced(game: GameId, slot: number, cloud: Cloud | null = activeCloud()): boolean {
  return !!cloud?.loadSynced(game)[slot]?.rev;
}

/** Notes that a slot holds the same save on both sides. */
export function noteSame(game: GameId, { slot, here, there }: SlotStanding, cloud: Cloud): void {
  if (!here || !there) return;
  const last = cloud.loadSynced(game)[slot];
  if (last?.rev === there.rev && last.savedAt === here.savedAt && last.sending === undefined && !last.erased) return;
  cloud.storeSynced(game, slot, { rev: there.rev, savedAt: here.savedAt });
}

/**
 * Uploads a slot. The cloud refuses (a CloudError with `conflict`) when the
 * zip there is no longer the one that was compared against.
 */
export async function sendSave(game: GameId, { slot, there }: SlotStanding, cloud: Cloud = requireCloud()): Promise<void> {
  const packed = await packSlot(game, slot);
  if (!packed) throw new EmptySlotError(`SLOT${String(slot).padStart(2, '0')} holds no readable save.`);
  const last = cloud.loadSynced(game)[slot];
  // Should this page be closed before the cloud has answered, what arrived is still known for this browser's own.
  cloud.storeSynced(game, slot, { rev: last?.rev ?? '', savedAt: last?.savedAt ?? 0, sending: packed.savedAt });
  let stored: CloudFile;
  try {
    stored = await cloud.upload(`${cloudSavesFolder(game, cloud)}/${zipName(slot)}`, packed.data, {
      replaces: there?.rev ?? null,
      modified: packed.savedAt,
    });
  } catch (err) {
    // Refused, so it is not there. After any other failure nobody can say.
    if (err instanceof CloudError && err.conflict) cloud.storeSynced(game, slot, last ?? null);
    throw err;
  }
  cloud.storeSynced(game, slot, { rev: stored.rev, savedAt: packed.savedAt });
}

/** Reads a slot's zip out of the cloud. */
async function readZip(slot: number, there: CloudSave, cloud: Cloud): Promise<ArrayBuffer> {
  if (there.bytes > MAX_SAVE_BYTES) throw new UnusableSaveError(`${zipName(slot)} in ${cloud.name} is far too large to be a saved game.`);
  return cloud.download(there.file);
}

/**
 * Fetches a slot and puts it in place. What the slot held goes into its
 * history. The zip is checked before anything here is touched.
 */
export async function fetchSave(game: GameId, { slot, there }: SlotStanding, cloud: Cloud = requireCloud()): Promise<void> {
  if (!there) return;
  const data = await readZip(slot, there, cloud);
  let archive;
  try {
    archive = await readSaveArchive(game, new Blob([data]), { only: slot, keepTimes: true, writtenAt: there.savedAt, cause: cloud.cause, quick: true });
  } catch (err) {
    throw new UnusableSaveError(`${zipName(slot)} in ${cloud.name} could not be used. ${err instanceof Error ? err.message : String(err)}`);
  }
  await archive.commit();
  const fetched = (await briefSaves(game)).find((save) => save.slot === slot);
  if (fetched) cloud.storeSynced(game, slot, { rev: there.rev, savedAt: fetched.savedAt });
}

/** The SAVE.DAT of a slot in the cloud, to show what is there. Null when its zip holds none. Nothing here changes. */
export async function readCloudSave({ slot, there }: SlotStanding, cloud: Cloud = requireCloud()): Promise<Uint8Array | null> {
  if (!there) return null;
  const data = new Uint8Array(await readZip(slot, there, cloud));
  const wanted = (name: string) => {
    const key = `data/savegame/${name.replace(/\\/g, '/').toLowerCase().split('/').slice(-2).join('/')}`;
    return isSaveData(key) && key.startsWith(slotPrefix(slot));
  };
  try {
    return Object.values(unzipSync(data, { filter: (file) => wanted(file.name) && file.originalSize < MAX_SAVE_BYTES }))[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Of a slot saved on both sides, the save here is the one to keep. The other
 * is fetched all the same, into the slot's history, so that neither is lost;
 * then the one here takes its place in the cloud.
 */
export async function keepSave(game: GameId, item: SlotStanding, cloud: Cloud = requireCloud()): Promise<void> {
  try {
    if (item.here && item.there) {
      await fetchSave(game, item, cloud);
      await restoreVersion(game, item.slot, item.here.savedAt, 'passed');
    }
  } catch (err) {
    // What is no save is not worth keeping. The slot was not touched for it.
    if (!(err instanceof UnusableSaveError)) throw err;
  }
  await sendSave(game, item, cloud);
}

/**
 * After a slot was erased here: erases its zip in the cloud as well, provided
 * that is still the save this browser last synced. A save another device put
 * there since is left alone. 'unknown': this browser never shared the slot.
 */
export async function eraseCloudSave(game: GameId, slot: number, cloud: Cloud = requireCloud()): Promise<'erased' | 'kept' | 'unknown'> {
  const last = cloud.loadSynced(game)[slot];
  if (!last?.rev) {
    cloud.storeSynced(game, slot, null);
    return 'unknown';
  }
  // Should the cloud be out of reach, it is known that this one was not lost here but erased.
  cloud.storeSynced(game, slot, { ...last, erased: true });
  let done: 'erased' | 'kept' = 'erased';
  try {
    await cloud.remove(`${cloudSavesFolder(game, cloud)}/${zipName(slot)}`, last.rev);
  } catch (err) {
    if (!(err instanceof CloudError)) throw err;
    if (!err.notFound) {
      // Any other refusal of this request: the zip there is not the one we knew.
      if (err.status !== 409) throw err;
      done = 'kept';
    }
  }
  cloud.storeSynced(game, slot, null);
  return done;
}
