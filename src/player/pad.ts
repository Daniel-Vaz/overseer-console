/**
 * Playing with a game controller. The games know a mouse and keys, and that
 * is what they get: a stick moves the pointer that fingers move, and the
 * buttons are the mouse's and keys the games answer to. While the console has
 * the screen (the start gate, its menu, a fault) they work that instead.
 */
import type { Engine } from '../lib/engine/host';
import { padName, Pads, repeating, wayOf, type PadButton, type PadMaker, type PadWay, type Stick } from '../lib/pad';
import { stepFrom } from './pick';
import type { TouchControls } from './touch/controls';
import type { MouseButton } from './touch/gestures';
import { ENTER_KEY, ESCAPE_KEY, keyByCode, sendKey } from './touch/keyboard';

export interface PadHost {
  canvas: HTMLElement;
  /** Whose pointer and keyboard the controller uses. */
  touch: Pick<TouchControls, 'keyboard' | 'pointer' | 'typing' | 'byPad'>;
  /** The game has the screen. */
  playing(): boolean;
  /** The game is ready, and waits for the player to begin it. */
  atGate(): boolean;
  engine(): Pick<Engine, 'inGame' | 'playerTurn' | 'quantityDialog'> | null;
  /** What the console shows over the game: the controller goes over its buttons. */
  screen: HTMLElement;
  /** A key for what is shown there. */
  key(key: 'enter' | 'escape'): void;
  openMenu(): void;
  closeMenu(): void;
  toggleFast(): void;
  /** What lies on the ground lit up, or no longer. */
  light(on: boolean): void;
  /** The player did something in the game. */
  acted(): void;
  /** The controller became what the player last used, or something else did. */
  used(inUse: boolean): void;
  /** One was connected that the browser does not know the layout of. */
  strange(): void;
}

/** The pointer crosses the picture in this long, with the stick pushed all the way. */
const SWEEP_MS = 900;
/** With the stick barely pushed it creeps, for a small button; the rest of its speed comes in with the square of the push. */
const CREEP = 0.12;
/** One step of scrolling in this long, with the stick pushed all the way: the map's, and a list's, which goes a row at a time. */
const SCROLL_MS = { map: 45, list: 150 };
/** The same for what the console shows, in pixels a millisecond. */
const SCREEN_SPEED = 1.3;

/** The D-pad opens the screens of a game in progress: skilldex, Pip-Boy, character and map. */
const SCREENS: Record<PadWay, string> = { up: 'KeyS', right: 'KeyP', down: 'KeyC', left: 'Tab' };
/** Before that it goes over the saves there are to load. */
const ARROWS: Record<PadWay, string> = { up: 'ArrowUp', right: 'ArrowRight', down: 'ArrowDown', left: 'ArrowLeft' };

/** Holds a key of the keyboard down. Returns what lets go of it. */
function hold(key: Parameters<typeof sendKey>[1] | undefined): (() => void) | undefined {
  if (!key) return undefined;
  sendKey('keydown', key);
  return () => sendKey('keyup', key);
}

export class PadPlay {
  private readonly pads: Pads;
  /** What ends with letting go of each button that is down. */
  private readonly held = new Map<PadButton, () => void>();
  /** VIEW opens the menu as it comes up, unless it was held for another button. */
  private view: 'up' | 'alone' | 'used' = 'up';
  /** The part of a step of scrolling the stick has gone. Null while it is at rest. */
  private turned: { x: number; y: number } | null = null;
  /** The left stick as a D-pad, over the console's own buttons. */
  private stick: { way: PadWay; stop: () => void } | null = null;

  constructor(private readonly host: PadHost) {
    this.pads = new Pads({
      down: (button) => this.down(button),
      up: (button) => {
        const release = this.held.get(button);
        this.held.delete(button);
        release?.();
      },
      sticks: (left, right, ms) => (host.playing() ? this.move(left, right, ms) : this.browse(left, right, ms)),
      used: (inUse) => {
        if (!inUse) host.touch.keyboard.unmark();
        else if (host.touch.typing) host.touch.keyboard.mark();
        host.used(inUse);
        // Once the button that brought it into use has been dealt with: it shows where the player is, and presses nothing.
        queueMicrotask(() => this.pick());
      },
      strange: () => host.strange(),
    });
    host.touch.byPad = () => this.inUse;
    // Whatever the console shows next, one of its buttons is picked out for A.
    new MutationObserver(() => this.pick()).observe(host.screen, { childList: true });
  }

  /** The controller is what the player last used. */
  get inUse(): boolean {
    return this.pads.inUse;
  }

  /** There is one, in use or not. */
  get present(): boolean {
    return this.pads.present;
  }

  /** Whose controller it is, for the names of its buttons. */
  get maker(): PadMaker | null {
    return this.pads.maker;
  }

  /** What a button is called on the player's controller. */
  name(button: PadButton): string {
    return padName(button, this.pads.maker);
  }

  /** Lets go of everything: the game is being suspended or left. */
  releaseAll(): void {
    // Not a reason to open the menu.
    if (this.view === 'alone') this.view = 'used';
    for (const release of this.held.values()) release();
    this.held.clear();
    this.turned = null;
  }

  private down(button: PadButton): void {
    const release = this.host.playing() ? this.play(button) : this.choose(button);
    if (release) this.held.set(button, release);
  }

  // -------------------------------------------------------------------
  // In the game
  // -------------------------------------------------------------------

  private play(button: PadButton): (() => void) | undefined {
    const { host } = this;
    const engine = host.engine();
    const inGame = !!engine?.inGame();
    host.acted();

    if (button === 'view') {
      this.view = 'alone';
      return () => {
        const alone = this.view === 'alone';
        this.view = 'up';
        if (alone) host.openMenu();
      };
    }
    // Where a mouse may have left it.
    host.touch.pointer.offEdge();
    if (this.view !== 'up') {
      this.view = 'used';
      if (!inGame || host.touch.typing) return undefined;
      return button === 'rb' ? hold(keyByCode('F6')) : button === 'lb' ? hold(keyByCode('F7')) : undefined;
    }
    if (button === 'b') return hold(ESCAPE_KEY);
    if (button === 'menu') return hold(ENTER_KEY);
    // While the game waits for text its commands are letters.
    if (host.touch.typing) return this.write(button);

    switch (button) {
      case 'a':
        return this.click('left');
      case 'x':
        return this.click('right');
      case 'rs':
        host.toggleFast();
        return undefined;
      case 'lt':
        host.light(true);
        return () => host.light(false);
      case 'up':
      case 'down':
      case 'left':
      case 'right':
        return hold(keyByCode((inGame ? SCREENS : ARROWS)[button]));
    }
    // The rest are for a game in progress: in the main menu the same keys play the introduction or start a new game.
    if (!inGame) return undefined;
    switch (button) {
      case 'y':
        return hold(keyByCode('KeyI'));
      case 'lb':
        return hold(keyByCode('KeyB'));
      case 'rb':
        return hold(keyByCode('KeyN'));
      case 'ls':
        return hold(keyByCode('Home'));
      case 'rt':
        // A starts a fight, and means "all" where the game asks how many. SPACE ends a turn.
        return hold(keyByCode(engine?.playerTurn() && !engine.quantityDialog() ? 'Space' : 'KeyA'));
    }
    return undefined;
  }

  /** On the keyboard that comes up when the game waits for text. */
  private write(button: PadButton): (() => void) | undefined {
    const { keyboard } = this.host.touch;
    switch (button) {
      case 'up':
      case 'down':
      case 'left':
      case 'right':
        return repeating(() => keyboard.mark(button));
      case 'a':
        return keyboard.hold();
      case 'x':
        return keyboard.hold('Backspace');
      case 'y':
        return keyboard.hold('Space');
      case 'lb':
        return keyboard.hold('@shift');
    }
    return undefined;
  }

  private click(button: MouseButton): () => void {
    const { pointer } = this.host.touch;
    pointer.press(button);
    return () => pointer.release(button);
  }

  private move(left: Stick, right: Stick, ms: number): void {
    const { pointer } = this.host.touch;
    this.stick?.stop();
    this.stick = null;
    this.host.acted();

    if (left.x || left.y) {
      const speed = (this.host.canvas.clientWidth / SWEEP_MS) * (CREEP + (1 - CREEP) * (left.x ** 2 + left.y ** 2));
      pointer.nudge(left.x * speed * ms, left.y * speed * ms);
    } else {
      // Pushed against the edge it scrolls the map, as a mouse does; let go, it stops.
      pointer.offEdge();
    }

    if (!right.x && !right.y) {
      this.turned = null;
      return;
    }
    // Pushed over from rest it goes a step at once; held there, it goes on.
    const pace = ms / (pointer.overList() ? SCROLL_MS.list : SCROLL_MS.map);
    const { x, y } = this.turned ? { x: this.turned.x + right.x * pace, y: this.turned.y + right.y * pace } : { x: Math.round(right.x), y: Math.round(right.y) };
    const dx = Math.sign(Math.trunc(x));
    const dy = Math.sign(Math.trunc(y));
    // A game too busy to follow is not made to catch up afterwards.
    if ((dx || dy) && !pointer.scroll(dx, dy)) this.turned = { x: dx || x, y: dy || y };
    else this.turned = { x: x - dx, y: y - dy };
  }

  // -------------------------------------------------------------------
  // On what the console shows over it
  // -------------------------------------------------------------------

  private choose(button: PadButton): (() => void) | undefined {
    const { host } = this;
    if (host.atGate()) {
      host.key(button === 'b' ? 'escape' : 'enter');
      return undefined;
    }
    switch (button) {
      case 'up':
      case 'down':
      case 'left':
      case 'right':
        return repeating(() => this.pick(button));
      case 'a':
        this.picked()?.click();
        break;
      case 'b':
        host.key('escape');
        break;
      case 'view':
      case 'menu':
        host.closeMenu();
        break;
    }
    return undefined;
  }

  private browse(left: Stick, right: Stick, ms: number): void {
    const way = wayOf(left, this.stick?.way ?? null);
    if (way !== (this.stick?.way ?? null)) {
      this.stick?.stop();
      this.stick = way && { way, stop: repeating(() => this.pick(way)) };
    }
    if (right.y) this.host.screen.scrollBy({ top: right.y * Math.abs(right.y) * SCREEN_SPEED * ms });
  }

  private buttons(): HTMLButtonElement[] {
    return [...this.host.screen.querySelectorAll<HTMLButtonElement>('.actions button')];
  }

  private picked(): HTMLButtonElement | undefined {
    return this.buttons().find((button) => button.classList.contains('picked'));
  }

  /** Picks out the button A presses: the next one `way` from it, or where none is yet, the one to start from. */
  private pick(way?: PadWay): void {
    const buttons = this.buttons();
    const now = this.picked();
    const next = !this.inUse ? null : now ? ((way && stepFrom(now, buttons, way)) ?? now) : (buttons.find((button) => 'first' in button.dataset) ?? buttons[0]);
    for (const button of buttons) button.classList.toggle('picked', button === next);
    if (way) next?.scrollIntoView({ block: 'nearest' });
  }
}
