/** Game controllers: what is read off one, and what the console makes of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { padHints } from '../../src/launcher/pad';
import { makerOf, padName, Pads, repeating, wayOf, type PadButton, type PadListener } from '../../src/lib/pad';
import { stepFrom } from '../../src/player/pick';

/** As the standard layout has them. */
const ORDER: PadButton[] = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'view', 'menu', 'ls', 'rs', 'up', 'down', 'left', 'right'];
const FRAME = 16;

interface FakePad {
  id: string;
  connected: boolean;
  mapping: string;
  axes: number[];
  buttons: { pressed: boolean; value: number }[];
}

let now: number;
let frames: Map<number, (now: number) => void>;
let asked: number;
let page: { hasFocus: () => boolean };
let frame: EventTarget;
let plugged: (FakePad | null)[];
let kept: Map<string, string>;
let heard: string[];

const fakePad = (id = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', mapping = 'standard'): FakePad => ({
  id,
  connected: true,
  mapping,
  axes: [0, 0, 0, 0],
  buttons: ORDER.map(() => ({ pressed: false, value: 0 })),
});

const listener: PadListener = {
  down: (button) => heard.push(`${button} down`),
  up: (button) => heard.push(`${button} up`),
  sticks: (left, right, ms) => heard.push(`sticks ${left.x.toFixed(2)},${left.y.toFixed(2)} ${right.x.toFixed(2)},${right.y.toFixed(2)} ${ms}`),
  used: (inUse) => heard.push(inUse ? 'in use' : 'put down'),
  strange: () => heard.push('strange'),
};

function set(pad: FakePad, button: PadButton, value: number): void {
  pad.buttons[ORDER.indexOf(button)] = { pressed: value > 0, value };
}

/** The page draws so many times, so long after one another, and what was heard meanwhile. */
function pass(times = 1, ms = FRAME): string[] {
  for (let turn = 0; turn < times; turn++) {
    now += ms;
    // As a browser does it: in the order they were asked for, and not what one of them has just called off.
    for (const id of [...frames.keys()]) {
      const draw = frames.get(id);
      frames.delete(id);
      draw?.(now);
    }
  }
  return heard.splice(0);
}

/** An event the player's own hand makes, or (`trusted` false) one the page made up. */
function happens(type: string, extra: object = {}, trusted = true): void {
  const event = Object.assign(new Event(type), extra);
  Object.defineProperty(event, 'isTrusted', { value: trusted });
  frame.dispatchEvent(event);
}

beforeEach(() => {
  now = 1000;
  frames = new Map();
  asked = 0;
  page = { hasFocus: () => true };
  frame = new EventTarget();
  plugged = [null, null, null, null];
  kept = new Map();
  heard = [];
  vi.stubGlobal('window', frame);
  vi.stubGlobal('document', page);
  vi.stubGlobal('navigator', { getGamepads: () => plugged });
  vi.stubGlobal('performance', { now: () => now });
  vi.stubGlobal('requestAnimationFrame', (draw: (now: number) => void) => {
    frames.set(++asked, draw);
    return asked;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('reading a controller', () => {
  it('says when a button goes down and when it comes up, once each', () => {
    const pad = (plugged[0] = fakePad());
    const pads = new Pads(listener);
    pass(40);
    set(pad, 'a', 1);
    expect(pass(3)).toEqual(['in use', 'a down']);
    set(pad, 'a', 0);
    expect(pass(3)).toEqual(['a up']);
    expect(pads.maker).toBe('xbox');
  });

  it('costs nothing until there is one', () => {
    new Pads(listener);
    expect(frames.size).toBe(0);
    plugged[2] = fakePad();
    happens('gamepadconnected', { gamepad: plugged[2] });
    expect(frames.size).toBe(1);
    // Pulled out, it lets go of what it held, and the page stops asking.
    pass(40);
    set(plugged[2], 'rb', 1);
    expect(pass()).toEqual(['in use', 'rb down']);
    plugged[2] = null;
    expect(pass()).toEqual(['rb up']);
    expect(frames.size).toBe(0);
  });

  it('leaves alone a controller whose layout the browser does not know, and says so', () => {
    const pad = (plugged[0] = fakePad('Some old stick', ''));
    new Pads(listener);
    happens('gamepadconnected', { gamepad: pad });
    set(pad, 'a', 1);
    pad.axes = [1, 1, 1, 1];
    expect(pass(3)).toEqual(['strange']);
  });

  it('takes a trigger for pressed from half way, until it is well back', () => {
    const pad = (plugged[0] = fakePad());
    new Pads(listener);
    pass(40);
    set(pad, 'rt', 0.3);
    expect(pass()).toEqual([]);
    set(pad, 'rt', 0.6);
    expect(pass()).toEqual(['in use', 'rt down']);
    set(pad, 'rt', 0.45);
    expect(pass()).toEqual([]);
    set(pad, 'rt', 0.2);
    expect(pass()).toEqual(['rt up']);
  });

  it('does nothing with a button held since before the page, until it was let go', () => {
    const pad = (plugged[0] = fakePad());
    set(pad, 'a', 1);
    new Pads(listener);
    expect(pass(60)).toEqual([]);
    set(pad, 'a', 0);
    expect(pass(2)).toEqual([]);
    set(pad, 'a', 1);
    expect(pass()).toEqual(['in use', 'a down']);
  });

  it('hears the first press of one that shows up only by being pressed', () => {
    new Pads(listener);
    now += 5000;
    const pad = (plugged[0] = fakePad());
    set(pad, 'menu', 1);
    happens('gamepadconnected', { gamepad: pad });
    expect(pass()).toEqual(['in use', 'menu down']);
  });

  it('does not listen behind another window, and lets go of what was held', () => {
    const pad = (plugged[0] = fakePad());
    new Pads(listener);
    pass(40);
    set(pad, 'a', 1);
    pass();
    page.hasFocus = () => false;
    expect(pass()).toEqual(['a up']);
    set(pad, 'b', 1);
    expect(pass(3)).toEqual([]);
  });

  it('evens out the sticks: at rest in the middle, all of the way at the end, and as far every way', () => {
    const pad = (plugged[0] = fakePad());
    new Pads(listener);
    pass(40);
    pad.axes = [0.12, -0.1, 0, 0];
    expect(pass()).toEqual([]);
    pad.axes = [0.97, 0, 0, 0];
    expect(pass()).toEqual(['in use', `sticks 1.00,0.00 0.00,0.00 ${FRAME}`]);
    // Into a corner: no faster than straight on.
    pad.axes = [0.8, 0.8, 0, 0];
    expect(pass()).toEqual([`sticks 0.71,0.71 0.00,0.00 ${FRAME}`]);
    // Back at rest it is said once more, so that what it moved can stop.
    pad.axes = [0, 0, 0, 0];
    expect(pass(3)).toEqual([`sticks 0.00,0.00 0.00,0.00 ${FRAME}`]);
  });

  it('knows what the player uses: a controller until a key, a click or a mouse that moves', () => {
    const pad = (plugged[0] = fakePad('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'));
    const pads = new Pads(listener);
    pass(40);
    set(pad, 'a', 1);
    pass();
    set(pad, 'a', 0);
    pass();
    expect(pads.inUse).toBe(true);
    // What the page makes up itself, and a mouse that did not move, are not the player's hand.
    happens('mousemove', { movementX: 4, movementY: 0 }, false);
    happens('keydown', {}, false);
    happens('mousemove', { movementX: 0, movementY: 0 });
    expect(pads.inUse).toBe(true);
    // The next page knows it from the start, by the names on its buttons.
    expect(new Pads(listener)).toMatchObject({ inUse: true, maker: 'playstation' });

    happens('mousemove', { movementX: 4, movementY: 0 });
    expect(pads.inUse).toBe(false);
    expect(new Pads(listener).inUse).toBe(false);
  });

  it('tells whose controller it is by the names browsers give it', () => {
    expect(makerOf('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox');
    expect(makerOf('045e-028e-Microsoft X-Box 360 pad')).toBe('xbox');
    expect(makerOf('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe('playstation');
    expect(makerOf('054c-0ce6-DualSense Wireless Controller')).toBe('playstation');
    expect(makerOf('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)')).toBe('nintendo');
    expect(makerOf('8BitDo Ultimate Wireless / Pro 2 Wired Controller')).toBe('xbox');
    // The same place under the thumb, by the name printed there.
    expect(['xbox', 'playstation', 'nintendo'].map((maker) => padName('a', maker as 'xbox'))).toEqual(['A', 'CROSS', 'B']);
    expect(padName('view', null)).toBe('VIEW');
  });
});

describe('a stick as a D-pad', () => {
  it('means a way once it is well over, and holds it until it is well back', () => {
    expect(wayOf({ x: 0.5, y: 0.1 }, null)).toBeNull();
    expect(wayOf({ x: 0.7, y: 0.1 }, null)).toBe('right');
    expect(wayOf({ x: 0.5, y: 0.1 }, 'right')).toBe('right');
    expect(wayOf({ x: 0.3, y: 0.1 }, 'right')).toBeNull();
    expect(wayOf({ x: 0.2, y: -0.9 }, 'right')).toBe('up');
    expect(wayOf({ x: 0, y: 0 }, null)).toBeNull();
  });

  it('repeats while it is held, after a moment, as a key does', () => {
    let times = 0;
    const stop = repeating(() => times++);
    expect(times).toBe(1);
    pass(26); // 416 ms
    expect(times).toBe(1);
    pass();
    expect(times).toBe(2);
    pass(3 * 7); // three times 112 ms
    expect(times).toBe(5);
    stop();
    pass(300);
    expect(times).toBe(5);
  });

  it('takes a tap for a tap on a page that is slow to draw', () => {
    const pad = (plugged[0] = fakePad());
    let times = 0;
    let stop: (() => void) | undefined;
    new Pads({ ...listener, down: () => (stop = repeating(() => times++)), up: () => stop?.() });
    pass();
    set(pad, 'down', 1);
    pass(1, 2000);
    expect(times).toBe(1);
    // Up again by the time the page draws next, two seconds on.
    set(pad, 'down', 0);
    pass(2, 2000);
    expect(times).toBe(1);

    // Held all that time it is one more, not one for every eleventh of a second gone by.
    set(pad, 'down', 1);
    pass(1, 2000);
    expect(times).toBe(2);
    pass(1, 2000);
    expect(times).toBe(3);
  });
});

describe('going over buttons', () => {
  const button = (name: string, left: number, top: number, width = 100, height = 30) =>
    ({ name, getBoundingClientRect: () => ({ left, top, width, height }) }) as unknown as Element & { name: string };
  // Two rows as the menu over a game has them, each centred, and a wide one of its own under them.
  const [resume, full, exit, picture, report, wide] = [
    button('resume', 100, 0),
    button('full', 220, 0),
    button('exit', 340, 0),
    button('picture', 160, 50),
    button('report', 280, 50),
    button('wide', 0, 100, 600),
  ];
  const all = [resume!, full!, exit!, picture!, report!, wide!];
  const step = (from: Element, way: 'up' | 'down' | 'left' | 'right') => stepFrom(from, all, way)?.name;

  it('stays in its row sideways, and comes round at its end', () => {
    expect(step(resume!, 'right')).toBe('full');
    expect(step(full!, 'left')).toBe('resume');
    expect(step(exit!, 'right')).toBe('resume');
    expect(step(resume!, 'left')).toBe('exit');
    // One alone in its row has nowhere to go.
    expect(step(wide!, 'right')).toBeUndefined();
  });

  it('goes to what is nearest in the next row, and comes round at the last', () => {
    expect(step(resume!, 'down')).toBe('picture');
    expect(step(exit!, 'down')).toBe('report');
    expect(step(report!, 'up')).toMatch(/full|exit/);
    expect(step(picture!, 'down')).toBe('wide');
    expect(step(wide!, 'down')).toBe('full');
    expect(step(resume!, 'up')).toBe('wide');
  });
});

describe('the line of keys, for a controller', () => {
  it('names its buttons, and leaves out what it has none for', () => {
    expect(
      padHints(
        [
          ['↑↓', 'SELECT'],
          ['ENTER', 'OPEN'],
          ['1-7', 'JUMP'],
          ['ESC', 'BACK'],
        ],
        'playstation',
      ),
    ).toEqual([
      ['↑↓', 'SELECT'],
      ['CROSS', 'OPEN'],
      ['CIRCLE', 'BACK'],
    ]);
  });

  it("gives X and Y the first two letters a screen answers to, and LB and RB what turns its pages", () => {
    expect(
      padHints(
        [
          ['C', 'COMPLETE'],
          ['R', 'NEW GAME'],
          ['V', 'VARIABLES'],
          ['TAB', 'SECTION'],
        ],
        'xbox',
      ),
    ).toEqual([
      ['X', 'COMPLETE'],
      ['Y', 'NEW GAME'],
      ['LB/RB', 'SECTION'],
    ]);
  });
});
