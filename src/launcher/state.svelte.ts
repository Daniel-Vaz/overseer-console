/** Everything the console's screens share. */
import { addonRecords, addonsOn, forgetAddon, setAddonOn, type AddonRecord } from '../lib/addons';
import { forgetSettings } from '../lib/mods/settings';
import { lastExport, recordExport, type ExportMark, type ExportedTo } from '../lib/backup';
import { activeCloud, requireCloud } from '../lib/cloud/clouds';
import { CloudError, LinkError } from '../lib/cloud/errors';
import { cloudGameFiles, cloudModFiles } from '../lib/cloud/games';
import { fetchIntoCloud } from '../lib/mods/install';
import { isZip, type ModRelease, type ZipRelease } from '../lib/mods/releases';
import type { CloudFile, CloudId } from '../lib/cloud/provider';
import { runPut, type PutPlan, type PutProgress } from '../lib/cloud/put';
import type { SlotStanding } from '../lib/cloud/saves';
import { syncGames } from '../lib/cloud/sync';
import { gameFacts, type Places } from '../lib/gamefacts';
import { gameDef, gameIds, isBaseGame, isGameId, registerMod, type BaseGameId, type GameId } from '../lib/games';
import { syncAddons, syncMods } from '../lib/mods/sync';
import type { PadMaker } from '../lib/pad';
import { briefSaves, latestOf, saveLanguage, type LatestSave, type SaveBrief } from '../lib/saves';
import { deckGame, loadSettings, loadSquashed, pictureOf, saveSettings, saveSquashed, type Picture, type Settings } from '../lib/settings';
import {
  ImportError,
  openArchives,
  planImport,
  runImport,
  surveySources,
  wantsMod,
  type ImportContext,
  type ImportPlan,
  type SourceFile,
} from '../lib/storage/importer';
import { planAddon } from '../lib/storage/addons';
import { DEMO, DEMO_LOCK, isReleaseFile } from '../lib/vanburen/demo';
import { DemoError, copyDemo, ejectDemo, fetchDemo, findDemo, loadDemo as demoInstall, unpackDemo, type DemoProgress } from '../lib/vanburen/store';
import {
  loadInstall,
  openInstalled,
  probeStorage,
  removeInstall,
  requestPersistence,
  storageStatus,
  storageSupported,
  wasStopped,
  type StorageStatus,
} from '../lib/storage/opfs';
import { setSoundEnabled } from './sfx';
import type { Hint } from './types';

export interface InstallInfo {
  totalBytes: number;
  importedAt: number;
  files: number;
}

export interface ImportJob {
  /** stopped: the player called it off, and the deck is as it was. */
  phase: 'idle' | 'reading' | 'copying' | 'done' | 'failed' | 'stopped';
  /** What is being loaded: one of the games, or a mod ('mod' until it is known which), or an add-on. */
  game?: GameId | 'mod' | 'addon';
  /** For an add-on: which, once that is known. */
  addon?: string;
  /** For an add-on: the game or mod it is laid over once it is here, where it was loaded for one. */
  target?: GameId;
  /** What reading the selection is busy with, when that takes a while. */
  doing?: string;
  /** The files come from the player's cloud (this one: "Dropbox"), not from this device. */
  remote?: string;
  plan?: ImportPlan;
  doneBytes: number;
  totalBytes: number;
  path: string;
  error?: string;
  /** What a failure is called, where it is not a holodisk turned down ("NOT EJECTED"). */
  heading?: string;
}

const IDLE: ImportJob = { phase: 'idle', doneBytes: 0, totalBytes: 0, path: '' };

/** Loading the Van Buren tech demo: fetching it from the Internet Archive, unpacking its archive, or copying its folder. */
export interface DemoJob {
  /** stopped: the player called it off, and what was here before still is. */
  phase: 'idle' | 'working' | 'done' | 'failed' | 'stopped';
  /** What it is busy with: reading what was picked, fetching, unpacking, copying. */
  step?: DemoProgress['step'] | 'read';
  doneBytes: number;
  totalBytes: number;
  path: string;
  error?: string;
  /** Done: whether every file is the archive.org release's own. */
  release?: boolean;
}

const DEMO_IDLE: DemoJob = { phase: 'idle', doneBytes: 0, totalBytes: 0, path: '' };

/** An add-on's files, as far as the console says what they are. */
export interface AddonInfo extends InstallInfo {
  /** What it adds to Fallout 2's load order. */
  order: string[];
  /** How many music tracks it brings. */
  music: number;
}

/** What loading an add-on is told. */
export interface AddonLoad {
  /** The game it is for, where that is known: the console cannot always tell by its files. */
  base?: BaseGameId;
  /** The game or mod it is laid over once it is here. */
  target?: GameId;
  /** The add-on whose files these are. */
  replacing?: string;
}

/** A mod found in what the player just picked, beside the game that was loaded from it. */
export interface Offer {
  game: 'mod';
  /** What it is called, as far as can be told without loading it. */
  title: string;
  sources: SourceFile[];
}

const perGame = <T>(value: T): Record<GameId, T> => Object.fromEntries(gameIds().map((game) => [game, value])) as Record<GameId, T>;

/** What planning an import may read from the games already here. */
const CONTEXT: ImportContext = {
  async archiveOf(game) {
    const install = await loadInstall(game);
    return install ? openInstalled(install, 'master.dat') : null;
  },
  installOf: (game) => loadInstall(game),
};

export interface CloudStatus {
  linked: boolean;
  /** Which cloud: null while none is linked. */
  id: CloudId | null;
  /** What it is called: "Dropbox", "Google Drive". */
  name: string;
  /** Whose it is. */
  account: string;
}

function cloudStatus(): CloudStatus {
  const cloud = activeCloud();
  return { linked: cloud !== null, id: cloud?.id ?? null, name: cloud?.name ?? '', account: cloud?.link()?.account.name ?? '' };
}

/** How it goes with the saves the console keeps in sync with the cloud by itself. */
export interface SyncStatus {
  /** What it is doing right now ("FETCHING SLOT 03 OF FALLOUT 2"), or null. */
  busy: string | null;
  /** When the last look at the cloud ended well, and what moved then. */
  at: number | null;
  sent: number;
  fetched: number;
  /** Why the last one did not end well. */
  error: string | null;
  /** Slots saved both here and on another device, by game: the player is to choose. */
  asks: Record<GameId, SlotStanding[]>;
  /** What was wrong with zips in the cloud that are no saves, by game. */
  problems: Record<GameId, string[]>;
  /** Counts the saves that have come in: a list of saves is out of date once it changes. */
  arrivals: number;
}

const NOT_SYNCED: SyncStatus = { busy: null, at: null, sent: 0, fetched: 0, error: null, asks: {}, problems: {}, arrivals: 0 };

/**
 * For this long after a look at the cloud a game starts at once. After that
 * the cloud is looked at again first: another device may have saved since.
 */
const LOOK_GOOD_FOR_MS = 60_000;

/** A game is not kept waiting for the cloud any longer than this. */
const LAUNCH_PATIENCE_MS = 15_000;

/** A game about to be started, held up by the cloud. */
export interface PendingLaunch {
  game: GameId;
  slot?: number;
  /** A later save came in: to be started with instead. Not there while the console still waits. */
  newer?: SaveBrief;
  /** Goes on with `slot` (the main menu without one), or with null stays here. */
  decide(choice: { slot?: number } | null): void;
}

/** A game or a mod on its way from this device to the player's cloud. */
export interface PutJob {
  /** stopped: the player called it off. */
  phase: 'packing' | 'sending' | 'done' | 'failed' | 'stopped';
  /** The zip's name in the cloud. */
  name: string;
  /** Which cloud: "Dropbox", "Google Drive". */
  cloud: string;
  doneBytes: number;
  totalBytes: number;
  /** The file being read, while packing. */
  path?: string;
  error?: string;
  /** The zip as the cloud holds it, once it is there. */
  stored?: CloudFile;
}

interface WakeLock {
  release(): Promise<void>;
}

class ConsoleState {
  settings = $state<Settings>(loadSettings());
  /** Every game here: the two in their decks, then the mods. */
  games = $state<GameId[]>(gameIds());
  /** undefined: not looked at yet. null: not installed. */
  installs = $state<Record<GameId, InstallInfo | null | undefined>>(perGame(undefined));
  saves = $state<Record<GameId, number>>(perGame(0));
  /** The save "continue" would load, per game. */
  latest = $state<Record<GameId, LatestSave | null>>(perGame(null));
  /** When each game's saves were last exported, to a zip or to the cloud. */
  exported = $state<Record<GameId, ExportMark | null>>(perGame(null));
  /** The add-ons loaded here, in the order they were first loaded. */
  addons = $state<AddonRecord[]>([...addonRecords()]);
  /** undefined: not looked at yet. null: its files are not here. */
  addonInstalls = $state<Record<string, AddonInfo | null | undefined>>({});
  /** The add-ons laid over each game and mod, the one under the others first. */
  laid = $state<Record<GameId, string[]>>({});
  /** What each game calls its places, as far as its data was ever read here. */
  places = $state.raw<Record<GameId, Places | undefined>>(perGame(undefined));
  storage = $state<StorageStatus | null>(null);
  /** Whether this browser is linked to the player's Dropbox or Google Drive, and to whose. */
  cloud = $state<CloudStatus>(cloudStatus());
  /** The saves kept in sync with it, where the player has switched that on. */
  sync = $state<SyncStatus>({ ...NOT_SYNCED });
  /** The game that waits for the cloud before it starts. */
  launch = $state.raw<PendingLaunch | null>(null);
  job = $state<ImportJob>({ ...IDLE });
  /**
   * The Van Buren tech demo's files here, and whether they are the archive.org release's own. undefined: not
   * looked at yet. null: not here.
   */
  demo = $state<(InstallInfo & { release: boolean }) | null | undefined>(undefined);
  demoJob = $state<DemoJob>({ ...DEMO_IDLE });
  /** What Put in your cloud is sending, or last sent. */
  put = $state<PutJob | null>(null);
  /**
   * Takes what is dropped on the console instead of loading it, while its
   * screen is up: Put in your cloud, or installing a known mod. `label` is
   * what the console says while something is held over it; `blocked`, when
   * it cannot take anything now.
   */
  dropTarget = $state.raw<{ take(sources: SourceFile[]): void; label: string; blocked(): boolean } | null>(null);
  /** Another game the last selection held: it can be loaded without picking the folder again. */
  offer = $state.raw<Offer | null>(null);
  hints = $state<Hint[]>([]);
  /**
   * What the entry under the cursor does: shown on the line under the screen,
   * where it is in view however far the screen above it has been scrolled.
   */
  note = $state('');
  /** Whether the menu on the screen explains its entries at all. The line is kept for one that does, also while it has nothing to say. */
  noted = $state(false);
  private noteOwner: object | null = null;
  /** Something the player should know now, on the same line for a few seconds. */
  notice = $state('');
  private noticeTimer = 0;
  /** What the nameplate on the housing says for a moment, in place of the console's name. */
  plate = $state('');
  private plateTimer = 0;
  /** Whose game controller the player uses, or null while it is keys, a mouse or the screen. */
  pad = $state<PadMaker | null>(null);
  private squashed = loadSquashed();
  /** Stops the import that is running. */
  private stopper: AbortController | null = null;
  /** Stops what Put in your cloud is sending. */
  private putStopper: AbortController | null = null;
  /** Stops loading the tech demo. */
  private demoStopper: AbortController | null = null;
  private wake: WakeLock | null = null;
  /** The look at the cloud that is under way, and whether another is wanted after it. */
  private round: Promise<void> | null = null;
  private roundAgain = false;
  /** When the cloud was last looked at, however that ended. */
  private triedAt = 0;

  /** False when the browser cannot keep game data (old browser, private window). */
  supported = $state(storageSupported());

  constructor() {
    setSoundEnabled(this.settings.sound);
    // The browser lets go of the screen when the page is hidden; ask again once it is back.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.wake = null;
        return;
      }
      if (this.working) void this.stayAwake();
      // Back at this device, perhaps from playing on another.
      if (this.syncing && Date.now() - this.triedAt > LOOK_GOOD_FOR_MS) void this.refresh().then(() => this.syncSaves());
    });
    window.addEventListener('online', () => this.sync.error !== null && void this.syncSaves());
  }

  /** A copy into storage is under way. */
  get busy(): boolean {
    return this.job.phase === 'reading' || this.job.phase === 'copying';
  }

  /** Put in your cloud is sending something. It goes on beside a copy into storage. */
  get sending(): boolean {
    return this.put?.phase === 'packing' || this.put?.phase === 'sending';
  }

  /** The tech demo is on its way into storage. It goes on beside a copy of a game. */
  get loadingDemo(): boolean {
    return this.demoJob.phase === 'working';
  }

  /** Something is under way that ends with the page: the screen is kept on, and the browser asks before it closes. */
  get working(): boolean {
    return this.busy || this.sending || this.loadingDemo;
  }

  update(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
    setSoundEnabled(this.settings.sound);
  }

  /** Every game has its own picture. */
  setPicture(game: GameId, picture: Picture): void {
    this.update({ picture: { ...this.settings.picture, [game]: picture } });
  }

  /** The picture a game is played at: the player's choice, or the one it was made for. */
  picture(game: GameId): Picture {
    return pictureOf(this.settings, game);
  }

  /** The mods loaded for a game, in the order they were first loaded. */
  modsOf(base: BaseGameId): GameId[] {
    return this.games.filter((game) => gameDef(game).mod?.base === base);
  }

  /** What a deck plays: the mod put in it, or the game itself. */
  deckGame(deck: BaseGameId): GameId {
    void this.games;
    return deckGame(this.settings, deck);
  }

  /** Puts a mod in its game's deck, or with the game itself takes it out again. */
  setDeckGame(deck: BaseGameId, game: GameId): void {
    const decks = { ...this.settings.decks };
    if (game === deck) delete decks[deck];
    else decks[deck] = game;
    this.update({ decks });
  }

  /**
   * Says what the entry under the cursor of a menu does (`any`: whether any
   * of its entries has something to say), or with null that the menu is gone.
   */
  explain(owner: object, note: string | null, any = false): void {
    if (note === null) {
      // Another menu may have spoken since; its word stands.
      if (this.noteOwner !== owner) return;
      this.noteOwner = null;
      this.note = '';
      this.noted = false;
      return;
    }
    this.noteOwner = owner;
    this.note = note;
    this.noted = any;
  }

  /** Says something on the line under the screen, whatever is on the screen. */
  notify(text: string): void {
    this.notice = text;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => (this.notice = ''), 8000);
  }

  /** Has the nameplate on the housing say something, briefly. */
  remark(text: string): void {
    this.plate = text;
    clearTimeout(this.plateTimer);
    this.plateTimer = window.setTimeout(() => (this.plate = ''), 2800);
  }

  /** Counts one more radroach that has met its end here, and says how many that makes. */
  squash(): number {
    this.squashed += 1;
    saveSquashed(this.squashed);
    return this.squashed;
  }

  /** The link may have been made, dropped or found dead since it was last looked at, and saves sent through it. */
  refreshCloud(): void {
    this.cloud = cloudStatus();
    this.exported = Object.fromEntries(this.games.map((game) => [game, lastExport(game)])) as Record<GameId, ExportMark | null>;
  }

  // -------------------------------------------------------------------
  // Saves kept in sync with the cloud
  // -------------------------------------------------------------------

  /** The console keeps the saves in sync with the linked cloud by itself. */
  get syncing(): boolean {
    return this.settings.cloudSync && this.cloud.linked;
  }

  /** The slots of a game that were saved both here and on another device. */
  asksOf(game: GameId): SlotStanding[] {
    return this.syncing ? (this.sync.asks[game] ?? []) : [];
  }

  /** Nothing is left to choose for a slot. Known at once, though the cloud is looked at again only later. */
  settled(game: GameId, slot: number): void {
    this.sync.asks = { ...this.sync.asks, [game]: this.asksOf(game).filter((item) => item.slot !== slot) };
  }

  /** How many slots there are to choose for, over all games. */
  get choices(): number {
    return this.games.reduce((sum, game) => sum + this.asksOf(game).length, 0);
  }

  setCloudSync(on: boolean): void {
    this.update({ cloudSync: on });
    this.cloudChanged();
  }

  /** Linked, unlinked, or told to keep the saves elsewhere: what was known of the cloud's saves no longer holds. */
  cloudChanged(): void {
    this.sync = { ...NOT_SYNCED, arrivals: this.sync.arrivals };
    this.refreshCloud();
    void this.syncSaves();
  }

  /**
   * Brings the saves here and in the cloud up to date, where the player
   * wants that done by itself. Asked for while it is under way, it is done
   * once more: something has changed since it began.
   */
  syncSaves(): Promise<void> {
    if (!this.syncing || !this.supported) return Promise.resolve();
    if (this.round) {
      this.roundAgain = true;
      return this.round;
    }
    this.round = (async () => {
      do {
        this.roundAgain = false;
        await this.syncOnce();
      } while (this.roundAgain && this.syncing);
    })().finally(() => (this.round = null));
    return this.round;
  }

  private async syncOnce(): Promise<void> {
    const cloud = activeCloud();
    if (!cloud) return;
    if (!navigator.onLine) {
      this.sync.error = `There is no connection. Your saves go to ${cloud.name} once there is.`;
      return;
    }
    this.triedAt = Date.now();
    this.sync.busy = `CONTACTING ${cloud.name.toUpperCase()}`;
    const playing = async () => {
      const held = (await navigator.locks?.query().catch(() => null))?.held ?? [];
      return new Set(held.map((lock) => /^overseer-console:play:(.+)$/.exec(lock.name ?? '')?.[1]));
    };
    const changed = new Set<GameId>();
    try {
      // A game being played in another tab sends its saves itself, and none may change under it.
      const busy = await playing();
      const games = this.games.filter((game) => (this.installs[game] || this.saves[game]) && !busy.has(game));
      const results = await syncGames(
        games,
        {
          moving: (move, game, slot, nth, of) => {
            this.sync.busy = `${move === 'send' ? 'SENDING' : 'FETCHING'} SLOT ${String(slot).padStart(2, '0')} OF ${gameDef(game).title.toUpperCase()}${of > 1 ? ` (${nth} OF ${of})` : ''}`;
          },
          arrived: (game) => changed.add(game),
          running: async (game) => (await playing()).has(game),
        },
        cloud,
      );
      // Games left out this time keep what was known of them.
      const asks = { ...this.sync.asks };
      const problems = { ...this.sync.problems };
      let sent = 0;
      let fetched = 0;
      for (const [game, result] of results) {
        asks[game] = result.asks;
        problems[game] = result.problems;
        sent += result.sent.length;
        fetched += result.fetched.length;
        if (result.complete && (this.saves[game] || result.fetched.length)) this.markExported(game, cloud.id);
      }
      this.sync = { ...this.sync, at: Date.now(), sent, fetched, error: null, asks, problems };
    } catch (err) {
      // What a dead line is called differs from browser to browser; the clouds' own words are the console's.
      const known = err instanceof CloudError || err instanceof LinkError;
      if (!known) console.error('[sync]', err);
      this.sync.error = known ? err.message : `The saves were not synced: ${err instanceof Error ? err.message : String(err)}`;
      // A link the cloud has cancelled is forgotten on the spot.
      this.refreshCloud();
    }
    this.sync.busy = null;
    // Also what came in before a failure is in place.
    await Promise.all([...changed].map((game) => this.lookAtSaves(game).catch(() => undefined)));
    if (changed.size) this.sync.arrivals++;
  }

  /**
   * Before a game starts, the cloud is looked at, unless that was a moment
   * ago: another device may have saved it since. What to start with, or null
   * to stay here. `latest`: the slot was offered as the latest save there
   * is, so a later one takes its place, once the player has seen it.
   */
  async beforeLaunch(game: GameId, slot: number | undefined, latest: boolean): Promise<{ slot?: number } | null> {
    const asked = { slot };
    if (!this.syncing || this.launch || !navigator.onLine || (!this.round && Date.now() - this.triedAt < LOOK_GOOD_FOR_MS)) return asked;
    const before = slot === undefined ? undefined : (await briefSaves(game)).find((save) => save.slot === slot);
    let decided: (choice: { slot?: number } | null) => void = () => undefined;
    const decision = new Promise<{ slot?: number } | null>((resolve) => (decided = resolve));
    // Most looks take a moment too short to say anything about.
    const shown = setTimeout(() => (this.launch = { game, slot, decide: decided }), 300);
    const patience = setTimeout(() => decided(asked), LAUNCH_PATIENCE_MS);
    try {
      const looked = await Promise.race([(this.round ?? this.syncSaves()).then(() => 'looked' as const), decision]);
      if (looked !== 'looked') return looked;
      if (!before) return asked;
      const now = await briefSaves(game);
      const newer = latest ? latestOf(game, now) : now.find((save) => save.slot === slot);
      if (!newer || (newer.slot === before.slot && newer.savedAt === before.savedAt)) return asked;
      clearTimeout(patience);
      clearTimeout(shown);
      this.launch = { game, slot, newer, decide: decided };
      return await decision;
    } finally {
      clearTimeout(shown);
      clearTimeout(patience);
      this.launch = null;
    }
  }

  /** All of a game's saves were just exported. */
  markExported(game: GameId, to: ExportedTo): void {
    recordExport(game, to);
    this.exported[game] = lastExport(game);
  }

  /** The games with saves that have never left this browser. */
  get unexported(): GameId[] {
    return this.games.filter((game) => (this.saves[game] ?? 0) > 0 && !this.exported[game]);
  }

  /** Looks at what is installed and saved in this browser. */
  async refresh(): Promise<void> {
    this.supported = await probeStorage();
    if (!this.supported) {
      this.refreshCloud();
      this.installs = perGame(null);
      this.demo = null;
      return;
    }
    // Mods come and go with their files and saves; one on its way in has neither yet.
    const loading = this.busy && this.job.game !== 'mod' && this.job.game !== 'addon' ? this.job.game : undefined;
    await syncMods(loading).catch((err: unknown) => console.error('[mods] could not look at the stored mods', err));
    await syncAddons(this.busy ? this.job.addon : undefined).catch((err: unknown) => console.error('[addons] could not look at the stored add-ons', err));
    const games = gameIds();
    for (const game of games) {
      // A game new to this list is not looked at yet.
      if (!(game in this.installs)) this.installs[game] = undefined;
      this.saves[game] ??= 0;
      this.latest[game] ??= null;
    }
    this.games = games;
    this.refreshCloud();
    this.refreshAddons();
    await Promise.all(
      this.addons.map(async ({ id }) => {
        const install = await loadInstall(id, 'addons').catch(() => null);
        const { manifest } = install ?? {};
        this.addonInstalls[id] = manifest
          ? {
              totalBytes: manifest.totalBytes,
              importedAt: manifest.importedAt,
              files: manifest.files.length,
              order: manifest.addon?.order ?? [],
              music: manifest.files.filter((file) => /(^|\/)sound\/music\/[^/]+\.acm$/i.test(file.path)).length,
            }
          : null;
      }),
    );
    await Promise.all(
      games.map(async (game) => {
        try {
          const install = await loadInstall(game);
          this.installs[game] = install
            ? {
                totalBytes: install.manifest.totalBytes,
                importedAt: install.manifest.importedAt,
                files: install.manifest.files.length,
              }
            : null;
          await this.lookAtSaves(game);
        } catch (err) {
          console.error(err);
          this.installs[game] = null;
        }
      }),
    );
    await this.refreshDemo();
    this.storage = await storageStatus().catch(() => null);
    // A save changed here (restored, rolled back, modified) goes to the cloud as one just made does.
    if (this.syncing && this.triedAt && this.unsent) void this.syncSaves();
  }

  /** Looks at the saves of a game in this browser. */
  private async lookAtSaves(game: GameId): Promise<void> {
    const saves = await briefSaves(game, await saveLanguage(game));
    this.saves[game] = saves.length;
    this.latest[game] = latestOf(game, saves);
    this.savedAt.set(game, saves);
    // Only where there is a save to describe: the names are read out of the game's archives.
    if (saves.length) this.places = { ...this.places, [game]: (await gameFacts(game))?.places };
  }

  /** The saves of each game as they were last looked at. */
  private readonly savedAt = new Map<GameId, SaveBrief[]>();

  /** There is a save here that never went to the cloud as it now is, and is not one the player is to choose about. */
  private get unsent(): boolean {
    const cloud = activeCloud();
    if (!cloud) return false;
    return [...this.savedAt].some(([game, saves]) => {
      const synced = cloud.loadSynced(game);
      return saves.some(({ slot, savedAt }) => synced[slot]?.savedAt !== savedAt && !this.asksOf(game).some((item) => item.slot === slot && item.here?.savedAt === savedAt));
    });
  }

  /** Looks at whether the tech demo's files are here. */
  async refreshDemo(): Promise<void> {
    const install = await demoInstall().catch(() => null);
    const { manifest } = install ?? {};
    this.demo = manifest
      ? {
          totalBytes: manifest.totalBytes,
          importedAt: manifest.importedAt,
          files: manifest.files.length,
          release: manifest.files.filter((file) => !/^override\//i.test(file.path)).every((file) => isReleaseFile(file.path, file.size)),
        }
      : null;
  }

  /**
   * Loads the tech demo: from the Internet Archive (`from` left out), or from
   * what the player picked or dropped (its archive, its folder, a zip of it).
   */
  async loadDemo(from?: SourceFile[]): Promise<void> {
    if (this.loadingDemo) return;
    const stopper = new AbortController();
    this.demoStopper = stopper;
    this.demoJob = { ...DEMO_IDLE, phase: 'working', step: from ? 'read' : 'fetch', totalBytes: from ? 0 : DEMO.archive.size };
    void this.stayAwake();
    const progress = (p: DemoProgress) => {
      if (this.demoJob.phase === 'working') this.demoJob = { ...this.demoJob, step: p.step, doneBytes: p.doneBytes, totalBytes: p.totalBytes, path: p.path };
    };
    try {
      let loaded;
      if (!from) {
        loaded = await fetchDemo(progress, stopper.signal);
      } else {
        const found = await findDemo(from);
        loaded = found.kind === 'archive' ? await unpackDemo(found.file, progress, stopper.signal) : await copyDemo(found.files, progress, stopper.signal);
      }
      void requestPersistence().then(() => this.refresh());
      this.demoJob = { ...this.demoJob, phase: 'done', path: '', doneBytes: this.demoJob.totalBytes, release: loaded.release };
      await this.refreshDemo();
    } catch (err) {
      if (wasStopped(err) || stopper.signal.aborted) {
        this.demoJob = { ...DEMO_IDLE, phase: 'stopped' };
      } else {
        console.error('[vanburen] loading the tech demo failed', err);
        const message = err instanceof DemoError || err instanceof ImportError ? err.message : `Loading failed: ${err instanceof Error ? err.message : String(err)}`;
        this.demoJob = { ...this.demoJob, phase: 'failed', error: message };
      }
      await this.refreshDemo();
    } finally {
      if (this.demoStopper === stopper) this.demoStopper = null;
      this.letSleep();
    }
  }

  stopDemo(): void {
    this.demoStopper?.abort();
  }

  /** Removes the tech demo's files from this browser. Not while it plays in another tab. */
  async ejectDemo(): Promise<boolean> {
    if (this.loadingDemo) return false;
    const held = (await navigator.locks?.query().catch(() => null))?.held ?? [];
    if (held.some((lock) => lock.name === DEMO_LOCK)) {
      this.demoJob = { ...DEMO_IDLE, phase: 'failed', error: 'The tech demo is running in another tab or window. Close it there first.' };
      return false;
    }
    await ejectDemo();
    this.demoJob = { ...DEMO_IDLE };
    await this.refresh();
    return true;
  }

  clearDemoJob(): void {
    if (!this.loadingDemo) this.demoJob = { ...DEMO_IDLE };
  }

  /** Looks again at which add-ons there are, and what each game and mod has laid over it. */
  private refreshAddons(): void {
    this.addons = [...addonRecords()];
    this.laid = Object.fromEntries(this.games.map((game) => [game, addonsOn(game)]));
  }

  /** Lays an add-on over a game or mod, over those already laid there; or takes it off. */
  switchAddon(game: GameId, id: string, on: boolean): void {
    setAddonOn(game, id, on);
    this.refreshAddons();
  }

  /**
   * The game or mod running in another tab or window that plays from the
   * files of `id`: `id` itself, a mod played on it, or one the add-on `id` is
   * laid over. Null when none is. Its files must not be taken from under it.
   */
  async runningOn(id: string): Promise<GameId | null> {
    const held = (await navigator.locks?.query().catch(() => null))?.held ?? [];
    for (const lock of held) {
      const game = /^overseer-console:play:(.+)$/.exec(lock.name ?? '')?.[1];
      if (!game || !isGameId(game)) continue;
      if (game === id || gameDef(game).mod?.base === id || addonsOn(game).includes(id)) return game;
    }
    return null;
  }

  /** Why the files of `id` stay as they are while `running` plays from them. */
  private inUse(running: GameId, id: string): string {
    const title = gameDef(running).title;
    return running === id
      ? `${title} is running in another tab or window. Close it there first.`
      : `${title} is running in another tab or window, and plays from these files. Close it there first.`;
  }

  /**
   * Removes a game's or mod's files from this browser; its saves stay. Not
   * while it, or a mod played on it, runs in another tab: that is said on
   * its page instead, and false returned.
   */
  async ejectGame(game: GameId): Promise<boolean> {
    if (this.busy) return false;
    const running = await this.runningOn(game);
    if (running) {
      this.job = { ...IDLE, phase: 'failed', game, heading: 'NOT EJECTED', error: this.inUse(running, game) };
      return false;
    }
    await removeInstall(game);
    this.clearJob();
    await this.refresh();
    return true;
  }

  /** Removes an add-on's files from this browser: it is laid over nothing from then on. Not while a game plays from them. */
  async ejectAddon(id: string): Promise<boolean> {
    if (this.busy) return false;
    const running = await this.runningOn(id);
    if (running) {
      this.job = { ...IDLE, phase: 'failed', game: 'addon', addon: id, heading: 'NOT EJECTED', error: this.inUse(running, id) };
      return false;
    }
    await removeInstall(id, 'addons');
    forgetAddon(id);
    forgetSettings(id);
    if (this.job.addon === id) this.clearJob();
    delete this.addonInstalls[id];
    await this.refresh();
    return true;
  }

  /**
   * Whether a game can be started: its data is here, and so is the game it
   * is played on when it is a mod.
   */
  playable(game: GameId): boolean {
    if (!isGameId(game)) return false;
    const base = gameDef(game).mod?.base;
    return !!this.installs[game] && (!base || !!this.installs[base]);
  }

  /**
   * Imports whatever the user picked or dropped: folders, loose files, or a
   * zip of either. `preferred` says what is wanted: one of the two games, a
   * mod ('mod'), or new files for a mod already here (its id).
   */
  importFrom(sources: SourceFile[], preferred?: GameId | 'mod'): Promise<GameId | null> {
    return this.importWith(() => openArchives(sources), preferred);
  }

  /** Loads the game that was found beside the last one, from the same selection. */
  importOffered(): Promise<GameId | null> {
    const offer = this.offer;
    if (!offer) return Promise.resolve(null);
    return this.importWith(async () => offer.sources, offer.game);
  }

  /**
   * Imports a game from the folder the player keeps in their cloud. Unlike
   * a folder picked by hand, a search of that folder must turn up the game
   * that was asked for: nobody wants the other one downloaded by surprise.
   */
  importFromCloud(game: BaseGameId): Promise<GameId | null> {
    const cloud = activeCloud();
    return this.importWith(() => cloudGameFiles(game, cloud ?? requireCloud()), game, cloud?.name ?? 'your cloud');
  }

  /**
   * Imports a mod from the console's Mods folder in the player's cloud:
   * `entry` is the zip or folder there that holds it. `replacing` is the mod
   * whose files these are, when it is one already here.
   */
  importModFromCloud(entry: string, replacing?: GameId): Promise<GameId | null> {
    const cloud = activeCloud();
    return this.importWith(() => cloudModFiles(entry, cloud ?? requireCloud()), replacing ?? 'mod', cloud?.name ?? 'your cloud');
  }

  /**
   * Installs a known mod's release by itself: the linked cloud downloads it
   * into its Mods folder, where it can (Dropbox), and it is loaded from
   * there. A copy already there is not downloaded again. `replacing`: the
   * mod already here that it updates.
   */
  installRelease(release: ZipRelease, replacing?: GameId): Promise<GameId | null> {
    const cloud = requireCloud();
    const site = new URL(release.url).hostname;
    return this.importWith(
      async (signal) => {
        const file = await fetchIntoCloud(release, cloud, signal, () => {
          this.job.doing = `${cloud.name} is downloading ${release.file} from ${site} into its Mods folder. It takes a minute or five; were this tab closed, ${cloud.name} would carry on, and Install would find it there.`;
        });
        this.job.doing = undefined;
        return cloudModFiles(file.name, cloud);
      },
      replacing ?? 'mod',
      cloud.name,
      release,
    );
  }

  /** Loads an add-on from what the player picked or dropped: its zip, its folder, or the archive it is. */
  importAddon(sources: SourceFile[], load: AddonLoad): Promise<GameId | null> {
    return this.importWith(() => openArchives(sources), 'addon', undefined, undefined, load);
  }

  /** Loads an add-on from the Mods folder in the player's cloud: `entry` is the zip or folder there that holds it. */
  importAddonFromCloud(entry: string, load: AddonLoad): Promise<GameId | null> {
    const cloud = activeCloud();
    return this.importWith(() => cloudModFiles(entry, cloud ?? requireCloud()), 'addon', cloud?.name ?? 'your cloud', undefined, load);
  }

  /** Installs a known mod's release from the file the player downloaded and handed over. */
  installReleaseFrom(release: ModRelease, sources: SourceFile[], replacing?: GameId): Promise<GameId | null> {
    return this.importWith(() => openArchives(sources), replacing ?? 'mod', undefined, release);
  }

  /**
   * Sends what Put in your cloud worked out. It goes on while the player
   * looks at other screens, as a copy into storage does, and can be stopped.
   */
  async putInCloud(plan: PutPlan): Promise<void> {
    if (this.sending) return;
    const cloud = requireCloud();
    const stopper = (this.putStopper = new AbortController());
    this.put = { phase: plan.zip ? 'sending' : 'packing', name: plan.name, cloud: cloud.name, doneBytes: 0, totalBytes: plan.bytes };
    void this.stayAwake();
    const shown = (progress: PutProgress) => {
      if (this.put && !stopper.signal.aborted) this.put = { ...this.put, ...progress, path: progress.path };
    };
    try {
      const stored = await runPut(plan, shown, stopper.signal, cloud);
      this.put = { ...this.put, phase: 'done', doneBytes: stored.size, totalBytes: stored.size, path: undefined, stored };
    } catch (err) {
      if (stopper.signal.aborted || wasStopped(err)) {
        this.put = { ...this.put, phase: 'stopped', path: undefined };
      } else {
        console.error(err);
        const message = err instanceof ImportError || err instanceof CloudError || err instanceof LinkError ? err.message : `The upload failed: ${err instanceof Error ? err.message : String(err)}`;
        this.put = { ...this.put, phase: 'failed', path: undefined, error: message };
        // A link the cloud has cancelled is forgotten on the spot.
        this.refreshCloud();
      }
    } finally {
      if (this.putStopper === stopper) this.putStopper = null;
      this.letSleep();
    }
  }

  /** Calls off what Put in your cloud is sending. Nothing is left half there. */
  stopPut(): void {
    this.putStopper?.abort();
  }

  /** Forgets how the last Put in your cloud went. */
  clearPut(): void {
    if (!this.sending) this.put = null;
  }

  /**
   * Calls off the import that is running. What was copied so far is thrown
   * away, and the deck is as it was before.
   */
  stopImport(): void {
    this.stopper?.abort();
  }

  /**
   * `remote` names the cloud the files come from, when they come from one.
   * `release`: the release of a known mod they are, which the mod is then
   * recorded at, also where the name of its zip does not say.
   */
  private async importWith(
    find: (signal: AbortSignal) => Promise<SourceFile[]>,
    preferred?: GameId | 'mod' | 'addon',
    remote?: string,
    release?: ModRelease,
    addon?: AddonLoad,
  ): Promise<GameId | null> {
    if (this.busy) return null;
    const stopper = (this.stopper = new AbortController());
    const { signal } = stopper;
    // Looking through a zip or a cloud's folder cannot be interrupted, but it need not be waited for.
    const called = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError')), { once: true }));
    called.catch(() => undefined);
    const unless = <T>(work: Promise<T>): Promise<T> => Promise.race([work, called]);

    this.job = { ...IDLE, phase: 'reading', game: preferred, remote, addon: addon?.replacing, target: addon?.target };
    this.offer = null;
    void this.stayAwake();
    try {
      const sources = await unless(find(signal));
      const survey = await unless(surveySources(sources));
      const plan =
        preferred === 'addon'
          ? await unless(planAddon(sources, addon?.base, addon?.replacing))
          : await this.plan(sources, survey, preferred, remote, signal, unless);
      // Only a zip told by its size is known to be that version.
      if (release && isZip(release) && plan.mod?.record.known === release.mod) plan.mod.record.version = release.version;
      if (remote && preferred && isBaseGame(preferred) && plan.game !== preferred) {
        throw new ImportError(`${gameDef(preferred).title} was not found in your ${remote}. What is there is ${plan.mod?.record.title ?? gameDef(plan.game).title}.`);
      }
      await this.copy(plan, remote, signal);
      // Best effort: ask the browser to keep this data when disk space runs low.
      // Not awaited: Firefox answers only after the user responds to a prompt.
      void requestPersistence().then(() => this.refresh());
      this.job = { ...this.job, phase: 'done', doneBytes: plan.totalBytes };
      // Loaded for a game or mod: laid over it, over what is laid there already.
      if (plan.addon && addon?.target && !addonsOn(addon.target).includes(plan.game)) this.switchAddon(addon.target, plan.game, true);
      // A mod in the folder that was just picked can be loaded from it without a second pick.
      if (!remote && plan.also.includes('mod') && !plan.mod) this.offer = { game: 'mod', title: 'Fallout Et Tu', sources };
      await this.refresh();
      // The cloud may hold saves of a game that is new here.
      void this.syncSaves();
      return plan.game;
    } catch (err) {
      if (signal.aborted || wasStopped(err)) {
        // Nothing went wrong, and nothing was changed.
        this.job = { ...IDLE, phase: 'stopped', game: this.job.game ?? preferred, remote, addon: this.job.addon, target: this.job.target };
        await this.refresh();
        return null;
      }
      console.error(err);
      const message =
        err instanceof ImportError || err instanceof CloudError || err instanceof LinkError
          ? err.message
          : `The copy failed: ${err instanceof Error ? err.message : String(err)}`;
      this.job = { ...this.job, phase: 'failed', error: message };
      // A link the cloud has cancelled is forgotten on the spot.
      this.refreshCloud();
      return null;
    } finally {
      if (this.stopper === stopper) this.stopper = null;
      this.letSleep();
    }
  }

  /**
   * Plans the import of what was asked for. A mod like Fallout Et Tu is put
   * together from two games: where the selection holds one of them that is
   * not loaded yet (the mod sits in the folder of the game it is played on),
   * that one is loaded first, from the same pick.
   */
  private async plan(
    sources: SourceFile[],
    survey: Awaited<ReturnType<typeof surveySources>>,
    preferred: GameId | 'mod' | undefined,
    remote: string | undefined,
    signal: AbortSignal,
    unless: <T>(work: Promise<T>) => Promise<T>,
  ): Promise<ImportPlan> {
    const context: ImportContext = { ...CONTEXT, remote: !!remote, status: (doing) => (this.job.doing = doing) };
    // (Not from the cloud: nobody wants a second game downloaded by surprise.)
    const mod = wantsMod(preferred) || (preferred === undefined && survey.conversion !== null && !survey.candidates.length);
    if (!mod || survey.conversion === null || remote) return unless(planImport(sources, preferred, context));

    const here = (game: BaseGameId) => !this.installs[game] && survey.stock.includes(game);
    // After loading another game the console is back to reading the mod.
    const resume = () => (this.job = { ...IDLE, phase: 'reading', game: preferred ?? 'mod', remote });
    if (here('fo2')) {
      await this.copy(await unless(planImport(sources, 'fo2', context)), remote, signal);
      resume();
    }
    try {
      return await unless(planImport(sources, preferred ?? 'mod', context));
    } catch (err) {
      // What it needs of the other game is not at hand, and that game is in the selection as well.
      if (!(err instanceof ImportError) || !here('fo1')) throw err;
      await this.copy(await unless(planImport(sources, 'fo1', context)), remote, signal);
      resume();
      return unless(planImport(sources, preferred ?? 'mod', context));
    }
  }

  /** Copies a planned import into storage, showing its progress. */
  private async copy(plan: ImportPlan, remote: string | undefined, signal: AbortSignal): Promise<void> {
    // The files a running game reads from are not replaced under it.
    const running = await this.runningOn(plan.game);
    if (running) throw new ImportError(this.inUse(running, plan.game));
    const status = await storageStatus().catch(() => null);
    if (status && status.quota > 0 && status.quota - status.usage < plan.totalBytes * 1.05) {
      throw new ImportError(
        `Not enough browser storage is available for ${plan.addon?.record.title ?? plan.mod?.record.title ?? gameDef(plan.game).title}. Free some disk space, or eject a game or mod you are not playing.`,
      );
    }
    // A mod has a page of its own from the moment it is known what it is: the copy is shown there.
    // One that never arrives is forgotten again (see syncMods).
    if (plan.mod && !isGameId(plan.mod.record.id)) {
      registerMod(plan.mod.record);
      this.installs[plan.mod.record.id] = null;
      this.saves[plan.mod.record.id] = 0;
      this.latest[plan.mod.record.id] = null;
      this.games = gameIds();
    }
    this.job = plan.addon
      ? { phase: 'copying', game: 'addon', addon: plan.game, target: this.job.target, remote, plan, doneBytes: 0, totalBytes: plan.totalBytes, path: '' }
      : { phase: 'copying', game: plan.game, remote, plan, doneBytes: 0, totalBytes: plan.totalBytes, path: '' };
    await runImport(
      plan,
      (progress) => {
        this.job.doneBytes = progress.doneBytes;
        this.job.totalBytes = progress.totalBytes;
        if (progress.path) this.job.path = progress.path;
      },
      signal,
    );
    // What it is now, when it was here before: loaded again, perhaps at another version.
    if (plan.mod) registerMod(plan.mod.record);
    await this.refresh();
  }

  /**
   * Keeps the screen on while a game is copied in, or sent to the cloud. A
   * phone that dims and locks in the middle of a long copy stops it, and one
   * from or to the cloud is long.
   */
  private async stayAwake(): Promise<void> {
    const api = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLock> } }).wakeLock;
    if (!api || this.wake || document.hidden) return;
    try {
      const lock = await api.request('screen');
      if (this.working && !this.wake) this.wake = lock;
      else void lock.release().catch(() => undefined);
    } catch {
      // Refused on a low battery and the like; the copy is no worse off for the asking.
    }
  }

  /** Lets the screen go dark again, once nothing that needs it on is under way. */
  private letSleep(): void {
    if (this.working) return;
    void this.wake?.release().catch(() => undefined);
    this.wake = null;
  }

  /** The save to continue from: the latest one of a game that can be played. */
  continueFrom(only?: GameId): { game: GameId; save: LatestSave } | null {
    let best: { game: GameId; save: LatestSave } | null = null;
    for (const game of only ? [only] : this.games) {
      const save = this.latest[game];
      if (!save || !this.playable(game)) continue;
      if (!best || save.touchedAt > best.save.touchedAt) best = { game, save };
    }
    return best;
  }

  clearJob(): void {
    if (!this.busy) {
      this.job = { ...IDLE };
      this.offer = null;
    }
  }
}

export const consoleState = new ConsoleState();
