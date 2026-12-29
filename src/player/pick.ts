/**
 * Finding one's way over buttons with the four ways of a D-pad: which of
 * them comes next, by where they are on the page.
 */
import type { PadWay } from '../lib/pad';

/**
 * The next of `all` one way from `from`. Sideways it stays in its row; up and
 * down it goes to the next row, to what is nearest there. Past the end it
 * comes round to the other side. Null when there is nothing that way at all.
 */
export function stepFrom<T extends Element>(from: Element, all: Iterable<T>, way: PadWay): T | null {
  const place = (element: Element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2, reach: height / 2 };
  };
  const here = place(from);
  const sideways = way === 'left' || way === 'right';
  const forwards = way === 'right' || way === 'down' ? 1 : -1;
  const spots = [...all]
    .filter((element) => element !== from)
    .map((element) => {
      const { x, y } = place(element);
      return { element, along: (sideways ? x - here.x : y - here.y) * forwards, across: Math.abs(sideways ? y - here.y : x - here.x) };
    })
    // What stands beside something is not above or below it, and the other way round.
    .filter(({ along, across }) => (sideways ? across < here.reach : Math.abs(along) >= here.reach));
  if (!spots.length) return null;
  const ahead = spots.filter(({ along }) => along > 0);
  const row = Math.min(...(ahead.length ? ahead : spots).map(({ along }) => along));
  return spots.filter(({ along }) => along >= row && along < row + (sideways ? 1 : here.reach)).sort((a, b) => a.across - b.across)[0]!.element;
}
