/**
 * Game controllers. A browser does not say when a button of one is pressed:
 * it has to be asked. So while there is one it is asked at every frame, and
 * what has changed is handed on: buttons going down and coming up, and how
 * far the sticks are pushed.
 *
 * Only a controller whose layout the browser knows is heard ("standard",
 * which every current Xbox, PlayStation and Switch controller has). On any
 * other, what looks like a stick pushed all the way may be a trigger at rest.
 */
import { QUICK_SAVE_SLOT } from './autosave';

/** The buttons by where they are, called as on an Xbox controller, in the order of the standard layout. */
const BUTTONS = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'view', 'menu', 'ls', 'rs', 'up', 'down', 'left', 'right'] as const;
export type PadButton = (typeof BUTTONS)[number];

/** The four ways of the D-pad. */
export type PadWay = 'up' | 'down' | 'left' | 'right';

/** How far a stick is pushed: from -1 to 1 each way, right and down being more. */
export interface Stick {
  readonly x: number;
  readonly y: number;
}

/** Whose names a controller's buttons go by. */
export type PadMaker = 'xbox' | 'playstation' | 'nintendo';

export interface PadListener {
  down(button: PadButton): void;
  up(button: PadButton): void;
  /** At every look while a stick is pushed, and once more when both are back. `ms`: since the last look. */
  sticks(left: Stick, right: Stick, ms: number): void;
  /** The controller became what the player last used, or something else did. */
  used?(inUse: boolean): void;
  /** One was connected whose layout the browser does not know. */
  strange?(): void;
}

const REST: Stick = { x: 0, y: 0 };
/** A stick at rest is never quite in the middle, and one pushed all the way does not quite reach the end. */
const DEAD = 0.2;
const FULL = 0.95;
/** A trigger counts as pressed from half way, until it is well back: resting a finger on it does nothing. */
const TRIGGER = { down: 0.5, up: 0.35 };
/** A button that is down as the page opens was pressed on the page before, and does nothing here. */
const OPENING_MS = 500;
/** The longest a look can count for: a page that was hidden has not moved the pointer meanwhile. */
const LONGEST_MS = 100;
/** Which maker's controller the player used last, for the page this one goes to. */
const KEY = 'overseer-console:pad';

const isMaker = (value: unknown): value is PadMaker => value === 'xbox' || value === 'playstation' || value === 'nintendo';

/** The browsers name a controller each in their own way; the maker's USB number is in most of the names. */
export function makerOf(id: string): PadMaker {
  if (/054c|playstation|dualshock|dualsense/i.test(id)) return 'playstation';
  if (/057e|nintendo|joy-?con|pro controller/i.test(id)) return 'nintendo';
  return 'xbox';
}

const NAMES: Record<PadMaker, Partial<Record<PadButton, string>>> = {
  xbox: { ls: 'LEFT STICK', rs: 'RIGHT STICK' },
  playstation: {
    a: 'CROSS',
    b: 'CIRCLE',
    x: 'SQUARE',
    y: 'TRIANGLE',
    lb: 'L1',
    rb: 'R1',
    lt: 'L2',
    rt: 'R2',
    view: 'SHARE',
    menu: 'OPTIONS',
    ls: 'L3',
    rs: 'R3',
  },
  // The same places as on the others, and other letters on them.
  nintendo: { a: 'B', b: 'A', x: 'Y', y: 'X', lb: 'L', rb: 'R', lt: 'ZL', rt: 'ZR', view: 'MINUS', menu: 'PLUS', ls: 'LEFT STICK', rs: 'RIGHT STICK' },
};

/** What a button is called on the player's controller: A, CROSS. */
export function padName(button: PadButton, maker: PadMaker | null): string {
  return NAMES[maker ?? 'xbox'][button] ?? button.toUpperCase();
}

/**
 * What each button does in a game (see src/player/pad.ts), for the console to
 * explain. `lights`: whether this game lights up what lies on the ground.
 */
export function padLayout(maker: PadMaker | null, lights = true): [what: string, meaning: string][] {
  const name = (button: PadButton) => padName(button, maker);
  return [
    ['Left stick', 'Move the pointer'],
    ['Right stick', 'Scroll the map, or a list'],
    [name('a'), 'Click. Hold for the action menu or a drag'],
    [name('x'), 'Switch the cursor between walking and using'],
    [name('b'), "ESC: skip, close, the game's options"],
    [name('menu'), 'ENTER: yes, done'],
    [name('y'), 'Inventory'],
    ['D-pad', 'Up skilldex, right Pip-Boy, down character, left map'],
    [name('rt'), 'Start a fight. In a fight, end your turn'],
    ...(lights ? ([[name('lt'), 'Hold it to light up what lies on the ground']] as [string, string][]) : []),
    [name('lb'), 'Use the other hand'],
    [name('rb'), 'Next attack mode of the weapon in hand'],
    [`${name('view')} + ${name('rb')}`, `Quick save, in slot ${String(QUICK_SAVE_SLOT).padStart(2, '0')}`],
    [`${name('view')} + ${name('lb')}`, 'Quick load'],
    ['Stick clicks', 'Left: centre on you. Right: fast forward'],
    [name('view'), "The console's menu"],
  ];
}

/** Evens out a stick: still in the middle, all of the way at its end, and as far in every direction. */
function shaped(x = 0, y = 0): Stick {
  const length = Math.hypot(x, y);
  if (!(length > DEAD)) return REST;
  const scale = Math.min(1, (length - DEAD) / (FULL - DEAD)) / length;
  return { x: x * scale, y: y * scale };
}

/** How far a stick is pushed before it counts as one way of the D-pad, and how far back it comes before it no longer does. */
const WAY = { from: 0.6, until: 0.4 };

/** The way a stick points, if it is pushed far enough to mean one. `now`: the way it pointed at the last look. */
export function wayOf({ x, y }: Stick, now: PadWay | null): PadWay | null {
  const sideways = Math.abs(x) > Math.abs(y);
  const length = Math.abs(sideways ? x : y);
  const way = sideways ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up';
  return length > (way === now ? WAY.until : WAY.from) ? way : null;
}

const further = (a: Stick, b: Stick): Stick => (Math.hypot(b.x, b.y) > Math.hypot(a.x, a.y) ? b : a);

/** The controllers there are. None where the page may not ask, or is not served securely. */
function connected(): Gamepad[] {
  try {
    return [...(navigator.getGamepads?.() ?? [])].filter((pad): pad is Gamepad => !!pad?.connected && pad.mapping === 'standard');
  } catch {
    return [];
  }
}

/** How long a button is held before it repeats, and how long from one time to the next. */
const REPEAT_MS = { first: 420, next: 110 };

/**
 * Does something now, and again and again until told to stop, as a key held
 * down does. At most once a frame, which is how often a controller is looked
 * at: by a clock of its own, a page slow to draw would take a tap for a
 * button held long.
 */
export function repeating(action: () => void): () => void {
  action();
  let due = performance.now() + REPEAT_MS.first;
  const pass = (now: number) => {
    frame = requestAnimationFrame(pass);
    if (now < due) return;
    due = now + REPEAT_MS.next;
    action();
  };
  let frame = requestAnimationFrame(pass);
  return () => cancelAnimationFrame(frame);
}

/** Every controller there is, taken for one: any of them plays. */
export class Pads {
  private readonly held = new Set<PadButton>();
  /** Down since before this page: nothing until it has been let go. Unset until the first look. */
  private before: Set<PadButton> | null = null;
  private readonly opened = performance.now();
  private watching = false;
  private lastLook = 0;
  private pushed = false;
  /** Whose controller the player uses, or used last. */
  maker: PadMaker | null = null;
  /** The controller is what the player last used: not keys, a mouse or the screen. */
  inUse = false;

  constructor(private readonly listener: PadListener) {
    try {
      const last = sessionStorage.getItem(KEY);
      if (isMaker(last)) {
        this.maker = last;
        this.inUse = true;
      }
    } catch {
      // Then the first button pressed here says so.
    }
    window.addEventListener('gamepadconnected', (event) => {
      if (event.gamepad.mapping === 'standard') this.watch();
      else this.listener.strange?.();
    });
    const other = (event: Event) => {
      // What this page makes up itself (the pointer a stick moves) is not the player's hand.
      if (event.isTrusted) this.use(false);
    };
    for (const type of ['keydown', 'pointerdown', 'wheel'] as const) window.addEventListener(type, other, { capture: true, passive: true });
    // The browser sends a move without any movement when what is under the mouse changes.
    window.addEventListener('mousemove', (event) => (event.movementX || event.movementY) && other(event), { capture: true, passive: true });
    this.watch();
  }

  /** There is a controller, as far as the browser says: it keeps quiet about one until a button of it is pressed. */
  get present(): boolean {
    return this.watching;
  }

  private use(inUse: boolean): void {
    if (inUse === this.inUse) return;
    this.inUse = inUse;
    this.remember();
    this.listener.used?.(inUse);
  }

  private remember(): void {
    try {
      if (this.inUse && this.maker) sessionStorage.setItem(KEY, this.maker);
      else sessionStorage.removeItem(KEY);
    } catch {
      // The next page then finds out for itself.
    }
  }

  private watch(): void {
    if (this.watching || !connected().length) return;
    this.watching = true;
    this.lastLook = performance.now();
    requestAnimationFrame((now) => this.look(now));
  }

  private look(now: number): void {
    const pads = connected();
    this.watching = pads.length > 0;
    if (this.watching) requestAnimationFrame((next) => this.look(next));
    const ms = Math.min(LONGEST_MS, Math.max(0, now - this.lastLook));
    this.lastLook = now;

    const down = new Set<PadButton>();
    let left = REST;
    let right = REST;
    // Every page that shows hears a controller, one behind the window of another game included. Only the one in front listens.
    for (const pad of document.hasFocus() ? pads : []) {
      const before = down.size;
      BUTTONS.forEach((name, index) => {
        const button = pad.buttons[index];
        if (!button) return;
        const trigger = name === 'lt' || name === 'rt';
        if (trigger ? button.value > (this.held.has(name) ? TRIGGER.up : TRIGGER.down) : button.pressed) down.add(name);
      });
      const [leftX, leftY, rightX, rightY] = pad.axes;
      const sticks = [shaped(leftX, leftY), shaped(rightX, rightY)] as const;
      left = further(left, sticks[0]);
      right = further(right, sticks[1]);
      if (down.size > before || sticks[0] !== REST || sticks[1] !== REST) this.maker = makerOf(pad.id);
    }

    this.before ??= now - this.opened < OPENING_MS ? new Set(down) : new Set();
    for (const button of this.before) {
      if (down.has(button)) down.delete(button);
      else this.before.delete(button);
    }

    for (const button of [...this.held]) {
      if (down.has(button)) continue;
      this.held.delete(button);
      this.listener.up(button);
    }
    const pushed = left !== REST || right !== REST;
    if (pushed || down.size) this.use(true);
    for (const button of down) {
      if (this.held.has(button)) continue;
      this.held.add(button);
      this.listener.down(button);
    }
    if (pushed || this.pushed) this.listener.sticks(left, right, ms);
    this.pushed = pushed;
  }
}
