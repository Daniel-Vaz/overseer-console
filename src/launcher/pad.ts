/**
 * A game controller in the console: its buttons press the keys the console's
 * screens answer to anyway, so there is nothing for a screen to know of it.
 */
import { padName, Pads, repeating, wayOf, type PadButton, type PadMaker, type PadWay } from '../lib/pad';
import type { Hint } from './types';

const ARROWS: Record<PadWay, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

/** How fast the right stick scrolls a screen, pushed all the way: pixels in a millisecond. */
const SCROLL_SPEED = 1.3;

/** Presses a key where the player is. True when the screen had a use for it. */
function press(key: string, shiftKey = false): boolean {
  const target = document.activeElement ?? document.body;
  const event = { key, code: key, shiftKey, bubbles: true, cancelable: true };
  const used = !target.dispatchEvent(new KeyboardEvent('keydown', event));
  target.dispatchEvent(new KeyboardEvent('keyup', event));
  return used;
}

export interface PadScreen {
  /** The main directory is on the screen: MENU continues the latest save there. */
  main(): boolean;
  /** The line of keys under the screen. */
  hints(): readonly Hint[];
  scroll(pixels: number): void;
  /** Whose controller is in use, or null for none. */
  used(maker: PadMaker | null): void;
  /** One was connected that the browser does not know the layout of. */
  strange(): void;
}

/** What a screen does at a letter of its own (T TAG, P RULES), as its line of keys says: the first two are X's and Y's. */
const lettersOf = (hints: readonly Hint[]): string[] =>
  hints
    .map(([key]) => key)
    .filter((key) => /^[A-Z]$/.test(key))
    .slice(0, 2);

export function consolePad(screen: PadScreen): void {
  /** What ends with letting go of each button. */
  const held = new Map<PadButton, () => void>();
  let stick: { way: PadWay; stop: () => void } | null = null;

  const enter = () => {
    // A key made up by a page does nothing by itself: a button in focus that no list answers for is clicked instead.
    if (!press('Enter') && document.activeElement instanceof HTMLElement && document.activeElement.matches('button, a')) document.activeElement.click();
  };
  /** LB and RB: another kind of what a list holds, another section (the save editor), or a page further. */
  const turn = (back: boolean) => {
    if (screen.hints().some(([key]) => key === '[ ]')) press(back ? '[' : ']');
    else if (!press('Tab', back)) press(back ? 'PageUp' : 'PageDown');
  };

  const pads = new Pads({
    down(button) {
      switch (button) {
        case 'up':
        case 'down':
        case 'left':
        case 'right':
          held.set(button, repeating(() => press(ARROWS[button])));
          break;
        case 'a':
          enter();
          break;
        case 'b':
          press('Escape');
          break;
        case 'x':
        case 'y': {
          const letter = lettersOf(screen.hints())[button === 'x' ? 0 : 1];
          if (letter) press(letter.toLowerCase());
          break;
        }
        case 'menu':
          if (!screen.main() || !press('c')) enter();
          break;
        case 'lb':
        case 'rb':
          turn(button === 'lb');
          break;
      }
    },
    up(button) {
      held.get(button)?.();
      held.delete(button);
    },
    sticks(left, right, ms) {
      const way = wayOf(left, stick?.way ?? null);
      if (way !== (stick?.way ?? null)) {
        stick?.stop();
        stick = way && { way, stop: repeating(() => press(ARROWS[way])) };
      }
      if (right.y) screen.scroll(right.y * Math.abs(right.y) * SCROLL_SPEED * ms);
    },
    used: (inUse) => screen.used(inUse ? pads.maker : null),
    strange: () => screen.strange(),
  });
  screen.used(pads.inUse ? pads.maker : null);
}

/** The line of keys under a screen, as a controller has them. Those it has no button for are left out. */
export function padHints(hints: readonly Hint[], maker: PadMaker): Hint[] {
  const shoulders = `${padName('lb', maker)}/${padName('rb', maker)}`;
  const names: Record<string, string> = {
    '↑↓': '↑↓',
    '←→': '←→',
    '<- ->': '←→',
    ENTER: padName('a', maker),
    ESC: padName('b', maker),
    TAB: shoulders,
    '[ ]': shoulders,
    'PGUP/PGDN': shoulders,
    'ANY KEY': padName('a', maker),
  };
  const [x, y] = lettersOf(hints);
  if (x) names[x] = padName('x', maker);
  if (y) names[y] = padName('y', maker);
  return hints.flatMap(([key, label]): Hint[] => (names[key] ? [[names[key], label]] : []));
}
