/**
 * A game's words: the language they are in, and how to read them.
 *
 * Both engines keep their messages in text/<language>/game and look in the one
 * folder their settings file names ([system] language): a copy sold in Spain
 * has text/spanish, and may have nothing in English. Where a language lacks a
 * file, or a message in one, the engine of Fallout 2 takes the English one,
 * and so does the console for both games.
 */
import type { GameData } from './gamedata';

export const ENGLISH = 'english';

/**
 * The languages the games and their mods have been put into, with the
 * character set the games' fonts are drawn for in each. The files themselves
 * do not say.
 */
const CHARSETS: Record<string, string> = {
  bulgarian: 'windows-1251',
  czech: 'windows-1250',
  english: 'windows-1252',
  french: 'windows-1252',
  german: 'windows-1252',
  hungarian: 'windows-1250',
  italian: 'windows-1252',
  polish: 'windows-1250',
  portuguese: 'windows-1252',
  romanian: 'windows-1250',
  russian: 'windows-1251',
  slovak: 'windows-1250',
  spanish: 'windows-1252',
  swedish: 'windows-1252',
  ukrainian: 'windows-1251',
  vietnamese: 'windows-1258',
};

/**
 * The language a part of a load order puts a game into, when it is a
 * translation: they are named after it (fo1_lang_french, rpu_spanish.dat).
 */
export function languageNamed(part: string): string | undefined {
  const last = /(?:^|[_-])([a-z]+)(?:\.dat)?$/i.exec(part)?.[1]?.toLowerCase();
  return last !== undefined && last in CHARSETS ? last : undefined;
}

/** The language an archive has its words in, by the paths it holds: English where it has that, else the one it has most of. */
export function languageIn(paths: Iterable<string>): string | undefined {
  const files = new Map<string, number>();
  for (const path of paths) {
    const language = /^text\/([^/]+)\/game\//.exec(path)?.[1];
    if (language) files.set(language, (files.get(language) ?? 0) + 1);
  }
  if (files.has(ENGLISH)) return ENGLISH;
  return [...files].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Whether most of the letters of a text are beyond ASCII: only an alphabet that is not Latin has them so. */
function mostlyForeign(file: Uint8Array): boolean {
  let latin = 0;
  let beyond = 0;
  for (const byte of file) {
    if (byte >= 0xc0) beyond++;
    else if ((byte | 0x20) >= 0x61 && (byte | 0x20) <= 0x7a) latin++;
  }
  return beyond > latin;
}

/**
 * The text of a file of words, or of a name in a save. Russian copies often
 * keep theirs in the English folder, which is told from the letters themselves.
 */
export function decodeWords(file: Uint8Array, language: string): string {
  const charset = (language !== ENGLISH && CHARSETS[language]) || (mostlyForeign(file) ? 'windows-1251' : 'windows-1252');
  // (Vietnamese keeps its accents apart from their letters: normalize puts them together.)
  return new TextDecoder(charset).decode(file).normalize();
}

/**
 * What a player typed, as a game keeps it in a save: a byte for each letter,
 * as its language has them. English copies cannot draw every accent, so theirs
 * are left off, as is any letter a language does not have.
 */
export function encodeWords(text: string, language: string): Uint8Array {
  const bytes = Uint8Array.from({ length: language === ENGLISH ? 0x7f : 0x100 }, (_, byte) => byte);
  const letters = new TextDecoder(CHARSETS[language] ?? 'windows-1252').decode(bytes);
  const byteOf = (letter: string) => {
    const own = letters.indexOf(letter);
    return own < 0 ? letters.indexOf(letter.normalize('NFD').charAt(0)) : own;
  };
  return Uint8Array.from([...text.normalize()].map(byteOf).filter((byte) => byte >= 0x20 && byte !== 0x7f));
}

/** Every message of one of the games' .msg files, by its number: {number}{sound}{text}. */
export function messages(file: Uint8Array, language = ENGLISH): Map<number, string> {
  const found = new Map<number, string>();
  for (const match of decodeWords(file, language).matchAll(/\{(\d+)\}\{[^}]*\}\{([^}]*)\}/g)) {
    found.set(Number(match[1]), match[2]!.replace(/\s+/g, ' ').trim());
  }
  return found;
}

/** The messages of a file of a game ("perk.msg"), in the language it is played in and in English where that has none. */
export async function readWords(data: Pick<GameData, 'language' | 'read'>, name: string): Promise<Map<number, string>> {
  const words = new Map<number, string>();
  for (const language of new Set([ENGLISH, data.language])) {
    const file = await data.read(`text/${language}/game/${name}`);
    if (file) for (const [number, text] of messages(file, language)) words.set(number, text);
  }
  return words;
}
