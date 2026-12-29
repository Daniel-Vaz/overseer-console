import { beforeAll, describe, expect, it } from 'vitest';
import {
  CLASSIC_SCREEN,
  buildConfigFiles,
  chooseScreen,
  highScreen,
  musicPath,
  sfallLightsAtKey,
  wantsEngineData,
  wantsLights,
  wideScreen,
  withSfallLights,
} from '../../src/lib/engine/config';
import { registerMod, type GameId } from '../../src/lib/games';
import { Ini } from '../../src/lib/ini';
import type { Manifest } from '../../src/lib/storage/manifest';
import { mountGame } from '../../src/lib/storage/mount';

beforeAll(() => {
  registerMod({ id: 'ettu', known: 'ettu', title: 'Fallout Et Tu', base: 'fo2', donor: 'fo1' });
});

function manifest(game: GameId, paths: string[], installConfig?: string): Manifest {
  return {
    version: 1,
    game,
    install: 'itest',
    importedAt: 0,
    totalBytes: 0,
    datFormat: game === 'fo1' ? 'dat1' : 'dat2',
    files: paths.map((path) => ({ path, size: 1, pack: [0, 1] })),
    dirs: [],
    installConfig,
  };
}

describe('wideScreen', () => {
  it('keeps the original height and widens to the window shape', () => {
    expect(wideScreen(1920, 1080)).toEqual({ width: 854, height: 480 });
    expect(wideScreen(1440, 900)).toEqual({ width: 768, height: 480 });
  });

  it('never goes below the classic picture or above the cap', () => {
    expect(wideScreen(600, 900)).toEqual(CLASSIC_SCREEN);
    expect(wideScreen(5120, 1440)).toEqual({ width: 1280, height: 480 });
    expect(wideScreen(1000, 0)).toEqual(CLASSIC_SCREEN);
  });
});

describe('highScreen', () => {
  it('is half as tall again as the original, and as wide as the window', () => {
    expect(highScreen(1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(highScreen(1440, 900)).toEqual({ width: 1152, height: 720 });
    expect(highScreen(600, 900)).toEqual({ width: 960, height: 720 });
    expect(highScreen(5120, 1440)).toEqual({ width: 1280, height: 720 });
  });
});

describe('chooseScreen', () => {
  const window = { width: 1920, height: 1080 };

  it('follows the picture setting, whichever game it is', () => {
    expect(chooseScreen('classic', window)).toEqual(CLASSIC_SCREEN);
    expect(chooseScreen('wide', window)).toEqual({ width: 854, height: 480 });
    expect(chooseScreen('high', window)).toEqual({ width: 1280, height: 720 });
  });
});

describe('sfallLightsAtKey', () => {
  it("is on where a mod's sfall settings light things up at the console's key", () => {
    // As Fallout Fixt's ddraw.ini has it, comments and line ends included.
    expect(sfallLightsAtKey('[Input]\r\n;A key (LShift) to press\r\nToggleItemHighlightsKey=42\r\n')).toBe(true);
    expect(sfallLightsAtKey('[Input]\nToggleItemHighlightsKey=0x2A\n')).toBe(true);
  });

  it('is off for another key, none, or no settings', () => {
    expect(sfallLightsAtKey('[Input]\nToggleItemHighlightsKey=54\n')).toBe(false);
    expect(sfallLightsAtKey('[Input]\nToggleItemHighlightsKey=0\n')).toBe(false);
    expect(sfallLightsAtKey('[Misc]\nDialogueFix=1\n')).toBe(false);
    expect(sfallLightsAtKey(undefined)).toBe(false);
  });
});

describe('withSfallLights', () => {
  it("gives Fallout the console's key, and none of sfall's rules with it", () => {
    const text = withSfallLights(undefined)!;
    expect(sfallLightsAtKey(text)).toBe(true);
    const ini = Ini.parse(text);
    expect(ini.get('Input', 'TurnHighlightContainers')).toBe('1');
    // What the engine takes for switched on where a ddraw.ini does not say (see its sfall_config.cc): Fallout had none of it.
    expect(ini.get('Misc', 'DialogueFix')).toBe('0');
    expect(ini.get('Misc', 'BonusHtHDamageFix')).toBe('0');
    expect(ini.get('Input', 'MiddleMouse')).toBe('0');
  });

  it("leaves the rest of a mod's own file as it is", () => {
    const ini = Ini.parse(withSfallLights('[Misc]\r\nFreeWeight=1\r\n[Speed]\r\nEnable=1\r\n[Input]\r\nMiddleMouse=0x30\r\nToggleItemHighlightsKey=0\r\n')!);
    expect(ini.get('Input', 'ToggleItemHighlightsKey')).toBe('42');
    expect(ini.get('Input', 'TurnHighlightContainers')).toBe('1');
    expect(ini.get('Misc', 'FreeWeight')).toBe('1');
    expect(ini.get('Speed', 'Enable')).toBe('1');
    expect(ini.get('Input', 'MiddleMouse')).toBe('0x30');
    // What it leaves out is as the engine has it for a game that comes with sfall.
    expect(ini.get('Misc', 'DialogueFix')).toBeUndefined();
  });

  it('has nothing to do where the key is there already', () => {
    expect(withSfallLights('[Input]\nToggleItemHighlightsKey=0x2A\nTurnHighlightContainers=0\n')).toBeNull();
  });
});

describe('wantsLights', () => {
  it('follows the improvements in either game, and is always on where a mod was made with them', () => {
    expect([wantsLights('fo1', true), wantsLights('fo2', true), wantsLights('ettu', true)]).toEqual([true, true, true]);
    expect([wantsLights('fo1', false), wantsLights('fo2', false), wantsLights('ettu', false)]).toEqual([false, false, true]);
  });
});

describe('musicPath', () => {
  it('finds the music wherever the install keeps it', () => {
    expect(musicPath('fo2', manifest('fo2', ['sound/music/01hub.acm']))).toBe('sound\\music\\');
    expect(musicPath('fo2', manifest('fo2', ['data/sound/music/01hub.acm']))).toBe('data\\sound\\music\\');
    expect(musicPath('fo1', manifest('fo1', ['DATA/SOUND/MUSIC/01HUB.ACM']))).toBe('data\\sound\\music\\');
  });

  it('falls back to the stock location', () => {
    expect(musicPath('fo1', manifest('fo1', ['MASTER.DAT']))).toBe('data\\sound\\music\\');
  });
});

describe('buildConfigFiles', () => {
  it('keeps the player\'s choices and sets the machine-specific keys (Fallout 2)', () => {
    const saved = '[preferences]\ncombat_speed=50\n[system]\nmaster_dat=X:\\elsewhere\\master.dat\nlanguage=german\n[screen]\nwindowed=0\n';
    const files = buildConfigFiles({
      game: 'fo2',
      manifest: manifest('fo2', ['sound/music/a.acm']),
      savedConfig: saved,
      screen: { width: 854, height: 480 },
      skipIntro: true,
    });
    expect(Object.keys(files)).toEqual(['fallout2.cfg']);
    const ini = Ini.parse(files['fallout2.cfg']!);
    expect(ini.get('preferences', 'combat_speed')).toBe('50');
    expect(ini.get('system', 'language')).toBe('german');
    expect(ini.get('system', 'master_dat')).toBe('master.dat');
    expect(ini.get('system', 'master_patches')).toBe('data');
    expect(ini.get('sound', 'music_path1')).toBe('sound\\music\\');
    expect(ini.get('screen', 'resolution_x')).toBe('854');
    expect(ini.get('screen', 'resolution_y')).toBe('480');
    expect(ini.get('screen', 'windowed')).toBe('1');
    expect(ini.get('screen', 'mouse_lock')).toBe('0');
    expect(ini.get('ui', 'skip_opening_movies')).toBe('1');
  });

  it('starts from the install\'s settings when the engine never saved its own', () => {
    const files = buildConfigFiles({
      game: 'fo1',
      manifest: manifest('fo1', ['DATA/SOUND/MUSIC/A.ACM'], '[preferences]\nviolence_level=3\n'),
      screen: CLASSIC_SCREEN,
      skipIntro: false,
    });
    expect(Object.keys(files).sort()).toEqual(['f1_res.ini', 'fallout.cfg']);
    const cfg = Ini.parse(files['fallout.cfg']!);
    expect(cfg.get('preferences', 'violence_level')).toBe('3');
    expect(cfg.get('system', 'language')).toBe('english');
    expect(cfg.get('system', 'skip_opening_movies')).toBe('0');
    const res = Ini.parse(files['f1_res.ini']!);
    expect(res.get('MAIN', 'SCR_WIDTH')).toBe('640');
    expect(res.get('MAIN', 'SCR_HEIGHT')).toBe('480');
    expect(res.get('MAIN', 'WINDOWED')).toBe('1');
  });

  it('plays a copy in its own language, also where one in another was loaded before', () => {
    const start = { game: 'fo2' as const, screen: CLASSIC_SCREEN, skipIntro: false };
    const language = (inputs: Partial<Parameters<typeof buildConfigFiles>[0]> & { manifest: Manifest }) =>
      Ini.parse(buildConfigFiles({ ...start, ...inputs })['fallout2.cfg']!).get('system', 'language');
    const spanish = manifest('fo2', ['master.dat'], '[system]\nlanguage=Spanish\n');
    expect(language({ manifest: spanish })).toBe('spanish');
    expect(language({ manifest: spanish, savedConfig: '[system]\nlanguage=english\n[preferences]\ncombat_speed=50\n' })).toBe('spanish');
    // Loaded without its settings file, but found to be in German.
    expect(language({ manifest: { ...manifest('fo2', ['master.dat']), language: 'german' }, savedConfig: '[system]\nlanguage=english\n' })).toBe('german');
  });

  it("plays a mod in the language of the translation that is switched on, else the game's", () => {
    const language = (inputs: Omit<Parameters<typeof buildConfigFiles>[0], 'screen' | 'skipIntro'>) =>
      Ini.parse(buildConfigFiles({ ...inputs, screen: CLASSIC_SCREEN, skipIntro: false })['fallout2.cfg']!).get('system', 'language');
    const base = manifest('fo2', ['master.dat', 'critter.dat'], '[system]\nlanguage=spanish\n');
    const ettu = manifest('ettu', ['mods/fo1_base', 'mods/fo1_lang_german', 'mods/fo1_lang_french', 'mods/mods_order.txt'], '[system]\nlanguage=english\n');
    expect(language({ game: 'ettu', manifest: ettu, base, modsOrder: 'fo1_base\r\n;fo1_lang_german\r\n;fo1_lang_french\r\n' })).toBe('english');
    expect(language({ game: 'ettu', manifest: ettu, base, modsOrder: 'fo1_base\r\n;fo1_lang_german\r\nfo1_lang_french\r\n' })).toBe('french');
    // Switched off again, it is as it came, whatever the engine last saved.
    expect(language({ game: 'ettu', manifest: ettu, base, modsOrder: 'fo1_base\r\n', savedConfig: '[system]\nlanguage=french\n' })).toBe('english');

    // The Restoration Project names all its translations in its load order. It is unpacked into the game's folder, whose
    // settings it keeps.
    registerMod({ id: 'rpu', known: 'rpu', title: 'Restoration Project', base: 'fo2' });
    const order = 'rpu.dat\r\nrpu_german.dat\r\nrpu_russian.dat\r\n';
    const rpu: Manifest = { ...manifest('rpu', ['mods/rpu.dat', 'mods/mods_order.txt']), mod: { record: { id: 'rpu', known: 'rpu', title: 'Restoration Project', base: 'fo2' }, layout: 'over' } };
    expect(language({ game: 'rpu', manifest: rpu, base, modsOrder: order })).toBe('spanish');
    expect(language({ game: 'rpu', manifest: rpu, base: manifest('fo2', ['master.dat', 'critter.dat']), modsOrder: order })).toBe('english');
    // One of them laid over it as an add-on.
    const german: Manifest = { ...manifest('german', ['mods/rpu_german.dat']), addon: { record: { id: 'german', title: 'German', base: 'fo2' }, order: ['rpu_german.dat'] } };
    expect(language({ game: 'rpu', manifest: rpu, base, modsOrder: order, addons: [german] })).toBe('german');
  });

  it('points Fallout Et Tu at the game it is played on, and at what it borrowed', () => {
    const shipped =
      '[system]\nmaster_dat=..\\master.dat\ncritter_dat=..\\critter.dat\ncritter_patches=data\n[sound]\nmusic_path2=..\\data\\sound\\music\\\n[preferences]\ntext_base_delay=3.5\n';
    const base = manifest('fo2', ['MASTER.DAT', 'critter.dat', 'patch000.dat', 'sound/music/01hub.acm', 'sound/music/02mstrat.acm', 'sound/sfx/x.acm']);
    const files = buildConfigFiles({
      game: 'ettu',
      manifest: manifest('ettu', ['mods/fo1_base', 'fallout1.dat', 'data/sound/music/01HUB.ACM', 'mods/mods_order.txt'], shipped),
      base,
      screen: { width: 1280, height: 720 },
      skipIntro: false,
    });
    expect(Object.keys(files).sort()).toEqual(['fallout2.cfg', 'mods/sfall-mods.ini']);
    const ini = Ini.parse(files['fallout2.cfg']!);
    expect(ini.get('preferences', 'text_base_delay')).toBe('3.5');
    expect(ini.get('system', 'master_dat')).toBe('fo2\\master.dat');
    expect(ini.get('system', 'critter_dat')).toBe('fo2\\critter.dat');
    expect(ini.get('system', 'master_patches')).toBe('data');
    expect(ini.get('system', 'critter_patches')).toBe('fallout1.dat');
    expect(ini.get('sound', 'music_path1')).toBe('data\\sound\\music\\');
    expect(ini.get('sound', 'music_path2')).toBe('fo2\\sound\\music\\');
    expect(ini.get('screen', 'resolution_x')).toBe('1280');
    expect(ini.get('screen', 'resolution_y')).toBe('720');
    expect(ini.get('ui', 'skip_opening_movies')).toBe('0');

    // The archives and the music of the game underneath are all it is given of it, in a folder of their own.
    const mounted = mountGame('ettu', manifest('ettu', ['mods/fo1_base', 'fallout1.dat']), base);
    const theirs = [...mounted.files.values()].filter((file) => file.from === 'base').map((file) => file.path);
    expect(theirs.sort()).toEqual(['fo2/MASTER.DAT', 'fo2/critter.dat', 'fo2/sound/music/01hub.acm', 'fo2/sound/music/02mstrat.acm']);

    // A copy whose Fallout files were never borrowed keeps the plain patch folder.
    const bare = buildConfigFiles({ game: 'ettu', manifest: manifest('ettu', ['mods/fo1_base']), base, screen: CLASSIC_SCREEN, skipIntro: true });
    expect(Ini.parse(bare['fallout2.cfg']!).get('system', 'critter_patches')).toBe('data');
  });

  it('switches on what the engine of Fallout 2 adds, and off again', () => {
    const start = { game: 'fo2' as const, manifest: manifest('fo2', ['master.dat']), screen: { width: 1280, height: 720 }, skipIntro: false };
    const improved = buildConfigFiles({ ...start, improvements: true });
    const ini = Ini.parse(improved['fallout2.cfg']!);
    expect(ini.get('ui', 'inventory_columns')).toBe('2');
    expect(ini.get('ui', 'loot_weight_indicator')).toBe('3');
    expect(ini.get('ui', 'extend_ap_bar')).toBe('1');
    expect(ini.get('ui', 'expand_barter_window')).toBe('1');
    expect(ini.get('qol', 'auto_open_doors')).toBe('1');
    expect(ini.get('qol', 'party_loot_and_barter')).toBe('1');
    // Quick saves keep asking for their slot: rotating ones would replace saves made by hand.
    expect(ini.get('ui', 'auto_quick_save')).toBeUndefined();
    // What the key that lights things up does is set in a file of the engine's own script.
    expect(Object.keys(improved).sort()).toEqual(['fallout2.cfg', 'mods/sfall-mods.ini']);
    expect(improved['mods/sfall-mods.ini']).toContain('[Highlighting]\r\nKey=42\r\n');
    // Nothing lies in the open in most of the games: a line-of-sight test hides the lot.
    expect(improved['mods/sfall-mods.ini']).toContain('CheckLOS=0');

    // Switched off, the engine is told so: it keeps what it was last told.
    const original = buildConfigFiles({ ...start, savedConfig: improved['fallout2.cfg'], improvements: false });
    const plain = Ini.parse(original['fallout2.cfg']!);
    expect(plain.get('ui', 'inventory_columns')).toBe('1');
    expect(plain.get('ui', 'loot_weight_indicator')).toBe('1');
    expect(plain.get('ui', 'extend_ap_bar')).toBe('0');
    expect(plain.get('qol', 'auto_open_doors')).toBe('0');
    expect(Object.keys(original)).toEqual(['fallout2.cfg']);

    // Settings a mod of the player's brought for other things are theirs.
    const theirs = ['; mine', '[Highlighting]', 'Key = 29 ; left ctrl', 'Corpses=0', '', '[CombatControl]', 'Mode=3', ''].join('\r\n');
    const modded = buildConfigFiles({ ...start, improvements: true, installMods: theirs });
    expect(modded['mods/sfall-mods.ini']).toContain('; mine\r\n[Highlighting]\r\nKey=42\r\n');
    expect(modded['mods/sfall-mods.ini']).toContain('[CombatControl]\r\nMode=3\r\n');
    expect(modded['mods/sfall-mods.ini']).not.toContain('Corpses=0');
  });

  it('leaves off what the engine has added since, unless the game asks for it', () => {
    const base = manifest('fo2', ['master.dat', 'critter.dat']);
    const added = (cfg: string | undefined) => {
      const ini = Ini.parse(cfg!);
      return [ini.get('ui', 'expand_world_map'), ini.get('qol', 'move_landing_marker'), ini.get('qol', 'melee_move_and_attack'), ini.get('qol', 'critter_highlight'), ini.get('speed', 'enabled')];
    };
    for (const improvements of [true, false]) {
      const start = { screen: CLASSIC_SCREEN, skipIntro: false, improvements };
      expect(added(buildConfigFiles({ ...start, game: 'fo2', manifest: base })['fallout2.cfg'])).toEqual(['0', '0', '0', '0', '0']);
      expect(added(buildConfigFiles({ ...start, game: 'ettu', manifest: manifest('ettu', ['mods/fo1_base']), base })['fallout2.cfg'])).toEqual(['0', '0', '0', '0', '0']);
      const shipped = manifest('ettu', ['mods/fo1_base'], '[ui]\nexpand_world_map=1\n[qol]\nmove_landing_marker=1\n');
      expect(added(buildConfigFiles({ ...start, game: 'ettu', manifest: shipped, base })['fallout2.cfg'])).toEqual(['1', '1', '0', '0', '0']);
    }
  });

  it('lights things up the same way in every game the console has', () => {
    const start = { manifest: manifest('fo2', ['master.dat']), screen: CLASSIC_SCREEN, skipIntro: false, improvements: true };
    const CONSOLE = [
      '[Highlighting]',
      'Key=42',
      'Containers=1',
      'Corpses=1',
      'Critters=0',
      'CheckLOS=0',
      'OutlineColor=16',
      'OutlineColorContainers=32',
      'OutlineColorContainersEmpty=4',
      'OutlineColorCorpses=32',
      'OutlineColorCorpsesEmpty=4',
      'MotionScanner=0',
      '',
    ].join('\r\n');

    // Et Tu brings this file itself: the left CTRL key, and nothing lit that is not an item in plain sight.
    const base = manifest('fo2', ['master.dat', 'critter.dat']);
    const ettu = buildConfigFiles({
      ...start,
      game: 'ettu',
      manifest: manifest('ettu', ['mods/fo1_base', 'mods/sfall-mods.ini']),
      base,
      installMods: '[Highlighting]\r\nKey=29\r\nContainers=0\r\nCheckLOS=1\r\n',
    });
    expect(ettu['mods/sfall-mods.ini']).toBe(CONSOLE);

    // A file that says nothing about it keeps what it does say, and gets the console's.
    const quiet = buildConfigFiles({ ...start, game: 'fo2', installMods: '[CombatControl]\r\nMode=3\r\n' });
    expect(quiet['mods/sfall-mods.ini']).toBe(`[CombatControl]\r\nMode=3\r\n\r\n${CONSOLE}`);

    // Nothing to change: the game's own file is left where it is.
    const already = buildConfigFiles({ ...start, game: 'fo2', installMods: CONSOLE });
    expect(Object.keys(already)).toEqual(['fallout2.cfg']);

    // Switched off, Fallout 2 is not given the engine's script and nothing is written for it.
    const off = buildConfigFiles({ ...start, game: 'fo2', improvements: false, installMods: '[Highlighting]\r\nKey=29\r\n' });
    expect(Object.keys(off)).toEqual(['fallout2.cfg']);
  });

  it('leaves the other games as they are', () => {
    // Et Tu brings its makers' choice of the same settings; the engine of Fallout has none of them.
    const shipped = '[ui]\ninventory_columns=1\n[qol]\nparty_loot_and_barter=1\n';
    const base = manifest('fo2', ['master.dat', 'critter.dat']);
    const ettu = buildConfigFiles({ game: 'ettu', manifest: manifest('ettu', ['mods/fo1_base'], shipped), base, screen: CLASSIC_SCREEN, skipIntro: false, improvements: true });
    expect(Object.keys(ettu).sort()).toEqual(['fallout2.cfg', 'mods/sfall-mods.ini']);
    const ini = Ini.parse(ettu['fallout2.cfg']!);
    expect(ini.get('ui', 'inventory_columns')).toBe('1');
    expect(ini.get('ui', 'extend_ap_bar')).toBeUndefined();
    expect(ini.get('qol', 'party_loot_and_barter')).toBe('1');

    // What Fallout gets is the key that lights things up, in the file its engine reads that from.
    const start = { game: 'fo1' as const, manifest: manifest('fo1', ['MASTER.DAT']), screen: CLASSIC_SCREEN, skipIntro: false };
    const fallout = buildConfigFiles({ ...start, improvements: true });
    expect(Object.keys(fallout).sort()).toEqual(['ddraw.ini', 'f1_res.ini', 'fallout.cfg']);
    expect(fallout['ddraw.ini']).toBe(withSfallLights(undefined));
    expect(fallout['fallout.cfg']).not.toContain('inventory_columns');
    // A mod of Fallout's with the key in its own file already: that file is left where it is, as with the improvements off.
    const own = '[Input]\r\nToggleItemHighlightsKey=42\r\n';
    expect(Object.keys(buildConfigFiles({ ...start, improvements: true, sfall: own })).sort()).toEqual(['f1_res.ini', 'fallout.cfg']);
    expect(Object.keys(buildConfigFiles({ ...start, improvements: false, sfall: '[Misc]\r\n' })).sort()).toEqual(['f1_res.ini', 'fallout.cfg']);

    // The engine's own data file goes with the improvements, and with a game made for them.
    expect([wantsEngineData('fo2', true), wantsEngineData('fo2', false)]).toEqual([true, false]);
    expect([wantsEngineData('ettu', true), wantsEngineData('ettu', false)]).toEqual([true, true]);
    expect([wantsEngineData('fo1', true), wantsEngineData('fo1', false)]).toEqual([false, false]);
  });

  it('gives Fallout the taller picture too', () => {
    const files = buildConfigFiles({ game: 'fo1', manifest: manifest('fo1', ['MASTER.DAT']), screen: chooseScreen('high', { width: 1920, height: 1080 }), skipIntro: false });
    const res = Ini.parse(files['f1_res.ini']!);
    expect(res.get('MAIN', 'SCR_WIDTH')).toBe('1280');
    expect(res.get('MAIN', 'SCR_HEIGHT')).toBe('720');
  });
});
