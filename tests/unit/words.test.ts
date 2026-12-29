import { describe, expect, it } from 'vitest';
import { decodeWords, encodeWords, languageIn, languageNamed, messages, readWords } from '../../src/lib/words';
import { ascii } from '../archives';
import { madeUpGameData } from '../gamedata';

describe('reading the messages of a file', () => {
  it('takes each by its number', () => {
    const found = messages(ascii('{100}{}{Desert}\r\n# a comment\r\n{116}{snd}{Shady\r\nSands}\r\n{200}{}{}'));
    expect([...found]).toEqual([
      [100, 'Desert'],
      [116, 'Shady Sands'],
      [200, ''],
    ]);
  });

  // Bytes of the Restoration Project's own translations.
  it('knows the letters each language is written in', () => {
    expect(decodeWords(Uint8Array.of(0x64, 0x61, 0xf1, 0x6f), 'spanish')).toBe('daño');
    expect(decodeWords(Uint8Array.of(0x70, 0x69, 0xea, 0x9c, 0x63, 0x69), 'polish')).toBe('pięści');
    expect(decodeWords(Uint8Array.of(0x50, 0x6f, 0x9a, 0x6b, 0x2e), 'czech')).toBe('Pošk.');
    expect(decodeWords(Uint8Array.of(0xc0, 0xf0, 0xf0, 0xee, 0xe9, 0xee), 'russian')).toBe('Арройо');
    // Vietnamese keeps the accent apart from its letter: "o" with a circumflex, then the dot below.
    expect(decodeWords(Uint8Array.of(0x6d, 0xf4, 0xf2, 0x74), 'vietnamese')).toBe('một');
  });

  it('reads Russian where it was put in the English folder, and nothing else as Russian', () => {
    expect(decodeWords(Uint8Array.of(0xc0, 0xf0, 0xf0, 0xee, 0xe9, 0xee), 'english')).toBe('Арройо');
    expect(decodeWords(Uint8Array.of(0x43, 0x61, 0x66, 0xe9), 'english')).toBe('Café');
    expect(decodeWords(new Uint8Array(0), 'english')).toBe('');
  });

  it('puts what is typed into the letters of a language', () => {
    expect(encodeWords('Нарг', 'russian')).toEqual(Uint8Array.of(0xcd, 0xe0, 0xf0, 0xe3));
    expect(encodeWords('Łukasz', 'polish')).toEqual(Uint8Array.of(0xa3, ...ascii('ukasz')));
    expect(encodeWords('Íñigo', 'spanish')).toEqual(Uint8Array.of(0xcd, 0xf1, ...ascii('igo')));
    // An accent an English copy cannot draw is left off its letter; a letter with none to stand for it is left out.
    expect(encodeWords('Zoë & Łukasz\n', 'english')).toEqual(ascii('Zoe & ukasz'));
    expect(encodeWords('Нарг 2', 'french')).toEqual(ascii(' 2'));
  });
});

describe("a game's words", () => {
  const files = {
    'text/english/game/perk.msg': ascii('{101}{}{Awareness}\r\n{102}{}{Bonus HtH Attacks}\r\n{103}{}{Only In English}'),
    'text/spanish/game/perk.msg': ascii('{101}{}{Consciencia}\r\n{102}{}{}'),
    'text/english/game/stat.msg': ascii('{100}{}{Strength}'),
  };

  it('are those of its language, and English where that has none', async () => {
    const spanish = madeUpGameData('fo2', files, {}, 'spanish');
    // An empty message is one: the engine shows it empty too.
    expect([...(await readWords(spanish, 'perk.msg'))]).toEqual([
      [101, 'Consciencia'],
      [102, ''],
      [103, 'Only In English'],
    ]);
    expect((await readWords(spanish, 'stat.msg')).get(100)).toBe('Strength');
    expect((await readWords(spanish, 'nothing.msg')).size).toBe(0);
    expect((await readWords(madeUpGameData('fo2', files), 'perk.msg')).get(101)).toBe('Awareness');
  });

  it('are found in a copy that has nothing in English', async () => {
    const german = madeUpGameData('fo1', { 'text/german/game/perk.msg': Uint8Array.from([...ascii('{101}{}{Bewu'), 0xdf, ...ascii('tsein}')]) }, {}, 'german');
    expect((await readWords(german, 'perk.msg')).get(101)).toBe('Bewußtsein');
  });
});

describe('which language', () => {
  it('a translation in a load order is', () => {
    expect(languageNamed('fo1_lang_french')).toBe('french');
    expect(languageNamed('rpu_Spanish.dat')).toBe('spanish');
    for (const other of ['rpu.dat', 'upu_russian_sound.dat', 'fo1_base', 'fo1_new_premades', 'cassidy_head.dat', 'fo1_footprints']) expect(languageNamed(other), other).toBeUndefined();
  });

  it('an archive has its words in', () => {
    expect(languageIn(['art/x.frm', 'text/german/game/perk.msg', 'text/german/dialog/a.msg', 'text/english/game/perk.msg'])).toBe('english');
    expect(languageIn(['text/french/game/perk.msg', 'text/german/game/perk.msg', 'text/german/game/stat.msg'])).toBe('german');
    expect(languageIn(['art/x.frm', 'text/spanish/dialog/a.msg'])).toBeUndefined();
  });
});
