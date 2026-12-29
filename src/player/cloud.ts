/**
 * Sends the saves of a running game to the player's cloud as the game makes
 * them, where the player has the console keep them in sync (lib/cloud/sync.ts).
 *
 * Nothing comes in while a game runs: what another device has saved in the
 * meantime is only told of. What does not get out before the page is left,
 * the console sends once it is open.
 */
import { activeCloud } from '../lib/cloud/clouds';
import type { Cloud } from '../lib/cloud/provider';
import { newerThere, pushSave, sendRest } from '../lib/cloud/sync';
import type { GameId } from '../lib/games';
import { ago } from '../launcher/format';

/** The game has just stopped for the save, and may be loading a map: the save goes out a moment later. */
const SETTLE_MS = 1500;

/** When a save that did not get out is tried again: the last of these over and over. */
const RETRY_MS = [30_000, 60_000, 120_000, 300_000];

/** Back after this long, the player may have been playing on another device. */
const AWAY_MS = 120_000;

export interface SenderHooks {
  /** Something the player should hear about. */
  say(text: string, bad?: boolean): void;
  /** What there is to say in the menu is not what it was. */
  changed(): void;
}

/** What the sender has done for it. Apart, so that the tests can stand in for a cloud. */
export interface SenderWork {
  /** Sends a slot. False when it was saved on another device as well, and the player has to choose. */
  push(slot: number): Promise<boolean>;
  /** Sends what was saved earlier and never went out. The slots the player has to choose for, and whether anything was sent. */
  rest(): Promise<{ asks: number[]; sent: boolean }>;
  /** The slots another device has saved in since. */
  elsewhere(): Promise<number[]>;
  /** Whether the link is still there: one the cloud has ended is forgotten on the spot. */
  linked(): boolean;
}

const slotNames = (slots: Iterable<number>): string => {
  const names = [...slots].sort((a, b) => a - b).map((slot) => String(slot).padStart(2, '0'));
  return names.length > 1 ? `SLOTS ${names.slice(0, -1).join(', ')} AND ${names.at(-1)}` : `SLOT ${names[0]}`;
};

export class SaveSender {
  /** Slots with a save to send, and when each is due. */
  private readonly waiting = new Map<number, number>();
  private sending: number | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** How often in a row it went wrong, and what was said the last time. */
  private failures = 0;
  private error: string | null = null;
  /** Slots saved on another device as well. */
  private readonly asks = new Set<number>();
  /** Slots another device has saved in since this game began. */
  private elsewhere: number[] = [];
  private sentAt: number | null = null;
  private hiddenAt: number | null = null;
  /** The link has ended: nothing more is sent. */
  private over = false;

  constructor(
    /** What the cloud is called in a notice: DROPBOX. */
    private readonly name: string,
    private readonly hooks: SenderHooks,
    private readonly work: SenderWork,
  ) {
    document.addEventListener('visibilitychange', () => (document.hidden ? this.hidden() : void this.shown()));
    window.addEventListener('online', () => this.waiting.size && void this.flush(true));
    void this.catchUp();
  }

  /** The game stored a save in these slots. */
  saved(slots: readonly number[]): void {
    if (this.over || !slots.length) return;
    for (const slot of slots) this.waiting.set(slot, Date.now() + SETTLE_MS);
    this.schedule(SETTLE_MS);
    this.hooks.changed();
  }

  /** How the saves stand with the cloud, in a line for the menu. */
  get standing(): { text: string; amber: boolean } {
    const { name } = this;
    if (this.over) return { text: `${name} has ended the link. Your saves stay in this browser until you link it again.`, amber: true };
    if (this.elsewhere.length) {
      return {
        text: `Another device has saved in ${slotNames(this.elsewhere)} since. Exit to the console to get ${this.elsewhere.length > 1 ? 'those saves' : 'that save'}.`,
        amber: true,
      };
    }
    if (this.error !== null) return { text: `Not in ${name} yet: ${slotNames(this.outstanding())}. ${this.error}`, amber: true };
    if (this.asks.size) return { text: `${slotNames(this.asks)}: saved on another device too. Choose which save to keep in the console's save archives.`, amber: true };
    if (this.sending !== null || this.waiting.size) return { text: `Sending ${slotNames(this.outstanding())} to ${name}...`, amber: false };
    return { text: this.sentAt === null ? `Each save you make goes to ${name}` : `Saves are in ${name}. Last sent ${ago(this.sentAt)}`, amber: false };
  }

  private outstanding(): number[] {
    return [...new Set([...this.waiting.keys(), ...(this.sending === null ? [] : [this.sending])])];
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  /** Sends what is due, or with `all`, everything there is: the page may not get another moment. */
  private async flush(all = false): Promise<void> {
    if (all) for (const slot of this.waiting.keys()) this.waiting.set(slot, 0);
    // The round under way sees to it.
    if (this.sending !== null || this.over) return;
    clearTimeout(this.timer);
    for (;;) {
      const next = [...this.waiting].find(([, due]) => due <= Date.now())?.[0];
      if (next === undefined) break;
      this.waiting.delete(next);
      this.sending = next;
      this.hooks.changed();
      try {
        const settled = await this.work.push(next);
        this.sending = null;
        this.failures = 0;
        this.error = null;
        if (settled) {
          this.asks.delete(next);
          this.sentAt = Date.now();
        } else if (!this.asks.has(next)) {
          this.asks.add(next);
          this.hooks.say(`${slotNames([next])} WAS SAVED ON ANOTHER DEVICE TOO. BOTH SAVES ARE KEPT: CHOOSE BETWEEN THEM IN THE CONSOLE.`, true);
        }
      } catch (err) {
        this.sending = null;
        if (!this.waiting.has(next)) this.waiting.set(next, 0);
        this.failed(err);
        return;
      }
    }
    if (this.waiting.size) this.schedule(Math.max(0, Math.min(...this.waiting.values()) - Date.now()));
    this.hooks.changed();
  }

  private failed(err: unknown): void {
    if (!this.work.linked()) {
      this.over = true;
      this.waiting.clear();
      this.hooks.say(`${this.name} HAS ENDED THE LINK. YOUR SAVES STAY IN THIS BROWSER.`, true);
    } else {
      const reason = navigator.onLine ? (err instanceof Error ? err.message : String(err)) : 'There is no connection.';
      this.error = `${reason} The console keeps trying.`;
      // Said once, not at every try.
      if (!this.failures++) this.hooks.say(`${slotNames(this.outstanding())} NOT IN ${this.name} YET. ${this.error}`, true);
      this.schedule(RETRY_MS[Math.min(this.failures, RETRY_MS.length) - 1]!);
    }
    this.hooks.changed();
  }

  /** Saves of this game that never went out: the page was left before they could, to change the picture for one. */
  private async catchUp(): Promise<void> {
    try {
      const { asks, sent } = await this.work.rest();
      // No news to the player: the console has shown them, and the menu does.
      for (const slot of asks) this.asks.add(slot);
      if (sent) this.sentAt = Date.now();
      this.hooks.changed();
    } catch (err) {
      // The console sends them.
      console.warn('[cloud]', err);
    }
  }

  private hidden(): void {
    this.hiddenAt = Date.now();
    // A phone may put the page to sleep within moments.
    if (this.waiting.size) void this.flush(true);
  }

  private async shown(): Promise<void> {
    const away = this.hiddenAt === null ? 0 : Date.now() - this.hiddenAt;
    this.hiddenAt = null;
    if (away < AWAY_MS || this.over) return;
    let slots: number[];
    try {
      slots = await this.work.elsewhere();
    } catch {
      return;
    }
    const news = slots.some((slot) => !this.elsewhere.includes(slot));
    this.elsewhere = slots;
    if (news) this.hooks.say(`ANOTHER DEVICE HAS SAVED IN ${slotNames(slots)} SINCE. EXIT TO THE CONSOLE TO GET ${slots.length > 1 ? 'THOSE SAVES' : 'THAT SAVE'}.`, true);
    this.hooks.changed();
  }
}

/** The sender for a game's saves. Null when the console is not linked to a cloud. */
export function senderFor(game: GameId, hooks: SenderHooks, cloud: Cloud | null = activeCloud()): SaveSender | null {
  if (!cloud) return null;
  return new SaveSender(cloud.name.toUpperCase(), hooks, {
    push: (slot) => pushSave(game, slot, cloud),
    rest: async () => {
      const result = await sendRest(game, cloud);
      return { asks: result?.asks.map(({ slot }) => slot) ?? [], sent: !!result?.sent.length };
    },
    elsewhere: () => newerThere(game, cloud),
    linked: () => cloud.link() !== null,
  });
}
