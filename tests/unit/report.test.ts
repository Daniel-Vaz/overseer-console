import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ISSUE_FORM,
  ISSUE_URL_LIMIT,
  WHAT_LIMIT,
  browserName,
  issueUrl,
  reportFileName,
  reportText,
  reportTitle,
  systemName,
  throughLogin,
  type Report,
} from '../../src/lib/report';

const report = (overrides: Partial<Report> = {}): Report => ({
  kind: 'problem',
  where: 'Fallout 2',
  sections: [{ title: 'Game', rows: [['Game', 'Fallout 2 (fo2)'], ['Pipe', 'a | b']] }],
  blocks: [{ title: 'Engine log', lines: ['one', 'two'] }],
  ...overrides,
});

const fieldsOf = (url: string) => new URL(url).searchParams;

describe('a problem report', () => {
  it('has a title that starts the same way every time, and says what the player says', () => {
    expect(reportTitle(report({ what: ' The music stops \n in the Den ' }))).toBe('[Fallout 2] Problem: The music stops in the Den');
    // Nothing said, it says nothing: no words to be left standing there.
    expect(reportTitle(report())).toBe('[Fallout 2] Problem');
    // A fault has a title of its own.
    const fault = report({ kind: 'fault', summary: 'Fallout 2 stopped. The engine reports:\n  out of memory', what: 'I opened a door' });
    expect(reportTitle(fault)).toBe('[Fallout 2] Fault: Fallout 2 stopped. The engine reports: out of memory');
    const long = reportTitle(report({ what: 'x'.repeat(200) }));
    expect(long.length).toBeLessThan(120);
    expect(long.endsWith('…')).toBe(true);
  });

  it('is GitHub Markdown as text: what happened first, then the readings and the logs', () => {
    const text = reportText(report({ what: 'The music stops' }));
    expect(text.startsWith('[Fallout 2] Problem: The music stops\n\n### What happened\n\nThe music stops\n\n### Game\n')).toBe(true);
    expect(text).toContain('### Game\n\n| | |\n|---|---|\n| Game | Fallout 2 (fo2) |\n| Pipe | a \\| b |');
    expect(text).toContain('### Engine log\n\n```text\none\ntwo\n```');
    // What the console said of a fault, and what the player says of it.
    expect(reportText(report({ kind: 'fault', summary: 'It stopped.', what: 'I opened a door' }))).toContain('### What happened\n\nIt stopped.\n\nI opened a door\n');
  });

  it("opens the project's own form with its fields filled in", () => {
    const { url, cut } = issueUrl(report({ what: 'The music stops' }));
    expect(cut).toBe(false);
    expect(url.startsWith('https://github.com/Daniel-Vaz/overseer-console/issues/new?')).toBe(true);
    const fields = fieldsOf(url);
    expect(fields.get('title')).toBe('[Fallout 2] Problem: The music stops');
    expect(fields.get('what')).toBe('The music stops');
    expect(fields.get('report')).toContain('two');

    // By the names the form gives them; the label comes with the form, which nobody but the owner may ask for in a link.
    const form = readFileSync(new URL(`../../.github/ISSUE_TEMPLATE/${ISSUE_FORM}`, import.meta.url), 'utf8');
    expect(fields.get('template')).toBe(ISSUE_FORM);
    const ids = [...form.matchAll(/^ {4}id: (\w+)$/gm)].map((match) => match[1]);
    expect(ids).toEqual(['what', 'expected', 'report']);
    for (const field of fields.keys()) expect(['template', 'title', ...ids]).toContain(field);
    expect(form).toMatch(/^labels: \["bug"\]$/m);
  });

  it("shortens the logs until the link fits, also through GitHub's login page", () => {
    const lines = Array.from({ length: 400 }, (_, at) => `line ${at} ${'x'.repeat(40)}`);
    const { url, cut } = issueUrl(report({ blocks: [{ title: 'Engine log', lines }] }));
    expect(cut).toBe(true);
    expect(throughLogin(url).length).toBeLessThanOrEqual(ISSUE_URL_LIMIT);
    // As much of the end of the log as there is room for: another line would not fit.
    expect(throughLogin(url).length).toBeGreaterThan(ISSUE_URL_LIMIT - 100);
    expect(fieldsOf(url).get('report')).toMatch(/\(3\d\d earlier lines left out\)\nline 3\d\d /);
    expect(fieldsOf(url).get('report')).toContain('line 399');
  });

  it('fits with the most a player can say, in letters that take the most room', () => {
    const what = 'Ж'.repeat(WHAT_LIMIT);
    const rows = Array.from({ length: 30 }, (_, at): [string, string] => [`Reading ${at}`, 'x'.repeat(200)]);
    // Too much even without its logs: the words go, and the clipboard has the rest.
    const { url, cut } = issueUrl(report({ what, sections: [{ title: 'Game', rows }] }));
    expect(cut).toBe(true);
    expect(throughLogin(url).length).toBeLessThanOrEqual(ISSUE_URL_LIMIT);
    expect(fieldsOf(url).get('what')).toBe(what);
    expect(fieldsOf(url).get('report')).toContain('on your clipboard');
  });

  it('is saved under a name that says where and when', () => {
    expect(reportFileName(report({ where: 'Restoration Project 2.4.34 on FALLOUT 2' }), new Date(Date.UTC(2026, 9, 24, 8, 5)))).toBe(
      'overseer-report-restoration-project-2-4-34-on-fallout-2-20261024-0805.md',
    );
  });

  it('names the browser and the system from what the browser says', () => {
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
    const edge = `${chrome} Edg/141.0.0.0`;
    const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0';
    const safari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
    expect([chrome, edge, firefox, safari].map((agent) => browserName(agent))).toEqual(['Chrome 141', 'Edge 141', 'Firefox 144', 'Safari 18']);
    expect([chrome, firefox, safari].map((agent) => systemName(agent))).toEqual(['Windows', 'Linux', 'iOS']);
  });
});
