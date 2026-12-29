import { describe, expect, it } from 'vitest';
import { THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH, parseSaveHeader } from '../../src/lib/saves';

/** Builds the header the engines write at the start of SAVE.DAT. */
function saveFile(options: {
  character: string;
  description: string;
  month: number;
  day: number;
  year: number;
  ticks: number;
  map: string;
  elevation?: number;
  mapIndex?: number;
}): Uint8Array {
  const data = new Uint8Array(0x83 + THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT + 128);
  const view = new DataView(data.buffer);
  const put = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) data[offset + i] = text.charCodeAt(i);
  };
  put(0, 'FALLOUT SAVE FILE');
  view.setInt16(0x18, 1, false);
  view.setInt16(0x1a, 2, false);
  data[0x1c] = 0x52;
  put(0x1d, options.character);
  put(0x3d, options.description);
  view.setInt16(0x65, options.month, false);
  view.setInt16(0x67, options.day, false);
  view.setInt16(0x69, options.year, false);
  view.setUint32(0x6b, options.ticks, false);
  view.setInt16(0x6f, options.elevation ?? 0, false);
  view.setInt16(0x71, options.mapIndex ?? 0, false);
  put(0x73, options.map);
  data.fill(7, 0x83, 0x83 + THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT);
  return data;
}

describe('parseSaveHeader', () => {
  it('reads who, when and where', () => {
    // 08:24 on the first day: (8 * 60 + 24) minutes, 600 ticks per minute.
    const header = parseSaveHeader(
      saveFile({ character: 'Narg', description: 'vault', month: 7, day: 25, year: 2241, ticks: (8 * 60 + 24) * 600, map: 'ARTEMPLE.SAV' }),
    );
    expect(header).not.toBeNull();
    expect(header!.character).toBe('Narg');
    expect(header!.description).toBe('vault');
    expect(header!.gameDate).toBe('25 JUL 2241');
    expect(header!.gameClock).toBe('0824');
    expect(header!.map).toBe('ARTEMPLE');
    expect(header!.thumbnail).toHaveLength(THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT);
    expect(header!.thumbnail![0]).toBe(7);
  });

  it('reads the number of the map and the level the player stood on', () => {
    // As the engines write them: two 16-bit numbers between the time and the name of the map file.
    const header = parseSaveHeader(
      saveFile({ character: 'Narg', description: '', month: 8, day: 19, year: 2241, ticks: 0, map: 'DENBUS1.SAV', elevation: 1, mapIndex: 9 }),
    );
    expect(header).toMatchObject({ map: 'DENBUS1', mapIndex: 9, elevation: 1 });
  });

  it('wraps the clock at midnight', () => {
    const ticks = (3 * 24 * 60 + 23 * 60 + 5) * 600;
    const header = parseSaveHeader(saveFile({ character: 'A', description: '', month: 12, day: 5, year: 2161, ticks, map: 'V13ENT.SAV' }));
    expect(header!.gameClock).toBe('2305');
    expect(header!.gameDate).toBe('05 DEC 2161');
  });

  it('reads names in the letters of the game', () => {
    const named = (character: string, language?: string) =>
      parseSaveHeader(saveFile({ character, description: '', month: 7, day: 25, year: 2241, ticks: 0, map: 'ARTEMPLE.SAV' }), language)!.character;
    // Narg, as the Russian Restoration Project calls him: the letters alone say they are Cyrillic.
    expect(named('\xcd\xe0\xf0\xe3')).toBe('Нарг');
    expect(named('Zo\xeb')).toBe('Zoë');
    // Which Latin letters they are, only the game's language does.
    expect(named('\xa3ukasz', 'polish')).toBe('Łukasz');
  });

  it('rejects anything that is not a save', () => {
    expect(parseSaveHeader(new Uint8Array(10))).toBeNull();
    expect(parseSaveHeader(new Uint8Array(4096))).toBeNull();
  });
});
