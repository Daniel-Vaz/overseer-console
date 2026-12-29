import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REPO_URL } from '../../src/lib/project';

const page = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const tag = (name: string) => new RegExp(`(?:property|name)="${name}"\\s+content="([^"]*)"`).exec(page)?.[1];

/** Width and height of a JPEG, from its start-of-frame marker. */
function sizeOfJpeg(bytes: Buffer): [width: number, height: number] {
  let at = 2;
  while (at < bytes.length) {
    const marker = bytes[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xc2) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error('no frame in the JPEG');
}

describe('a shared link', () => {
  // The site's own address, from the repository's: Pages serves it under its owner and its name.
  const [owner, name] = new URL(REPO_URL).pathname.slice(1).split('/');
  const site = `https://${owner!.toLowerCase()}.github.io/${name}/`;

  it('names the site in full', () => {
    expect(tag('og:url')).toBe(site);
    expect(page).toContain(`<link rel="canonical" href="${site}" />`);
    expect(tag('og:title')).toBeTruthy();
    expect(tag('og:description')).toBeTruthy();
    expect(tag('twitter:card')).toBe('summary_large_image');
  });

  it('has a picture that is there, of the size it says', () => {
    const image = tag('og:image')!;
    expect(image.startsWith(site)).toBe(true);
    const bytes = readFileSync(new URL(`../../public/${image.slice(site.length)}`, import.meta.url));
    expect(sizeOfJpeg(bytes)).toEqual([Number(tag('og:image:width')), Number(tag('og:image:height'))]);
    // Some of those who show it take no picture over 300 KB.
    expect(bytes.length).toBeLessThan(300_000);
  });
});
