/** The player page's side of saves kept in sync: what it sends, when, and what it tells the player. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SaveSender, type SenderWork } from '../../src/player/cloud';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

let page: EventTarget & { hidden: boolean };
let frame: EventTarget;
let line: { onLine: boolean };
let said: string[];
let sent: number[];
/** What the cloud does with the next saves: nothing more to say means it takes them. */
let answers: (boolean | Error | Promise<boolean>)[];
let linked: boolean;
let elsewhere: number[];

const work: SenderWork = {
  push: async (slot) => {
    sent.push(slot);
    const answer = await (answers.shift() ?? true);
    if (answer instanceof Error) throw answer;
    return answer;
  },
  rest: async () => ({ asks: [], sent: false }),
  elsewhere: async () => elsewhere,
  linked: () => linked,
};

function sender(changes: Partial<SenderWork> = {}): SaveSender {
  return new SaveSender('DROPBOX', { say: (text) => said.push(text), changed: () => undefined }, { ...work, ...changes });
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function show(visible: boolean): void {
  page.hidden = !visible;
  page.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 29) });
  page = Object.assign(new EventTarget(), { hidden: false });
  frame = new EventTarget();
  line = { onLine: true };
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', frame);
  vi.stubGlobal('navigator', line);
  said = [];
  sent = [];
  answers = [];
  linked = true;
  elsewhere = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a save made in a running game', () => {
  it('goes out a moment later, once, and the menu says so', async () => {
    const saves = sender();
    expect(saves.standing).toEqual({ text: 'Each save you make goes to DROPBOX', amber: false });
    saves.saved([3]);
    expect(saves.standing.text).toBe('Sending SLOT 03 to DROPBOX...');
    await pass(SECOND);
    expect(sent).toEqual([]);
    // Saved again before it left: that is one save to send.
    saves.saved([3]);
    await pass(SECOND);
    expect(sent).toEqual([]);
    await pass(SECOND);
    expect(sent).toEqual([3]);
    expect(saves.standing).toEqual({ text: 'Saves are in DROPBOX. Last sent JUST NOW', amber: false });
    await pass(10 * MINUTE);
    expect(sent).toEqual([3]);
    expect(saves.standing.text).toBe('Saves are in DROPBOX. Last sent 10 MIN AGO');
    expect(said).toEqual([]);
  });

  it('waits its turn while another is on its way, and goes again when it was saved meanwhile', async () => {
    const saves = sender();
    let arrive: (settled: boolean) => void = () => undefined;
    answers = [new Promise<boolean>((resolve) => (arrive = resolve))];
    saves.saved([3]);
    await pass(2 * SECOND);
    saves.saved([3]);
    saves.saved([8]);
    await pass(5 * SECOND);
    expect(sent).toEqual([3]);
    expect(saves.standing.text).toBe('Sending SLOTS 03 AND 08 to DROPBOX...');
    arrive(true);
    await pass(0);
    expect(sent).toEqual([3, 3, 8]);
  });

  it('goes at once when the page is put away', async () => {
    const saves = sender();
    saves.saved([8]);
    show(false);
    await pass(0);
    expect(sent).toEqual([8]);
  });

  it('is said to be on two devices once, however often it is saved again', async () => {
    const saves = sender();
    answers = [false, false, true];
    saves.saved([4]);
    await pass(2 * SECOND);
    expect(said).toEqual(['SLOT 04 WAS SAVED ON ANOTHER DEVICE TOO. BOTH SAVES ARE KEPT: CHOOSE BETWEEN THEM IN THE CONSOLE.']);
    expect(saves.standing).toMatchObject({ amber: true, text: expect.stringContaining('SLOT 04: saved on another device too') });
    saves.saved([4]);
    await pass(2 * SECOND);
    expect(said).toHaveLength(1);
    // Chosen meanwhile, in another tab.
    saves.saved([4]);
    await pass(2 * SECOND);
    expect(saves.standing.amber).toBe(false);
  });
});

describe('a cloud that cannot be reached', () => {
  it('is told of once and tried again, less and less often', async () => {
    const saves = sender();
    answers = Array.from({ length: 6 }, () => new Error('Dropbox could not be reached.'));
    saves.saved([3]);
    await pass(2 * SECOND);
    expect(said).toEqual(['SLOT 03 NOT IN DROPBOX YET. Dropbox could not be reached. The console keeps trying.']);
    expect(saves.standing).toEqual({ amber: true, text: 'Not in DROPBOX yet: SLOT 03. Dropbox could not be reached. The console keeps trying.' });
    for (const [wait, tries] of [
      [30 * SECOND, 2],
      [MINUTE, 3],
      [2 * MINUTE, 4],
      [5 * MINUTE, 5],
      [5 * MINUTE, 6],
      [5 * MINUTE, 7],
    ] as const) {
      await pass(wait - SECOND);
      expect(sent).toHaveLength(tries - 1);
      await pass(SECOND);
      expect(sent).toHaveLength(tries);
    }
    expect(said).toHaveLength(1);
    expect(saves.standing.amber).toBe(false);
    // The next failure is news again.
    answers = [new Error('Dropbox could not be reached.')];
    saves.saved([3]);
    await pass(2 * SECOND);
    expect(said).toHaveLength(2);
  });

  it('is tried as soon as there is a connection again', async () => {
    const saves = sender();
    line.onLine = false;
    answers = [new Error('Failed to fetch')];
    saves.saved([3]);
    await pass(2 * SECOND);
    expect(said).toEqual(['SLOT 03 NOT IN DROPBOX YET. There is no connection. The console keeps trying.']);
    line.onLine = true;
    frame.dispatchEvent(new Event('online'));
    await pass(0);
    expect(sent).toEqual([3, 3]);
    expect(saves.standing.amber).toBe(false);
  });

  it('takes no more once it has ended the link', async () => {
    const saves = sender();
    answers = [new Error('Dropbox no longer accepts this link.')];
    linked = false;
    saves.saved([3]);
    await pass(2 * SECOND);
    expect(said).toEqual(['DROPBOX HAS ENDED THE LINK. YOUR SAVES STAY IN THIS BROWSER.']);
    saves.saved([4]);
    await pass(20 * MINUTE);
    expect(sent).toEqual([3]);
    expect(saves.standing).toMatchObject({ amber: true, text: expect.stringContaining('has ended the link') });
  });
});

describe('another device', () => {
  it('is asked about when the player comes back after a while', async () => {
    const saves = sender();
    elsewhere = [2, 5];
    show(false);
    await pass(MINUTE);
    show(true);
    await pass(0);
    expect(said).toEqual([]);
    show(false);
    await pass(3 * MINUTE);
    show(true);
    await pass(0);
    expect(said).toEqual(['ANOTHER DEVICE HAS SAVED IN SLOTS 02 AND 05 SINCE. EXIT TO THE CONSOLE TO GET THOSE SAVES.']);
    expect(saves.standing.amber).toBe(true);
    // The same again is no news.
    show(false);
    await pass(3 * MINUTE);
    show(true);
    await pass(0);
    expect(said).toHaveLength(1);
  });
});

describe('what an earlier page left behind', () => {
  it('goes out as the game begins, without a word', async () => {
    const saves = sender({ rest: async () => ({ asks: [6], sent: true }) });
    await pass(0);
    expect(said).toEqual([]);
    expect(saves.standing.text).toContain('SLOT 06: saved on another device too');
  });
});
