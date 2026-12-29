/**
 * What the console does with the player's cloud, whichever it is: every case
 * here runs against the stand-in for Dropbox and against the one for Google
 * Drive. That the two clouds do the same is what this file is for.
 */
import 'fake-indexeddb/auto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOUDS, activeCloud } from '../../src/lib/cloud/clouds';
import { CloudError } from '../../src/lib/cloud/errors';
import { cloudGameFiles, cloudModFiles, listCloudMods } from '../../src/lib/cloud/games';
import type { Cloud } from '../../src/lib/cloud/provider';
import { planPut, runPut, type PutProgress } from '../../src/lib/cloud/put';
import {
  compareSaves,
  eraseCloudSave,
  fetchSave,
  isSynced,
  keepSave,
  listCloudSaves,
  readCloudSave,
  sendSave,
  surveySaves,
  type SlotStanding,
} from '../../src/lib/cloud/saves';
import { newerThere, pushSave, sendRest, syncGames, type SyncHooks } from '../../src/lib/cloud/sync';
import { fromDropboxTime, toDropboxTime } from '../../src/lib/dropbox/api';
import { linkWithCode, prepareAuthorization } from '../../src/lib/dropbox/auth';
import { saveConfig as saveDropboxConfig } from '../../src/lib/dropbox/link';
import { pollCode, requestCode } from '../../src/lib/drive/auth';
import { saveConfig as saveDriveConfig } from '../../src/lib/drive/link';
import { forgetTree } from '../../src/lib/drive/tree';
import { HEADER_SIZE, parseSaveHeader } from '../../src/lib/savefile';
import { deleteSave, exportSaves, listSaves, packSlot, readSaveArchive } from '../../src/lib/saves';
import { commitWithHistory, deleteVersions, listVersions } from '../../src/lib/storage/history';
import { ImportError, openArchives, planImport, type SourceFile } from '../../src/lib/storage/importer';
import { clearOverlay, type OverlayChanges } from '../../src/lib/storage/overlay';
import { FakeDropbox, fetchThrough } from '../fake-dropbox';
import { FakeDrive } from '../fake-drive';

class MemoryStorage {
  private readonly items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, String(value));
  removeItem = (key: string) => void this.items.delete(key);
}

/** One cloud, as these tests use it. */
interface Harness {
  name: string;
  cloud: Cloud;
  /** A new stand-in behind fetch, with nothing linked to it. */
  reset(): void;
  link(): Promise<void>;
  /**
   * A file put in the console's folder earlier: in Dropbox by the player
   * with its own app, in Google Drive by the console on another device (the
   * only way a file there is in its sight).
   */
  put(path: string, data: Uint8Array | string, modified?: number): void;
  stored(path: string): { path: string; data: Uint8Array; modified: number; id: string; rev: string } | undefined;
  paths(): string[];
  calls(): string[];
  /** What planning a game costs: one listing, the last bytes of MASTER.DAT, and the settings file. */
  planning: string[];
  /** A time as the cloud keeps it. */
  kept(time: number): number;
  config(patch: { gamesFolder?: string; savesFolder?: string }): void;
  syncedKey: string;
}

let dropbox: FakeDropbox;
let drive: FakeDrive;

const DROPBOX: Harness = {
  name: 'Dropbox',
  cloud: CLOUDS.dropbox,
  reset() {
    dropbox = new FakeDropbox();
    vi.stubGlobal('fetch', fetchThrough(dropbox));
  },
  async link() {
    const authorization = await prepareAuthorization(dropbox.appKey);
    dropbox.approve(authorization.url);
    await linkWithCode(authorization, dropbox.code);
  },
  put: (path, data, modified) => void dropbox.put(path, data, modified === undefined ? undefined : toDropboxTime(modified)),
  stored(path) {
    const file = dropbox.files.get(path.toLowerCase());
    return file && { path: file.path, data: file.data, modified: fromDropboxTime(file.modified), id: file.id, rev: file.rev };
  },
  paths: () => [...dropbox.files.values()].map((file) => file.path).sort(),
  calls: () => dropbox.calls,
  planning: ['files/list_folder', 'files/download', 'files/download'],
  kept: (time) => Math.floor(time / 1000) * 1000,
  config: (patch) => void saveDropboxConfig(patch),
  syncedKey: 'overseer-console:dropbox:synced',
};

const DRIVE: Harness = {
  name: 'Google Drive',
  cloud: CLOUDS.drive,
  reset() {
    drive = new FakeDrive();
    forgetTree();
    vi.stubGlobal('fetch', fetchThrough(drive));
  },
  async link() {
    const code = await requestCode(drive.clientId);
    drive.approve(code.userCode);
    const linked = await pollCode(code, drive.clientSecret);
    if (typeof linked === 'string') throw new Error(`not linked: ${linked}`);
  },
  put(path, data, modified) {
    drive.put(path, data, modified === undefined ? undefined : new Date(modified).toISOString());
    // As another device would: after this one last looked.
    forgetTree();
  },
  stored(path) {
    const file = drive.file(path);
    return file && { path: drive.pathOf(file)!, data: file.data, modified: Number(file.appProperties.writtenAt) || Date.parse(file.modifiedTime), id: file.id, rev: file.headRevisionId };
  },
  paths: () => drive.paths,
  calls: () => drive.calls,
  planning: ['files.list', 'files.get:media', 'files.get:media'],
  kept: (time) => time,
  config: (patch) => void saveDriveConfig(patch),
  syncedKey: 'overseer-console:drive:synced',
};

const CLOUDS_TESTED = [DROPBOX, DRIVE];

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  vi.stubGlobal('sessionStorage', new MemoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------
// Saves
// ---------------------------------------------------------------------

function saveDat(description: string): Uint8Array {
  const data = new Uint8Array(HEADER_SIZE + 16);
  const put = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) data[offset + i] = text.charCodeAt(i);
  };
  put(0, 'FALLOUT SAVE FILE');
  put(0x1d, 'Narg');
  put(0x3d, description);
  new DataView(data.buffer).setInt16(0x65, 7, false);
  put(0x73, 'ARTEMPLE.SAV');
  return data;
}

/** The files a game writes when it saves: SAVE.DAT plus one file per map. */
function save(slot: number, description: string, mtime: number, maps: Record<string, number[]> = {}): OverlayChanges {
  const dir = `data/SAVEGAME/SLOT${String(slot).padStart(2, '0')}`;
  const puts = [{ key: `${dir}/save.dat`.toLowerCase(), path: `${dir}/SAVE.DAT`, mtime, data: saveDat(description) }];
  for (const [name, bytes] of Object.entries(maps)) {
    puts.push({ key: `${dir}/${name}`.toLowerCase(), path: `${dir}/${name}`, mtime, data: new Uint8Array(bytes) });
  }
  return { puts, deletes: [] };
}

const T1 = Date.UTC(2026, 9, 10, 20, 0, 0, 250);
const T2 = Date.UTC(2026, 9, 11, 21, 30, 0, 500);

function standingOf(standings: SlotStanding[], slot: number): SlotStanding {
  return standings.find((item) => item.slot === slot)!;
}

describe('which cloud', () => {
  it('is none until one is linked, and the one linked last should two tabs have linked one each', async () => {
    DROPBOX.reset();
    expect(activeCloud()).toBeNull();
    await DROPBOX.link();
    expect(activeCloud()?.id).toBe('dropbox');
    await new Promise((resolve) => setTimeout(resolve, 5));
    DRIVE.reset();
    await DRIVE.link();
    expect(activeCloud()?.id).toBe('drive');
  });
});

describe.each(CLOUDS_TESTED)('saves in $name', (cloud) => {
  /** A second device: nothing stored, nothing remembered, linked to the same cloud. */
  async function anotherBrowser(): Promise<void> {
    await clearOverlay('fo2');
    await deleteVersions('fo2');
    localStorage.removeItem(cloud.syncedKey);
    forgetTree();
  }

  beforeEach(async () => {
    cloud.reset();
    await cloud.link();
    await anotherBrowser();
  });

  it('compares slot by slot, trusting what both sides last shared over the clocks', () => {
    const there = (slot: number, rev: string, savedAt: number) => ({ slot, file: `id:${slot}`, rev, savedAt, bytes: 1 });
    const standings = compareSaves(
      [
        { slot: 1, savedAt: T1 },
        { slot: 2, savedAt: T2 },
        { slot: 3, savedAt: T1 },
        { slot: 4, savedAt: T2 },
        { slot: 5, savedAt: T1 },
        { slot: 6, savedAt: T1 },
        { slot: 7, savedAt: T2 },
        { slot: 9, savedAt: T1 },
      ],
      [
        there(1, 'a', T1),
        there(2, 'b', T1),
        there(3, 'c', T2),
        there(4, 'd2', T1),
        there(5, 'e', T2),
        // Never synced: only the clocks can tell. Dropbox keeps whole seconds.
        there(6, 'f', Math.floor(T1 / 1000) * 1000),
        there(7, 'g', T1),
        there(8, 'h', T1),
      ],
      {
        1: { rev: 'a', savedAt: T1 },
        // Saved again here since.
        2: { rev: 'b', savedAt: T1 },
        // Replaced in the cloud since.
        3: { rev: 'c0', savedAt: T1 },
        // Replaced there by a save with an earlier clock: still the one that changed.
        4: { rev: 'd1', savedAt: T2 },
        // Both changed: the later save.
        5: { rev: 'e0', savedAt: 5 },
      },
    );
    expect(standings.map((item) => [item.slot, item.standing])).toEqual([
      [1, 'same'],
      [2, 'newer-here'],
      [3, 'newer-there'],
      [4, 'newer-there'],
      [5, 'newer-there'],
      [6, 'same'],
      [7, 'newer-here'],
      [8, 'only-there'],
      [9, 'only-here'],
    ]);
  });

  it('uploads a save as the zip the console exports, and then finds nothing to do', async () => {
    await commitWithHistory('fo2', save(3, 'before the temple', T1, { 'ARTEMPLE.SAV': [1, 2, 3] }));
    const [only] = await surveySaves('fo2');
    expect(only).toMatchObject({ slot: 3, standing: 'only-here' });
    await sendSave('fo2', only!);

    const stored = cloud.stored('/Saves/Fallout 2/SLOT03.zip')!;
    expect(stored.path).toBe('/Saves/Fallout 2/SLOT03.zip');
    expect(stored.modified).toBe(cloud.kept(T1));
    expect(Object.keys(unzipSync(stored.data))).toEqual(expect.arrayContaining(['SAVEGAME/SLOT03/SAVE.DAT', 'SAVEGAME/SLOT03/ARTEMPLE.SAV']));
    expect(await listCloudSaves('fo2')).toEqual([{ slot: 3, file: stored.id, rev: stored.rev, savedAt: cloud.kept(T1), bytes: stored.data.length }]);
    expect(isSynced('fo2', 3)).toBe(true);
    expect((await surveySaves('fo2')).map((item) => item.standing)).toEqual(['same']);
    // Nothing of the other game.
    expect(await surveySaves('fo1')).toEqual([]);
  });

  it('another browser fetches it whole, with the time it was saved', async () => {
    await commitWithHistory('fo2', save(3, 'before the temple', T1, { 'ARTEMPLE.SAV': [1, 2, 3] }));
    await sendSave('fo2', (await surveySaves('fo2'))[0]!);

    await anotherBrowser();
    const [there] = await surveySaves('fo2');
    expect(there!.standing).toBe('only-there');
    await fetchSave('fo2', there!);

    const [fetched] = await listSaves('fo2');
    expect(fetched).toMatchObject({ slot: 3, description: 'before the temple', savedAt: T1, files: 2, versions: 0 });
    expect((await surveySaves('fo2')).map((item) => item.standing)).toEqual(['same']);
  });

  it('a save made elsewhere replaces the one here, which is kept as a version', async () => {
    await commitWithHistory('fo2', save(3, 'before the temple', T1));
    await sendSave('fo2', (await surveySaves('fo2'))[0]!);

    // The other device plays on and uploads.
    await anotherBrowser();
    await fetchSave('fo2', (await surveySaves('fo2'))[0]!);
    await commitWithHistory('fo2', save(3, 'through the temple', T2));
    const newer = standingOf(await surveySaves('fo2'), 3);
    expect(newer.standing).toBe('newer-here');
    await sendSave('fo2', newer);

    // Back on the first one, which still holds the older save.
    await anotherBrowser();
    await commitWithHistory('fo2', save(3, 'before the temple', T1));
    const behind = standingOf(await surveySaves('fo2'), 3);
    expect(behind.standing).toBe('newer-there');
    await fetchSave('fo2', behind);

    expect((await listSaves('fo2'))[0]).toMatchObject({ description: 'through the temple', savedAt: T2, versions: 1 });
    expect((await listVersions('fo2', 3))[0]).toMatchObject({ cause: cloud.cloud.cause, header: { description: 'before the temple' } });
  });

  it('will not upload over a save another device put there meanwhile', async () => {
    await commitWithHistory('fo2', save(3, 'mine', T1));
    const seen = (await surveySaves('fo2'))[0]!;
    cloud.put('/Saves/Fallout 2/SLOT03.zip', 'theirs');
    await expect(sendSave('fo2', seen)).rejects.toSatisfy((err) => err instanceof CloudError && err.conflict);
    expect(isSynced('fo2', 3)).toBe(false);
    expect(new TextDecoder().decode(cloud.stored('/Saves/Fallout 2/SLOT03.zip')!.data)).toBe('theirs');
  });

  it('leaves the slot alone when the zip in the cloud is not a save for it', async () => {
    await commitWithHistory('fo2', save(4, 'mine', T1));
    const other = zipSync({ 'SAVEGAME/SLOT03/SAVE.DAT': saveDat('another slot') });
    cloud.put('/Saves/Fallout 2/SLOT04.zip', other, T2);
    cloud.put('/Saves/Fallout 2/SLOT05.zip', 'not a zip at all', T2);
    cloud.put('/Saves/Fallout 2/notes.txt', 'ignored');

    const standings = await surveySaves('fo2');
    expect(standings.map((item) => [item.slot, item.standing])).toEqual([
      [4, 'newer-there'],
      [5, 'only-there'],
    ]);
    await expect(fetchSave('fo2', standingOf(standings, 4))).rejects.toThrow(new RegExp(`SLOT04\\.zip in ${cloud.name} could not be used.*does not hold SLOT04`));
    await expect(fetchSave('fo2', standingOf(standings, 5))).rejects.toThrow(new RegExp(`SLOT05\\.zip in ${cloud.name} could not be used.*not a zip archive`));
    expect(await listSaves('fo2')).toMatchObject([{ slot: 4, description: 'mine', versions: 0 }]);
  });

  it('takes the time from the cloud for a zip that does not say when it was saved', async () => {
    cloud.put('/Saves/Fallout 2/SLOT07.zip', zipSync({ 'SLOT07/SAVE.DAT': saveDat('from a desktop install') }), T2);
    await fetchSave('fo2', (await surveySaves('fo2'))[0]!);
    expect((await listSaves('fo2'))[0]).toMatchObject({ slot: 7, savedAt: cloud.kept(T2) });
    expect((await surveySaves('fo2'))[0]!.standing).toBe('same');
  });

  it('erasing a synced save erases it in the cloud too, unless that holds another save by now', async () => {
    await commitWithHistory('fo2', save(3, 'one', T1));
    await commitWithHistory('fo2', save(5, 'two', T1));
    for (const item of await surveySaves('fo2')) await sendSave('fo2', item);

    await deleteSave('fo2', 3);
    expect(await eraseCloudSave('fo2', 3)).toBe('erased');
    expect(cloud.stored('/Saves/Fallout 2/SLOT03.zip')).toBeUndefined();

    cloud.put('/Saves/Fallout 2/SLOT05.zip', 'put there by another device');
    await deleteSave('fo2', 5);
    expect(await eraseCloudSave('fo2', 5)).toBe('kept');
    expect(cloud.stored('/Saves/Fallout 2/SLOT05.zip')).toBeDefined();
    expect(isSynced('fo2', 5)).toBe(false);

    // Never synced: nothing to do, and nothing asked of the cloud.
    const calls = cloud.calls().length;
    expect(await eraseCloudSave('fo2', 9)).toBe('unknown');
    expect(cloud.calls()).toHaveLength(calls);
  });

  it('keeps saves where the player said to', async () => {
    cloud.config({ savesFolder: '/Vault 13/Backups' });
    await commitWithHistory('fo1', { puts: save(1, 'water chip', T1).puts, deletes: [] });
    await sendSave('fo1', (await surveySaves('fo1'))[0]!);
    expect(cloud.paths()).toEqual(['/Vault 13/Backups/Fallout/SLOT01.zip']);
    await clearOverlay('fo1');
  });
});

describe.each(CLOUDS_TESTED)('saves kept in sync with $name', (cloud) => {
  const zipOf = (slot: number) => `/Saves/Fallout 2/SLOT${String(slot).padStart(2, '0')}.zip`;
  const T3 = T2 + 3_600_000;

  /** Another device's save, sent by its console. */
  function fromElsewhere(slot: number, description: string, at: number): void {
    const dir = `SAVEGAME/SLOT${String(slot).padStart(2, '0')}`;
    const info = { version: 1, game: 'fo2', times: { [`${slot}/save.dat`]: at } };
    cloud.put(zipOf(slot), zipSync({ [`${dir}/SAVE.DAT`]: saveDat(description), 'overseer.json': strToU8(JSON.stringify(info)) }), at);
  }

  /** What the cloud's zip of a slot is a save of. */
  function inCloud(slot: number): string | undefined {
    const stored = cloud.stored(zipOf(slot));
    return stored && parseSaveHeader(Object.entries(unzipSync(stored.data)).find(([name]) => name.endsWith('SAVE.DAT'))![1])!.description;
  }

  const here = async () => Object.fromEntries((await listSaves('fo2')).map((item) => [item.slot, item.description]));
  const sync = async (hooks: SyncHooks = {}) => (await syncGames(['fo2'], hooks)).get('fo2')!;

  beforeEach(async () => {
    cloud.reset();
    await cloud.link();
    for (const game of ['fo1', 'fo2']) {
      await clearOverlay(game);
      await deleteVersions(game);
    }
    localStorage.removeItem(cloud.syncedKey);
    forgetTree();
  });

  it('sends what is new here and fetches what is new there, the latest first, and then has nothing to do', async () => {
    await commitWithHistory('fo2', save(1, 'mine', T1));
    await commitWithHistory('fo2', save(2, 'mine too', T3));
    await commitWithHistory('fo1', save(1, 'water chip', T1));
    fromElsewhere(4, 'theirs', T2);

    const moved: string[] = [];
    const arrived: number[] = [];
    const results = await syncGames(['fo1', 'fo2'], {
      moving: (move, game, slot, nth, of) => moved.push(`${nth}/${of} ${move} ${game} ${slot}`),
      arrived: (_, slot) => arrived.push(slot),
    });
    expect(moved.slice(0, 2)).toEqual(['1/4 send fo2 2', '2/4 fetch fo2 4']);
    expect(arrived).toEqual([4]);
    expect(results.get('fo2')).toEqual({ sent: [2, 1], fetched: [4], asks: [], problems: [], complete: true });
    expect(results.get('fo1')).toMatchObject({ sent: [1], fetched: [] });
    expect(await here()).toEqual({ 1: 'mine', 2: 'mine too', 4: 'theirs' });
    expect([inCloud(1), inCloud(2)]).toEqual(['mine', 'mine too']);
    expect(cloud.paths()).toContain('/Saves/Fallout/SLOT01.zip');

    // Nothing changed: one look at the cloud for both games, and that is all.
    const calls = cloud.calls().length;
    expect(await sync()).toEqual({ sent: [], fetched: [], asks: [], problems: [], complete: true });
    expect(cloud.calls().slice(calls)).toHaveLength(1);
  });

  it('carries a slot back and forth between two devices', async () => {
    await commitWithHistory('fo2', save(3, 'here first', T1));
    await sync();
    fromElsewhere(3, 'then there', T2);
    expect(await sync()).toMatchObject({ sent: [], fetched: [3] });
    expect(await here()).toEqual({ 3: 'then there' });
    // What it replaced is one roll back away.
    expect((await listVersions('fo2', 3))[0]).toMatchObject({ cause: cloud.cloud.cause, header: { description: 'here first' } });
    await commitWithHistory('fo2', save(3, 'and here again', T3));
    expect(await sync()).toMatchObject({ sent: [3], fetched: [] });
    expect(inCloud(3)).toBe('and here again');
  });

  it('a slot saved on both devices is left to the player, and neither choice loses a save', async () => {
    for (const slot of [3, 5]) await commitWithHistory('fo2', save(slot, 'shared', T1));
    await sync();
    for (const slot of [3, 5]) {
      await commitWithHistory('fo2', save(slot, 'mine', T3 + slot * 60_000));
      fromElsewhere(slot, 'theirs', T2);
    }
    const { sent, fetched, asks, complete } = await sync();
    expect({ sent, fetched, complete }).toEqual({ sent: [], fetched: [], complete: false });
    // In the order of their slots, whichever was saved last.
    expect(asks.map((item) => item.slot)).toEqual([3, 5]);
    expect(await here()).toEqual({ 3: 'mine', 5: 'mine' });
    expect([inCloud(3), inCloud(5)]).toEqual(['theirs', 'theirs']);
    // It can be looked at before it is chosen.
    expect(parseSaveHeader((await readCloudSave(asks[0]!))!)).toMatchObject({ description: 'theirs' });
    expect(await here()).toEqual({ 3: 'mine', 5: 'mine' });

    await keepSave('fo2', asks[0]!);
    await fetchSave('fo2', asks[1]!);
    expect(await here()).toEqual({ 3: 'mine', 5: 'theirs' });
    expect([inCloud(3), inCloud(5)]).toEqual(['mine', 'theirs']);
    expect((await listVersions('fo2', 3)).map((version) => [version.header.description, version.cause])).toEqual([
      ['theirs', 'passed'],
      ['shared', 'save'],
    ]);
    expect((await listVersions('fo2', 5)).map((version) => [version.header.description, version.cause])).toEqual([
      ['mine', cloud.cloud.cause],
      ['shared', 'save'],
    ]);
    expect(await sync()).toMatchObject({ sent: [], fetched: [], asks: [] });
  });

  it('asks as well where the two never held the same, and can replace what is no save', async () => {
    await commitWithHistory('fo2', save(3, 'mine', T1));
    await commitWithHistory('fo2', save(4, 'mine', T1));
    fromElsewhere(3, 'theirs', T2);
    cloud.put(zipOf(4), 'not a zip at all', T2);
    const { asks } = await sync();
    expect(asks.map((item) => item.slot)).toEqual([3, 4]);
    expect(await readCloudSave(asks[1]!)).toBeNull();
    await keepSave('fo2', asks[1]!);
    expect(inCloud(4)).toBe('mine');
    expect(await listVersions('fo2', 4)).toEqual([]);
  });

  it('knows a save that arrived in the cloud for its own, though the page was closed before it heard', async () => {
    await commitWithHistory('fo2', save(3, 'first', T1));
    await sync();
    await commitWithHistory('fo2', save(3, 'second', T2));
    // The answer never comes: the page is gone by then.
    const line = globalThis.fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      const answer = await line(...args);
      return /upload/.test(String(args[0])) ? new Promise<never>(() => undefined) : answer;
    });
    void pushSave('fo2', 3);
    await vi.waitFor(() => expect(inCloud(3)).toBe('second'));
    vi.stubGlobal('fetch', line);
    forgetTree();

    // Saved once more before anybody looked: the two still tell one story.
    await commitWithHistory('fo2', save(3, 'third', T3));
    expect(await sync()).toMatchObject({ sent: [3], asks: [] });
    expect(inCloud(3)).toBe('third');
  });

  it('does not bring back what was erased here, and erases it there once the cloud can be reached', async () => {
    await commitWithHistory('fo2', save(3, 'done with', T1));
    await commitWithHistory('fo2', save(5, 'done with', T1));
    await sync();
    for (const slot of [3, 5]) await deleteSave('fo2', slot);
    const line = globalThis.fetch;
    vi.useFakeTimers();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    const erasing = Promise.allSettled([eraseCloudSave('fo2', 3), eraseCloudSave('fo2', 5)]);
    await vi.runAllTimersAsync();
    expect((await erasing).map((outcome) => outcome.status)).toEqual(['rejected', 'rejected']);
    vi.useRealTimers();
    vi.stubGlobal('fetch', line);
    // Meanwhile the other device saved in one of them.
    fromElsewhere(5, 'played on', T2);

    expect(await sync()).toMatchObject({ sent: [], fetched: [5] });
    expect(await here()).toEqual({ 5: 'played on' });
    expect(inCloud(3)).toBeUndefined();
    expect(await sync()).toMatchObject({ sent: [], fetched: [] });
  });

  it('keeps a save that was erased in the cloud, and sends it again only once it is saved again', async () => {
    await commitWithHistory('fo2', save(3, 'kept here', T1));
    await sync();
    await cloud.cloud.remove(zipOf(3), cloud.stored(zipOf(3))!.rev);
    expect(await sync()).toMatchObject({ sent: [], complete: false });
    expect(await here()).toEqual({ 3: 'kept here' });
    expect(inCloud(3)).toBeUndefined();
    await commitWithHistory('fo2', save(3, 'saved again', T2));
    expect(await sync()).toMatchObject({ sent: [3], complete: true });
  });

  it('brings back the saves a browser has lost', async () => {
    for (const slot of [1, 2]) await commitWithHistory('fo2', save(slot, `slot ${slot}`, T1));
    await sync();
    // Cleared to make room, while what was noted about them is still there.
    await clearOverlay('fo2');
    await deleteVersions('fo2');
    expect(await sync()).toMatchObject({ sent: [], fetched: [1, 2] });
    expect(await here()).toEqual({ 1: 'slot 1', 2: 'slot 2' });
  });

  it('goes on past a zip that is no save, and leaves a game that is running alone', async () => {
    fromElsewhere(1, 'fine', T1);
    cloud.put(zipOf(2), 'not a zip at all', T3);
    expect(await sync({ running: () => Promise.resolve(true) })).toMatchObject({ fetched: [] });
    const { fetched, problems } = await sync();
    expect(fetched).toEqual([1]);
    expect(problems).toEqual([expect.stringMatching(/^SLOT02\.zip in .* could not be used\./)]);
  });

  it('a game that is running sends each save, unless another device was there first', async () => {
    await commitWithHistory('fo2', save(7, 'quick save', T1));
    expect(await pushSave('fo2', 7)).toBe(true);
    await commitWithHistory('fo2', save(7, 'quicker', T2));
    expect(await pushSave('fo2', 7)).toBe(true);
    expect(inCloud(7)).toBe('quicker');

    fromElsewhere(7, 'theirs', T3);
    fromElsewhere(8, 'an autosave of theirs', T3);
    expect(await newerThere('fo2')).toEqual([7, 8]);
    await commitWithHistory('fo2', save(7, 'mine', T3 + 60_000));
    expect(await pushSave('fo2', 7)).toBe(false);
    expect(inCloud(7)).toBe('theirs');
    expect(await here()).toEqual({ 7: 'mine' });
  });

  it('does not trip over a slot erased while it is at work, and nothing of it comes back', async () => {
    for (const slot of [1, 2, 3]) await commitWithHistory('fo2', save(slot, `slot ${slot}`, T1 + slot));
    // Slot 3 goes first. While it is on its way, slot 2 is erased.
    const line = globalThis.fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      if (/upload/.test(String(args[0]))) {
        vi.stubGlobal('fetch', line);
        await deleteSave('fo2', 2);
      }
      return line(...args);
    });
    expect(await sync()).toMatchObject({ sent: [3, 1], fetched: [], asks: [], problems: [], complete: true });
    expect(inCloud(2)).toBeUndefined();
    expect(await sync()).toMatchObject({ sent: [], fetched: [] });
    expect(await here()).toEqual({ 1: 'slot 1', 3: 'slot 3' });
  });

  it('sends what a page left behind, without asking the cloud when there is nothing of the kind', async () => {
    await commitWithHistory('fo2', save(7, 'quick save', T1));
    fromElsewhere(2, 'theirs', T2);
    // The game runs: what is newer there stays there.
    expect(await sendRest('fo2')).toMatchObject({ sent: [7], fetched: [] });
    expect(inCloud(7)).toBe('quick save');
    const calls = cloud.calls().length;
    expect(await sendRest('fo2')).toBeNull();
    expect(cloud.calls()).toHaveLength(calls);
  });

  it('starts afresh in another folder, whatever the last one held', async () => {
    await commitWithHistory('fo2', save(3, 'the newest', T3));
    await commitWithHistory('fo2', save(4, 'only here', T1));
    await sync();
    cloud.config({ savesFolder: '/Backups' });
    cloud.put('/Backups/Fallout 2/SLOT03.zip', zipSync({ 'SAVEGAME/SLOT03/SAVE.DAT': saveDat('an old one') }), T1);
    const { sent, fetched, asks } = await sync();
    expect({ sent, fetched }).toEqual({ sent: [4], fetched: [] });
    expect(asks.map((item) => item.slot)).toEqual([3]);
    expect(await here()).toEqual({ 3: 'the newest', 4: 'only here' });
  });

  it('finds the saves also where they lie among the games', async () => {
    cloud.config({ savesFolder: '' });
    await commitWithHistory('fo2', save(1, 'mine', T1));
    cloud.put('/Fallout 2/SLOT02.zip', zipSync({ 'SAVEGAME/SLOT02/SAVE.DAT': saveDat('theirs') }), T2);
    expect(await sync()).toMatchObject({ sent: [1], fetched: [2] });
    expect(cloud.paths()).toEqual(['/Fallout 2/SLOT01.zip', '/Fallout 2/SLOT02.zip']);
  });
});

describe('save archives', () => {
  beforeEach(async () => {
    await clearOverlay('fo2');
    await deleteVersions('fo2');
  });

  it('refuses file names that climb out of their slot', async () => {
    const archive = zipSync({ 'SAVEGAME/SLOT01/SAVE.DAT': saveDat('fine'), 'SAVEGAME/SLOT01/../../../fallout2.cfg': strToU8('[system]') });
    await expect(readSaveArchive('fo2', new Blob([archive]))).rejects.toThrow(/file name the console does not accept/);
    expect(await listSaves('fo2')).toEqual([]);
  });

  it('counts an imported save as saved now, unless asked to keep its time', async () => {
    await commitWithHistory('fo2', save(2, 'old', T1, { 'ARCAVES.SAV': [9] }));
    const exported = await exportSaves('fo2');
    const packed = await packSlot('fo2', 2);
    expect(packed!.savedAt).toBe(T1);
    await clearOverlay('fo2');

    const before = Date.now();
    await (await readSaveArchive('fo2', exported)).commit();
    expect((await listSaves('fo2'))[0]!.savedAt).toBeGreaterThanOrEqual(before);

    // An archive made for the cloud says when; one exported by hand leaves it to whoever asks.
    await (await readSaveArchive('fo2', new Blob([packed!.data as Uint8Array<ArrayBuffer>]), { keepTimes: true })).commit();
    expect((await listSaves('fo2'))[0]).toMatchObject({ savedAt: T1, files: 2 });
    await (await readSaveArchive('fo2', exported, { keepTimes: true, writtenAt: T2 })).commit();
    expect((await listSaves('fo2'))[0]).toMatchObject({ savedAt: T2, files: 2 });
  });

  it("refuses a save the game's engine cannot load", async () => {
    /** As the engines write it: version 1.1 (Fallout) or 1.2 (Fallout 2), release R. */
    const by = (minor: number) => {
      const data = saveDat('vault 13');
      const view = new DataView(data.buffer);
      view.setInt16(0x18, 1, false);
      view.setInt16(0x1a, minor, false);
      data[0x1c] = 'R'.charCodeAt(0);
      return data;
    };
    const fallout = new Blob([zipSync({ 'SAVEGAME/SLOT01/SAVE.DAT': by(1) })]);
    const fallout2 = new Blob([zipSync({ 'SAVEGAME/SLOT01/SAVE.DAT': by(2) })]);
    await expect(readSaveArchive('fo2', fallout)).rejects.toThrow('SLOT01 in that archive is a save of Fallout. Fallout 2 cannot load it.');
    await expect(readSaveArchive('fo1', fallout2)).rejects.toThrow('SLOT01 in that archive is a save of Fallout 2. Fallout cannot load it.');
    expect((await readSaveArchive('fo1', fallout)).slots).toEqual([1]);
    expect((await readSaveArchive('fo2', fallout2)).slots).toEqual([1]);
  });

  it('leaves out what a Mac or Windows puts in a zipped folder', async () => {
    const archive = zipSync({
      'SAVEGAME/SLOT03/SAVE.DAT': saveDat('junk'),
      'SAVEGAME/SLOT03/.DS_Store': new Uint8Array(8),
      'SAVEGAME/SLOT03/Thumbs.db': new Uint8Array(8),
      'SAVEGAME/SLOT03/._SAVE.DAT': new Uint8Array(8),
      '__MACOSX/SAVEGAME/SLOT03/._SAVE.DAT': new Uint8Array(8),
    });
    await (await readSaveArchive('fo2', new Blob([archive]))).commit();
    expect((await listSaves('fo2'))[0]).toMatchObject({ slot: 3, files: 1 });
  });

  it('packs nothing for a slot without a readable save', async () => {
    expect(await packSlot('fo2', 6)).toBeNull();
  });

  it('takes one slot out of an archive of several', async () => {
    const archive = new Blob([zipSync({ 'SLOT01/SAVE.DAT': saveDat('one'), 'SLOT02/SAVE.DAT': saveDat('two') })]);
    expect((await readSaveArchive('fo2', archive)).slots).toEqual([1, 2]);
    expect((await readSaveArchive('fo2', archive, { only: 2 })).slots).toEqual([2]);
    await expect(readSaveArchive('fo2', archive, { only: 3 })).rejects.toThrow(/does not hold SLOT03/);
  });
});

// ---------------------------------------------------------------------
// Games and mods
// ---------------------------------------------------------------------

/** A Fallout 2 archive: the last four bytes hold the size of the whole file. */
function dat2(size = 64): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(size);
  const view = new DataView(data.buffer);
  view.setUint32(size - 8, 16, true);
  view.setUint32(size - 4, size, true);
  return data;
}

/** The files of a Fallout 2 folder, by their names in it. */
function fallout2(): Record<string, Uint8Array | string> {
  return {
    'master.dat': dat2(4096),
    'critter.dat': dat2(),
    'patch000.dat': dat2(),
    'fallout2.cfg': '[system]\r\nlanguage=german\r\n',
    'fallout2.exe': 'not wanted',
    'sound/music/01hub.acm': 'music',
  };
}

describe.each(CLOUDS_TESTED)('games in $name', (cloud) => {
  beforeEach(async () => {
    cloud.reset();
    await cloud.link();
  });

  function putFallout2(folder: string): void {
    for (const [name, data] of Object.entries(fallout2())) cloud.put(`${folder}/${name}`, data);
    cloud.put(`${folder}/data/SAVEGAME/SLOT01/SAVE.DAT`, saveDat('came with the folder'), Date.UTC(2026, 8, 30, 10));
  }

  it('finds the game wherever its folder was put, reading only what planning needs', async () => {
    putFallout2('/My Games/Fallout 2');
    cloud.put('/Saves/Fallout 2/SLOT03.zip', 'a save, not a game');
    forgetTree();
    const before = cloud.calls().length;

    const plan = await planImport(await cloudGameFiles('fo2'), 'fo2');
    expect(plan.game).toBe('fo2');
    expect(plan.root).toBe('My Games/Fallout 2');
    expect(plan.entries.map((entry) => entry.path).sort()).toEqual(['critter.dat', 'master.dat', 'patch000.dat', 'sound/music/01hub.acm']);
    expect(plan.totalBytes).toBe(4096 + 64 + 64 + 5);
    expect(plan.language).toBe('german');
    expect(plan.saves.map((entry) => [entry.path, entry.file.lastModified])).toEqual([['data/SAVEGAME/SLOT01/SAVE.DAT', Date.UTC(2026, 8, 30, 10)]]);
    expect(cloud.calls().slice(before)).toEqual(cloud.planning);

    // The files themselves are read piece by piece, when the copy asks.
    const master = plan.entries.find((entry) => entry.path === 'master.dat')!.file;
    expect(new Uint8Array(await master.slice(4088, 9999).arrayBuffer())).toHaveLength(8);
    expect(new Uint8Array(await master.slice(10, 10).arrayBuffer())).toHaveLength(0);
    expect(new Uint8Array(await master.arrayBuffer())).toEqual(dat2(4096));
  });

  it('finds a game kept as a zip at the top of the games folder', async () => {
    const zip = zipSync(Object.fromEntries(Object.entries(fallout2()).map(([name, data]) => [`Fallout 2/${name}`, typeof data === 'string' ? strToU8(data) : data])));
    cloud.put('/Fallout 2.zip', zip);
    // A zip deeper in, or among the saves, is no game's.
    cloud.put('/Extras/manual.zip', 'not opened');
    const plan = await planImport(await cloudGameFiles('fo2'), 'fo2');
    expect(plan.root).toBe('Fallout 2');
    expect(plan.entries.map((entry) => entry.path).sort()).toEqual(['critter.dat', 'master.dat', 'patch000.dat', 'sound/music/01hub.acm']);
    expect(new Uint8Array(await plan.entries.find((entry) => entry.path === 'master.dat')!.file.arrayBuffer())).toEqual(dat2(4096));
  });

  it('looks only below the folder the player set', async () => {
    putFallout2('/Elsewhere/Fallout 2');
    putFallout2('/Games/Fallout 2');
    cloud.config({ gamesFolder: '/Games' });
    expect((await planImport(await cloudGameFiles('fo2'), 'fo2')).root).toBe('Fallout 2');
  });

  it('says where it looked when there is nothing to find', async () => {
    cloud.put('/Saves/Fallout 2/SLOT03.zip', 'a save, not a game');
    await expect(cloudGameFiles('fo2')).rejects.toSatisfy((err) => err instanceof ImportError && err.message.startsWith(`No MASTER.DAT in ${cloud.cloud.home} in your ${cloud.name}`));
    cloud.config({ gamesFolder: '/Games' });
    await expect(cloudGameFiles('fo2')).rejects.toSatisfy((err) => err instanceof ImportError && /There is no folder \/Games/.test(err.message));
  });

  it('lists the mods in the Mods folder, a zip or a folder each, and hands one over', async () => {
    cloud.put('/Mods/Fallout1in2.zip', zipSync({ 'Fallout1in2/mods/fo1_base.dat': strToU8('base') }));
    cloud.put('/Mods/Some Mod/mods/some.dat', 'some');
    cloud.put('/Mods/Some Mod/readme.txt', 'about it');
    // A loose file among the mods is none of them.
    cloud.put('/Mods/readme.txt', 'what is in here');
    const mods = await listCloudMods();
    expect(mods.map(({ name, zip, files }) => ({ name, zip, files }))).toEqual([
      { name: 'Fallout1in2.zip', zip: true, files: 1 },
      { name: 'Some Mod', zip: false, files: 2 },
    ]);
    expect((await cloudModFiles('Fallout1in2.zip')).map((file) => file.path)).toEqual(['Fallout1in2/mods/fo1_base.dat']);
    expect((await cloudModFiles('Some Mod')).map((file) => file.path).sort()).toEqual(['Some Mod/mods/some.dat', 'Some Mod/readme.txt']);
    await expect(cloudModFiles('Gone.zip')).rejects.toBeInstanceOf(ImportError);
  });

  it('has no mods while there is no Mods folder', async () => {
    expect(await listCloudMods()).toEqual([]);
  });
});

// ---------------------------------------------------------------------
// Put in your cloud
// ---------------------------------------------------------------------

/** Files as a folder picked on this device hands them over. */
function picked(files: Record<string, Uint8Array | string>, folder: string): SourceFile[] {
  return Object.entries(files).map(([name, data]) => ({
    path: `${folder}/${name}`,
    file: new File([typeof data === 'string' ? data : (data as Uint8Array<ArrayBuffer>)], name.split('/').pop()!, { lastModified: T1 }),
  }));
}

describe.each(CLOUDS_TESTED)('putting a game or a mod in $name', (cloud) => {
  beforeEach(async () => {
    cloud.reset();
    await cloud.link();
  });

  it('packs a game folder into one zip that a game deck then finds there', async () => {
    const progress: PutProgress[] = [];
    const plan = await planPut(picked({ ...fallout2(), 'Thumbs.db': 'junk' }, 'Fallout 2'), 'game');
    expect(plan).toMatchObject({ kind: 'game', name: 'Fallout 2.zip', path: '/Fallout 2.zip', existing: null });
    const stored = await runPut(plan, (step) => progress.push(step));
    expect(stored).toMatchObject({ name: 'Fallout 2.zip', path: '/Fallout 2.zip' });
    expect(progress.some((step) => step.phase === 'packing')).toBe(true);
    expect(progress.at(-1)).toMatchObject({ phase: 'sending', doneBytes: stored.size, totalBytes: stored.size });

    // What arrived is a zip of the folder as it was picked, junk left out.
    const zip = unzipSync(cloud.stored('/Fallout 2.zip')!.data);
    expect(Object.keys(zip).sort()).toEqual(['Fallout 2/critter.dat', 'Fallout 2/fallout2.cfg', 'Fallout 2/fallout2.exe', 'Fallout 2/master.dat', 'Fallout 2/patch000.dat', 'Fallout 2/sound/music/01hub.acm']);
    expect(zip['Fallout 2/master.dat']).toEqual(dat2(4096));

    // Another device's deck loads it from there.
    forgetTree();
    const plan2 = await planImport(await cloudGameFiles('fo2'), 'fo2');
    expect(plan2).toMatchObject({ game: 'fo2', root: 'Fallout 2', language: 'german' });
  });

  it('puts a mod zip in the Mods folder as it is, and asks before it replaces one', async () => {
    const zip = zipSync({ 'Fallout1in2/mods/fo1_base.dat': strToU8('base') });
    const sources = [{ path: 'Fallout1in2.zip', file: new File([zip], 'Fallout1in2.zip', { lastModified: T1 }) }];
    const plan = await planPut(sources, 'mod');
    expect(plan).toMatchObject({ name: 'Fallout1in2.zip', path: '/Mods/Fallout1in2.zip', files: null, existing: null });
    await runPut(plan, () => undefined);
    expect(cloud.stored('/Mods/Fallout1in2.zip')!.data).toEqual(zip);
    expect((await listCloudMods()).map((mod) => mod.name)).toEqual(['Fallout1in2.zip']);

    // Once there, the next one of that name is said to replace it.
    forgetTree();
    const again = await planPut([{ path: 'Fallout1in2.zip', file: new File(['newer'], 'Fallout1in2.zip') }], 'mod');
    expect(again.existing).toMatchObject({ name: 'Fallout1in2.zip', size: zip.length });
    await runPut(again, () => undefined);
    expect(new TextDecoder().decode(cloud.stored('/Mods/Fallout1in2.zip')!.data)).toBe('newer');
    expect(cloud.paths()).toEqual(['/Mods/Fallout1in2.zip']);
  });

  it('will not put a game that holds no game, or one there is no room for', async () => {
    await expect(planPut(picked({ 'readme.txt': 'hello' }, 'Not a game'), 'game')).rejects.toThrow(/There is no MASTER\.DAT in what you picked/);
    await expect(planPut([{ path: 'empty.zip', file: new File([zipSync({ 'a.txt': strToU8('a') })], 'empty.zip') }], 'game')).rejects.toThrow(/There is no MASTER\.DAT in empty\.zip/);
    if (cloud === DROPBOX) dropbox.allocated = 1000;
    else drive.limit = 1000;
    await expect(planPut(picked(fallout2(), 'Fallout 2'), 'game')).rejects.toThrow(new RegExp(`Your ${cloud.name} has .* free, and this game needs`));
  });

  it('can be stopped, and leaves nothing half there', async () => {
    const stopper = new AbortController();
    const plan = await planPut(picked(fallout2(), 'Fallout 2'), 'game');
    const run = runPut(
      plan,
      (step) => {
        if (step.phase === 'packing') stopper.abort();
      },
      stopper.signal,
    );
    await expect(run).rejects.toSatisfy((err) => err instanceof DOMException && err.name === 'AbortError');
    expect(cloud.paths()).toEqual([]);
  });
});

describe('the zips the console packs', () => {
  it('open again, also in the 64-bit form for what is larger than 4 GB', async () => {
    const { packZip } = await import('../../src/lib/zipwriter');
    const files = [
      { path: 'Fallout 2/master.dat', file: new Blob([dat2(5000)]), modified: T1 },
      { path: 'Fallout 2/sound/music/ödland.acm', file: new Blob(['music']), modified: T2 },
      { path: 'Fallout 2/empty.txt', file: new Blob([]), modified: T2 },
    ];
    for (const zip64 of [false, true]) {
      const zip = await packZip(files, { zip64 });
      const bytes = new Uint8Array(await zip.arrayBuffer());
      // fflate checks every checksum.
      const unzipped = unzipSync(bytes);
      expect(Object.keys(unzipped)).toEqual(['Fallout 2/master.dat', 'Fallout 2/sound/music/ödland.acm', 'Fallout 2/empty.txt']);
      expect(unzipped['Fallout 2/master.dat']).toEqual(dat2(5000));
      // And the console's own reader, which picks files out where they lie.
      const opened = await openArchives([{ path: 'Fallout 2.zip', file: Object.assign(zip, { lastModified: 0 }) }]);
      expect(opened.map((file) => [file.path, file.file.size])).toEqual([
        ['Fallout 2/master.dat', 5000],
        ['Fallout 2/sound/music/ödland.acm', 5],
        ['Fallout 2/empty.txt', 0],
      ]);
      expect(await opened[1]!.file.text()).toBe('music');
    }
  });
});
