/**
 * Saved games, as the console sees them: slots read out of the overlay.
 *
 * A slot is a folder (data/SAVEGAME/SLOTnn) holding SAVE.DAT plus one file per
 * visited map. What SAVE.DAT says is read by savefile.ts; earlier versions of
 * a slot are kept by storage/history.ts.
 */
import { strFromU8, strToU8, unzipSync, type Zippable } from 'fflate';
import { GAMES, gameDef, type GameId } from './games';
import { openGameData } from './gamedata';
import { sections } from './gamefacts';
import { packZip } from './packing';
import { SAVE_PREFIX, isSaveData, parseCharacter, parseSaveHeader, saveLayoutOf, saveMapFiles, slotOf, slotPrefix, type Character } from './savefile';
import { addonList, addonsMissing, parseSaveMeta, saveMetaPath } from './savemeta';
import { countVersions, eraseSlot, replaceSlot, type VersionCause } from './storage/history';
import { pathKey } from './storage/manifest';
import { isJunk } from './storage/plan';
import { listOverlay, listOverlayKeys, readOverlay, type OverlayChanges, type OverlayEntry } from './storage/overlay';

export { THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH, parseSaveHeader } from './savefile';

export interface SaveSlot {
  /** 1-based slot number. */
  slot: number;
  valid: boolean;
  character: string;
  description: string;
  /** In-game date. */
  gameDate: string;
  /** In-game time of day, "0824". */
  gameClock: string;
  /** Map file the save was made on, without extension. */
  map: string;
  /** The number the game knows that map by, and the level of it the player was on. */
  mapIndex: number;
  elevation: number;
  /** When the save was written (real time), if known. */
  savedAt?: number;
  bytes: number;
  files: number;
  /** Earlier versions of this slot kept in the save history. */
  versions: number;
  /** 224x133 palette indices, when present. */
  thumbnail?: Uint8Array;
  /** The character sheet, as far as the save could be read. */
  sheet: Character | null;
}

async function saveEntries(game: GameId, slot?: number): Promise<OverlayEntry[]> {
  const entries = await listOverlay(game, slot === undefined ? SAVE_PREFIX : slotPrefix(slot));
  return entries.filter((entry) => !entry.deleted && entry.data && slotOf(entry.key) !== null);
}

/** The language the names in a game's saves are in, where the game is there to say it. */
export async function saveLanguage(game: GameId): Promise<string | undefined> {
  return (await openGameData(game).catch(() => null))?.language;
}

/** Every slot that holds something, in slot order. */
export async function listSaves(game: GameId): Promise<SaveSlot[]> {
  const bySlot = new Map<number, OverlayEntry[]>();
  const [entries, versions, language] = await Promise.all([
    saveEntries(game),
    countVersions(game).catch(() => new Map<number, number>()),
    saveLanguage(game),
  ]);
  for (const entry of entries) {
    const slot = slotOf(entry.key)!;
    let list = bySlot.get(slot);
    if (!list) bySlot.set(slot, (list = []));
    list.push(entry);
  }

  const slots: SaveSlot[] = [];
  for (const [slot, entries] of bySlot) {
    const main = entries.find((entry) => isSaveData(entry.key));
    const header = main?.data ? parseSaveHeader(main.data, language) : null;
    slots.push({
      slot,
      valid: header !== null,
      character: header?.character ?? '',
      description: header?.description ?? '',
      gameDate: header?.gameDate ?? '',
      gameClock: header?.gameClock ?? '',
      map: header?.map ?? '',
      mapIndex: header?.mapIndex ?? -1,
      elevation: header?.elevation ?? 0,
      thumbnail: header?.thumbnail,
      sheet: header && main?.data ? parseCharacter(main.data, gameDef(game).engine.id) : null,
      savedAt: main?.mtime,
      bytes: entries.reduce((sum, entry) => sum + (entry.data?.length ?? 0), 0),
      files: entries.length,
      versions: versions.get(slot) ?? 0,
    });
  }
  return slots.sort((a, b) => a.slot - b.slot);
}

/** What the console needs to know about a save without opening its slot. */
export interface SaveBrief {
  slot: number;
  character: string;
  description: string;
  gameDate: string;
  gameClock: string;
  map: string;
  mapIndex: number;
  elevation: number;
  savedAt: number;
  /** The character's level, when the save could be read that far. */
  level?: number;
}

/**
 * Describes every readable save from its SAVE.DAT alone. Unlike listSaves
 * this leaves the map files, most of a save's bulk, on disk. The language
 * matters only to whoever shows the names.
 */
export async function briefSaves(game: GameId, language?: string): Promise<SaveBrief[]> {
  const keys = (await listOverlayKeys(game, SAVE_PREFIX)).filter(isSaveData);
  const briefs: SaveBrief[] = [];
  for (const entry of await Promise.all(keys.map((key) => readOverlay(game, key)))) {
    const header = entry ? parseSaveHeader(entry.data!, language) : null;
    if (!entry || !header) continue;
    const { thumbnail: _thumbnail, ...summary } = header;
    briefs.push({ slot: slotOf(entry.key)!, savedAt: entry.mtime, level: parseCharacter(entry.data!, gameDef(game).engine.id)?.level, ...summary });
  }
  return briefs.sort((a, b) => a.slot - b.slot);
}

const RESUME_KEY = 'overseer-console:resume';

interface ResumeMark {
  slot: number;
  savedAt: number;
  at: number;
}

/**
 * Remembers that the player just put this save in place by hand (a roll
 * back). It then counts as the latest one until the slot is saved again.
 */
export function markForContinue(game: GameId, slot: number, savedAt: number): void {
  try {
    localStorage.setItem(`${RESUME_KEY}:${game}`, JSON.stringify({ slot, savedAt, at: Date.now() } satisfies ResumeMark));
  } catch {
    // Without storage the plain "most recently saved" rule applies.
  }
}

function resumeMark(game: GameId): ResumeMark | null {
  try {
    const mark = JSON.parse(localStorage.getItem(`${RESUME_KEY}:${game}`) ?? 'null') as ResumeMark | null;
    return mark && Number.isFinite(mark.slot) && Number.isFinite(mark.savedAt) && Number.isFinite(mark.at) ? mark : null;
  } catch {
    return null;
  }
}

/** A save together with the moment it became the one to continue from. */
export interface LatestSave extends SaveBrief {
  touchedAt: number;
}

/** The save "continue" picks up: the one most recently saved or put back. */
export function latestOf(game: GameId, saves: SaveBrief[]): LatestSave | null {
  const mark = resumeMark(game);
  let latest: LatestSave | null = null;
  for (const save of saves) {
    const marked = mark && mark.slot === save.slot && mark.savedAt === save.savedAt;
    const touchedAt = marked ? Math.max(save.savedAt, mark.at) : save.savedAt;
    if (!latest || touchedAt > latest.touchedAt) latest = { ...save, touchedAt };
  }
  return latest;
}

/**
 * Erases a slot. Its history keeps what it held, and its earlier versions,
 * for a week: until then the save can be put back. False when nothing of it
 * could be kept.
 */
export function deleteSave(game: GameId, slot: number): Promise<boolean> {
  return eraseSlot(game, slot);
}

/**
 * Carried in the archives the console keeps in the player's cloud: what a
 * zip cannot say precisely. Archives exported by hand do without it.
 */
const ARCHIVE_INFO = 'overseer.json';

interface ArchiveInfo {
  version: 1;
  game: GameId;
  /** When each file was written, by slot number and lower-cased name: "3/save.dat". */
  times: Record<string, number>;
}

/** No set of saved games comes near this; an archive that claims more is not one. */
const MAX_ARCHIVE_BYTES = 512 << 20;

function zipEntries(game: GameId, entries: OverlayEntry[], withTimes = false): Promise<Uint8Array> {
  const files: Zippable = {};
  const info: ArchiveInfo = { version: 1, game, times: {} };
  for (const entry of entries) {
    // "data/SAVEGAME/SLOT01/SAVE.DAT" -> "SAVEGAME/SLOT01/SAVE.DAT"
    const inside = entry.path.replace(/\\/g, '/').split('/').slice(1).join('/');
    // Fallout 2 compresses a save's maps itself. Doing it again takes ten times as long and gains nothing.
    const packed = entry.data![0] === 0x1f && entry.data![1] === 0x8b;
    files[inside] = [entry.data!, { mtime: entry.mtime, level: packed ? 0 : 6 }];
    info.times[`${slotOf(entry.key)}/${entry.key.replace(/^data\/savegame\/slot\d+\//, '')}`] = entry.mtime;
  }
  files['README.txt'] = strToU8(
    `Saved games exported from Overseer Console (${gameDef(game).title}).\r\n` +
      'To use them in a desktop install, copy the SLOTnn folders into the game\'s data\\SAVEGAME folder.\r\n',
  );
  if (withTimes) files[ARCHIVE_INFO] = strToU8(JSON.stringify(info));
  return packZip(files);
}

/**
 * Packs saves into a zip laid out like the game's own SAVEGAME folder, so the
 * archive can be unpacked straight into a desktop install (data/SAVEGAME).
 */
export async function exportSaves(game: GameId, slot?: number): Promise<Blob> {
  const zipped = await zipEntries(game, await saveEntries(game, slot));
  return new Blob([zipped.buffer as ArrayBuffer], { type: 'application/zip' });
}

/**
 * One slot as an archive that also records when each of its files was
 * written, with the moment of the save itself. Null when the slot holds no
 * readable save.
 */
export async function packSlot(game: GameId, slot: number): Promise<{ data: Uint8Array; savedAt: number } | null> {
  const entries = await saveEntries(game, slot);
  const main = entries.find((entry) => isSaveData(entry.key));
  if (!main || !parseSaveHeader(main.data!)) return null;
  return { data: await zipEntries(game, entries, true), savedAt: main.mtime };
}

export interface SaveImport {
  /** Slots found in the archive. */
  slots: number[];
  /** Those that would replace a slot that already exists. */
  conflicts: number[];
  /** What the console found that may keep a save from playing as it was made: one sentence each. */
  warnings: string[];
  commit(): Promise<void>;
}

export interface ArchiveOptions {
  /** Take this slot and ignore whatever else the archive holds. */
  only?: number;
  /**
   * Keep the times the saves were written at, instead of counting them as
   * saved now. `writtenAt` stands in where the archive does not say.
   */
  keepTimes?: boolean;
  writtenAt?: number;
  /** Why a slot's previous contents went into its history. */
  cause?: VersionCause;
  /**
   * Leave out what takes reading the game's own files (whether it has the
   * map a save was made on): for saves fetched back from the player's cloud,
   * which this console made.
   */
  quick?: boolean;
}

function readInfo(data: Uint8Array | undefined): Record<string, number> {
  if (!data) return {};
  try {
    const info = JSON.parse(strFromU8(data)) as Partial<ArchiveInfo>;
    return info.times && typeof info.times === 'object' ? info.times : {};
  } catch {
    return {};
  }
}

/**
 * The maps a game has, by file name without its extension, lower case: as
 * Fallout 2's engine lists them (data/maps.txt), or, for Fallout's, the map
 * files themselves. Null when the game's files cannot say, which is then not
 * held against a save.
 */
async function knownMaps(game: GameId): Promise<Set<string> | null> {
  const data = await openGameData(game).catch(() => null);
  if (!data) return null;
  const list = await data.read('data/maps.txt').catch(() => null);
  if (list) {
    const names = new Set<string>();
    for (const section of sections(list).values()) {
      const name = section.get('map_name')?.trim().toLowerCase().replace(/\.map$/, '');
      if (name) names.add(name);
    }
    return names.size ? names : null;
  }
  return null;
}

/**
 * Reads a zip of saves. Accepts the console's own exports as well as a
 * zipped SAVEGAME folder or bare SLOTnn folders from a desktop install.
 */
export async function readSaveArchive(game: GameId, archive: Blob, options: ArchiveOptions = {}): Promise<SaveImport> {
  let unzipped: Record<string, Uint8Array>;
  let claimed = 0;
  try {
    unzipped = unzipSync(new Uint8Array(await archive.arrayBuffer()), {
      filter: (file) => (claimed += file.originalSize) <= MAX_ARCHIVE_BYTES,
    });
  } catch {
    throw new Error('That file is not a zip archive.');
  }
  if (claimed > MAX_ARCHIVE_BYTES) throw new Error('That archive is far too large to be saved games.');

  const now = Date.now();
  const times = options.keepTimes ? readInfo(unzipped[ARCHIVE_INFO]) : {};
  const puts: OverlayChanges['puts'] = [];
  const slots = new Set<number>();
  for (const [name, data] of Object.entries(unzipped)) {
    if (name.endsWith('/')) continue;
    const parts = name.replace(/\\/g, '/').split('/');
    // What a Mac or Windows leaves in a zipped folder is no part of a save.
    const file = parts.at(-1)!.toLowerCase();
    if (isJunk(file) || file.startsWith('._') || parts.some((part) => part.toLowerCase() === '__macosx')) continue;
    const at = parts.findIndex((part) => /^slot\d+$/i.test(part));
    if (at < 0 || at === parts.length - 1) continue;
    const slot = Number(parts[at]!.slice(4));
    if (!Number.isInteger(slot) || slot < 1 || slot > 999) continue;
    if (options.only !== undefined && slot !== options.only) continue;
    // What follows becomes a path in the game's folder: it must stay inside the slot.
    const inside = parts.slice(at + 1);
    if (inside.some((part) => part === '' || part === '.' || part === '..')) {
      throw new Error(`That archive holds a file name the console does not accept (${name}).`);
    }
    const path = `data/SAVEGAME/SLOT${String(slot).padStart(2, '0')}/${inside.join('/')}`;
    const written = times[`${slot}/${inside.join('/').toLowerCase()}`];
    const mtime = Number.isFinite(written) && written! > 0 ? written! : options.keepTimes ? (options.writtenAt ?? now) : now;
    puts.push({ key: pathKey(path), path, mtime, data });
    slots.add(slot);
  }
  if (!slots.size) {
    throw new Error(
      options.only === undefined
        ? 'No saved games in that archive (expected SLOT01, SLOT02... folders).'
        : `That archive does not hold SLOT${String(options.only).padStart(2, '0')}.`,
    );
  }

  // A slot is only worth importing with its SAVE.DAT, and of the right game.
  const def = gameDef(game);
  const engine = def.engine.id;
  const warnings: string[] = [];
  let known: Set<string> | null | undefined;
  for (const slot of [...slots].sort((a, b) => a - b)) {
    const name = `SLOT${String(slot).padStart(2, '0')}`;
    const prefix = slotPrefix(slot);
    const main = puts.find((put) => put.key === `${prefix}save.dat`);
    const header = main ? parseSaveHeader(main.data) : null;
    if (!main || !header) {
      throw new Error(`${name} in that archive has no readable SAVE.DAT.`);
    }
    // Saved by the other engine. A save that does not say is let through.
    const layout = saveLayoutOf(main.data);
    if (layout && layout !== engine) {
      const on = def.mod ? ` (played on ${gameDef(engine).title})` : '';
      throw new Error(`${name} in that archive is a save of ${gameDef(layout).title}. ${def.title}${on} cannot load it.`);
    }

    // Every place the save says the player has been comes as a file of its own, the one it was made on first of all.
    const files = new Set(puts.filter((put) => put.key.startsWith(prefix)).map((put) => put.key.slice(prefix.length)));
    // (Where the console cannot read that far, it says nothing: what it cannot be sure of, it does not hold against a save.)
    const maps = saveMapFiles(main.data, layout ?? engine);
    if (maps) {
      // The engines copy each of them back when they load the save, and give up at the first that is not there.
      const missing = maps.filter((map) => !files.has(map.toLowerCase()));
      if (missing.length) {
        const named = missing.slice(0, 3).map((map) => map.toUpperCase()).join(', ') + (missing.length > 3 ? ` and ${missing.length - 3} more` : '');
        throw new Error(`${name} in that archive lacks ${missing.length === 1 ? 'a map file' : `${missing.length} of the ${maps.length} map files`} its SAVE.DAT names (${named}). The game cannot load it without ${missing.length === 1 ? 'it' : 'them'}.`);
      }
    }

    // What the console wrote beside it, where it came from a console.
    const meta = parseSaveMeta(puts.find((put) => put.key === saveMetaPath(slot).key)?.data);
    if (meta && meta.game !== game) {
      warnings.push(`${name} was saved in ${GAMES[meta.game]?.title ?? meta.game}, not in ${def.title}.`);
    }
    const off = addonsMissing(meta, game);
    if (off.length) {
      warnings.push(`${name} was made with ${addonList(off)} on, which ${off.length > 1 ? 'are' : 'is'} not on for ${def.title}. The console offers to switch ${off.length > 1 ? 'them' : 'it'} on when the save is played.`);
    }

    // A save made in another game or mod is on a map this one does not have.
    if (!options.quick && header.map) {
      known ??= await knownMaps(game);
      if (known && !known.has(header.map.toLowerCase())) {
        warnings.push(`${name} was saved on the map ${header.map.toUpperCase()}, which ${def.title} does not have: it looks like a save of another game or mod, and will not load.`);
      }
    }
  }

  const existing = new Set((await listSaves(game)).map((save) => save.slot));
  const found = [...slots].sort((a, b) => a - b);
  return {
    slots: found,
    conflicts: found.filter((slot) => existing.has(slot)),
    warnings,
    async commit() {
      // What a slot held before goes into its history, not into the void.
      for (const slot of found) {
        const prefix = slotPrefix(slot);
        await replaceSlot(game, slot, puts.filter((put) => put.key.startsWith(prefix)), options.cause ?? 'import');
      }
    },
  };
}
