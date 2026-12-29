/**
 * The files of an installed game, found the way its engine finds them.
 *
 * An engine looks a file up in a chain: the loose files of the data folder
 * first, then (Fallout 2's engine) its second patch location, the mods, the
 * patch archives and the high resolution patch's archive, and last of all
 * CRITTER.DAT and MASTER.DAT. A mod is read in the folder it is started in,
 * over the game it is played on (see storage/mount.ts), with the chain its
 * settings file is given (see engine/config.ts).
 *
 * gamefacts.ts reads a handful of files; the save editor reads hundreds
 * (every item, every picture), so here each archive's directory is read once
 * and kept.
 */
import { indexDat, readDatEntry, type DatEntry } from './dat';
import { languageOf, namedArchives } from './engine/config';
import { loadAddons } from './addons';
import { gameDef, type GameId } from './games';
import { pathKey } from './storage/manifest';
import { baseFolder, mountGame, openedMods, type Mounted } from './storage/mount';
import { loadInstall, openInstalled, type Install, type SourceBlob } from './storage/opfs';
import { listOverlayKeys, readOverlay } from './storage/overlay';
import { ENGLISH } from './words';

export interface GameData {
  game: GameId;
  /** What the files are read from, as one key: when it changes, so may the files (see gameDataKey). */
  key: string;
  /** The language the game is played in: the folder of text/ its engine looks in (see words.ts). */
  language: string;
  /** A game file by its path inside the data folder ("text/english/game/perk.msg"), or null. */
  read(path: string): Promise<Uint8Array | null>;
  /** A file the engine opens by plain path from the game folder ("config/perks.ini"), or null. */
  plain(path: string): Promise<Uint8Array | null>;
}

interface Archive {
  source: SourceBlob;
  index: Promise<Map<string, DatEntry>> | null;
}

const SAVES = 'data/savegame/';
const MODS_ORDER = 'mods/mods_order.txt';

const bytesOf = async (source: SourceBlob): Promise<Uint8Array> => new Uint8Array(await source.arrayBuffer());

/** A file of the folder a game is started in, wherever it is stored. */
type Opener = (path: string) => Promise<SourceBlob | null>;

/** The archives of the chain, highest first, as the engine would open them. `order` is the load order of its mods. */
async function chain(
  game: GameId,
  mounted: Mounted,
  open: Opener,
  plain: (path: string) => Promise<Uint8Array | null>,
  installConfig: string | undefined,
  order: string | undefined,
): Promise<SourceBlob[]> {
  const def = gameDef(game);
  const has = (path: string) => mounted.files.has(pathKey(path));
  const names: string[] = [];
  if (def.engine.id === 'fo1') {
    names.push('master.dat', 'critter.dat');
  } else {
    // What the settings file names in place of the engine's own: a mod's second patch location, an archive
    // made of its data folder or one of its own, and the high resolution patch's art.
    const highRes = await plain('f2_res.ini');
    const named = namedArchives(mounted, installConfig, highRes ? new TextDecoder('latin1').decode(highRes) : undefined);
    if (named.patches && has(named.patches)) names.push(named.patches);
    // Mods are opened in the order their list gives, each above the one before. The list may have been
    // changed by the player under the mod's Components, and the add-ons laid over the game add to it.
    for (const mod of openedMods(mounted, order).reverse()) {
      if (has(`mods/${mod}`)) names.push(`mods/${mod}`);
    }
    // The patch archives, numbered from 000 for as long as there is a next one, the last above the rest.
    const patches: string[] = [];
    for (let index = 0; index < 1000 && has(`patch${String(index).padStart(3, '0')}.dat`); index++) patches.push(`patch${String(index).padStart(3, '0')}.dat`);
    names.push(...patches.reverse());
    const art = named.art ?? 'f2_res.dat';
    if (has(art)) names.push(art);
    const folder = mounted.mod?.layout === 'nested' ? `${baseFolder(mounted.mod.record.base)}/` : '';
    names.push(`${folder}critter.dat`, `${folder}master.dat`);
  }
  const sources: SourceBlob[] = [];
  for (const name of names) {
    const source = await open(name);
    if (source) sources.push(source);
  }
  return sources;
}

/** What a game's files are read from: its own install, that of the game it is played on (for a mod), and its add-ons. */
interface Sources {
  install: Install;
  base: Install | null;
  addons: Install[];
  /** All of that as one key, with when the player last changed the load order. */
  key: string;
}

/** Null when the game is not installed (for a mod: when the game it is played on is not either). */
async function sourcesOf(game: GameId): Promise<Sources | null> {
  const def = gameDef(game);
  const install = def ? await loadInstall(game) : null;
  if (!install) return null;
  const base = def.mod ? await loadInstall(def.mod.base) : null;
  if (def.mod && !base) return null;
  const addons = await loadAddons(game);
  const order = await readOverlay(game, MODS_ORDER).catch(() => undefined);
  const installs = [install, base, ...addons].map((each) => (each ? `${each.manifest.game}:${each.manifest.install}` : ''));
  return { install, base, addons, key: [...installs, order?.mtime ?? ''].join('/') };
}

/**
 * What a game's files are read from, as one key: it changes with an import,
 * an eject, and an add-on or a component switched on or off. Null when the
 * game's files are not all there.
 */
export async function gameDataKey(game: GameId): Promise<string | null> {
  return (await sourcesOf(game))?.key ?? null;
}

async function open(game: GameId, { install, base, addons, key }: Sources): Promise<GameData> {
  const format = gameDef(game).datFormat;
  const mounted = mountGame(game, install.manifest, base?.manifest, addons.map((addon) => addon.manifest));
  const installs: Record<'own' | 'base', Install | null> = { own: install, base };
  const openMounted: Opener = async (path) => {
    const found = mounted.files.get(pathKey(path));
    const from = found && (found.from === 'addon' ? addons.find((addon) => addon.manifest.game === found.addon) : installs[found.from]);
    return found && from ? openInstalled(from, found.file.path) : null;
  };
  /** A file the game wrote itself, in place of what came with it. */
  const written = async (key: string): Promise<Uint8Array | null> => {
    const entry = await readOverlay(game, key).catch(() => undefined);
    return entry && !entry.deleted && entry.data ? entry.data : null;
  };

  // The data folder: what came with the game, under what the game wrote itself.
  const loose = new Map<string, () => Promise<Uint8Array | null>>();
  for (const [key, { path }] of mounted.files) {
    if (!key.startsWith('data/') || key.startsWith(SAVES)) continue;
    loose.set(key.slice(5), async () => {
      const source = await openMounted(path);
      return source ? bytesOf(source) : null;
    });
  }
  for (const key of await listOverlayKeys(game, 'data/').catch(() => [])) {
    if (key.startsWith(SAVES)) continue;
    loose.set(key.slice(5), () => written(key));
  }

  const plain = async (path: string): Promise<Uint8Array | null> => {
    const own = await written(pathKey(path));
    if (own) return own;
    const source = await openMounted(path);
    return source ? bytesOf(source) : null;
  };
  const list = await plain(MODS_ORDER);
  const order = list ? new TextDecoder('latin1').decode(list) : undefined;
  const archives: Archive[] = (await chain(game, mounted, openMounted, plain, install.manifest.installConfig, order)).map((source) => ({ source, index: null }));

  return {
    game,
    key,
    language: languageOf(mounted, install.manifest, base?.manifest, order) ?? ENGLISH,
    async read(path) {
      const key = pathKey(path);
      const own = loose.get(key);
      if (own) {
        const data = await own();
        if (data) return data;
      }
      for (const archive of archives) {
        archive.index ??= indexDat(archive.source, format).catch(() => new Map());
        const entry = (await archive.index).get(key);
        if (!entry) continue;
        try {
          return await readDatEntry(archive.source, format, entry);
        } catch {
          return null;
        }
      }
      return null;
    },
    plain,
  };
}

const opened = new Map<GameId, { key: string; data: Promise<GameData> }>();

/**
 * The files of a game, or null when it is not installed (for a mod: when
 * the game it is played on is not either). Kept while what they are read
 * from stays the same; a change is noticed the next time this is asked.
 */
export async function openGameData(game: GameId): Promise<GameData | null> {
  const sources = await sourcesOf(game);
  if (!sources) return null;
  const known = opened.get(game);
  if (known?.key === sources.key) return known.data;
  const data = open(game, sources);
  opened.set(game, { key: sources.key, data });
  // One that failed is opened again the next time.
  data.catch(() => opened.get(game)?.data === data && opened.delete(game));
  return data;
}
