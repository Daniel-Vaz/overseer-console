import type { Page } from '@playwright/test';
import { gzipSync, zipSync } from 'fflate';
import { buildMap } from '../maps';
import { buildSave } from '../saves';
import { expect, test } from './fixtures';
import {
  distance,
  fakeFallout2Folder,
  fakeFallout2ForEditor,
  fakeSaveDat,
  fingerprint,
  inProgress,
  ITEM_YELLOW,
  openConsole,
  pause,
  pickFolder,
  pixelsOf,
  plugPad,
  waitForPicture,
  type FakePad,
} from './helpers';

/**
 * A game controller, made up: what it does in the console, at the start gate
 * and in the menu over a game, on made-up game data. At the end the real
 * games are played with one and nothing else, where there are any
 * (FO1_DIR, FO2_DIR).
 */

const selected = (page: Page) => page.locator('.menu li.selected');
const hints = (page: Page) => page.locator('.hints');
const picked = (page: Page) => page.locator('.actions button.picked');
const loaded = (page: Page, timeout = 60_000) => expect(page.getByText('HOLODISK LOADED', { exact: true })).toBeVisible({ timeout });

/** At the gate: keeps the game from ever getting further than a slice of its start-up. On made-up data it would give up within moments. */
const holdEngine = (page: Page) =>
  page.evaluate(() => {
    const { overseerEngine } = window as unknown as { overseerEngine: { pause(): void; resume(): void } };
    overseerEngine.pause();
    overseerEngine.resume = () => undefined;
  });

test('the console is gone through with a controller', async ({ page }) => {
  const pad = await plugPad(page);
  await openConsole(page);
  await expect(selected(page)).toContainText('SIMULATION 01');
  await expect(hints(page)).toContainText('ENTER OPEN');

  // From its first button on, the line under the screen names the controller's.
  await pad.press('down');
  await expect(selected(page)).toContainText('SIMULATION 02');
  await expect(hints(page)).toHaveText(/↑↓ SELECT\s*A OPEN$/);

  // A opens what the cursor is on, B goes back.
  await pad.press('a');
  await expect(page.getByRole('heading', { name: 'SIMULATION 02: Fallout 2' })).toBeVisible();
  await pad.press('b');
  await expect(page.getByRole('heading', { name: 'Main directory' })).toBeVisible();

  // The left stick is a D-pad too, and goes on for as long as it is pushed: past the second line, and round again.
  await expect(selected(page)).toContainText('SIMULATION 01');
  await pad.stick('left', 0, 0.9);
  await expect(selected(page)).toContainText(/Van Buren|Mod library|Save archives|Terminal settings|Operations manual|Credits/);
  await pad.stick('left', 0, 0);

  // A mouse that moves, or a key, and the line speaks of keys again.
  await page.mouse.move(300, 300);
  await page.mouse.move(340, 320);
  await expect(hints(page)).toContainText('ENTER OPEN');
  await pad.press('up');
  await expect(hints(page)).toContainText('A OPEN');
  await page.keyboard.press('End');
  await expect(hints(page)).toContainText('ENTER OPEN');
});

test('a long screen scrolls with the right stick, and turns its pages with LB and RB', async ({ page }) => {
  const pad = await plugPad(page, { id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)' });
  await openConsole(page, 'manual/controls');
  await page.setViewportSize({ width: 1280, height: 560 });
  const top = () => page.locator('.body').evaluate((body) => Math.round(body.scrollTop));
  await expect(page.locator('.more')).toBeVisible();
  await pad.press('rb');
  await expect.poll(top).toBeGreaterThan(100);
  await expect(hints(page)).toHaveText(/L1\/R1 SCROLL\s*CIRCLE CONTENTS/);
  await pad.press('lb');
  await expect.poll(top).toBe(0);
  await pad.stick('right', 0, 1);
  await expect.poll(top).toBeGreaterThan(100);
  await pad.stick('right', 0, 0);
});

test('a screen with commands of its own has the first two on X and Y', async ({ page }) => {
  const pad = await plugPad(page);
  await openConsole(page, 'fo2');
  await pickFolder(page, await fakeFallout2ForEditor());
  await loaded(page);
  await page.goto('#/saves/fo2');
  const save = buildSave({ game: 'fo2', items: [], special: [6, 7, 5, 4, 8, 7, 5], maxHitPoints: 32, hitPoints: 25, base: { 32: 25, 33: 25 }, tagged: [0, 8, 14, -1], perks: {}, stats: [7, 3, 3500, 0, 0], traits: [-1, -1] });
  const files = { 'SAVEGAME/SLOT02/SAVE.DAT': save, 'SAVEGAME/SLOT02/ARTEMPLE.SAV': gzipSync(buildMap()) };
  await page.locator('input[accept*="zip"]').setInputFiles({ name: 'saves.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(files)) });
  await expect(page.getByText(/restored from the archive/)).toBeVisible();
  await page.goto('#/saves/fo2/modify/2');

  // RB: the next section. Then up and down for the line, left and right for what it says, X for the tag.
  const row = page.locator('.ledger li.selected');
  await expect(row).toContainText('Name');
  await pad.press('rb');
  await expect(row).toContainText('Strength');
  await pad.press('right');
  await expect(row.locator('.value')).toContainText('7');
  await pad.press('rb');
  await expect(row).toContainText('Small Guns');
  await expect(hints(page)).toContainText('X TAG');
  await expect(hints(page)).toContainText('Y RULES');
  await expect(row.locator('.sign')).toHaveText('*');
  await pad.press('x');
  await expect(row.locator('.sign')).toHaveText('');
  await pad.press('lb');
  await expect(row).toContainText('Strength');
});

test('MENU on the main directory continues the latest save, up to the gate and into it', async ({ page }) => {
  const pad = await plugPad(page);
  await openConsole(page, 'fo2');
  await pickFolder(page, await fakeFallout2Folder());
  await loaded(page);
  await page.goto('#/saves/fo2');
  const archive = zipSync({ 'SAVEGAME/SLOT07/SAVE.DAT': new Uint8Array(fakeSaveDat('Narg', 'newest')) });
  await page.locator('input[accept*="zip"]').setInputFiles({ name: 'saves.zip', mimeType: 'application/zip', buffer: Buffer.from(archive) });
  await expect(page.getByText('1 save restored from the archive.')).toBeVisible();
  await page.goto('#/');
  await expect(selected(page)).toContainText('Continue: Fallout 2');
  await pad.press('down');
  await expect(hints(page)).toContainText('MENU CONTINUE');
  await pause(page, 1500);
  await pad.press('menu');
  await page.waitForURL(/play\.html\?game=fo2&slot=7$/);
  await expect(page.getByText('CONTINUING FROM SAVE SLOT 07')).toBeVisible({ timeout: 60_000 });
  // The gate knows what the player came with.
  await expect(page.getByText('PRESS ANY BUTTON TO BEGIN')).toBeVisible();
  // B is the way back, to the game's deck as ESC is.
  await pad.press('b');
  await expect(page.getByRole('heading', { name: 'SIMULATION 02: Fallout 2' })).toBeVisible();
});

test("a game is started, paused and left with a controller; its buttons are explained once", async ({ page }) => {
  const pad = await plugPad(page);
  await openConsole(page, 'fo2');
  await pickFolder(page, await fakeFallout2Folder());
  await loaded(page);
  await pad.press('up');
  await pad.press('up');
  while (!(await selected(page).textContent())?.includes('Begin simulation')) await pad.press('up');
  await pause(page, 1500);
  await pad.press('a');
  await page.waitForURL(/play\.html/);
  await expect(page.getByText('PRESS ANY BUTTON TO BEGIN')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('#terminal-hints')).toHaveText(/ANY BUTTON BEGIN\s*B BACK TO CONSOLE\s*VIEW CONSOLE MENU IN GAME/);
  await holdEngine(page);

  // What each button does comes up by itself the first time.
  await pad.press('y');
  await expect(page.locator('#terminal-body .hot')).toHaveText('CONTROLLER');
  const help = page.locator('#terminal-body .controls-help');
  await expect(help).toContainText('Move the pointer');
  await expect(help).toContainText('VIEW + RB');
  await expect(help).toContainText('Hold it to light up what lies on the ground');
  await expect(picked(page)).toHaveText('[R] Got it');
  await pad.press('a');
  await expect(page.locator('#terminal')).toBeHidden();

  // VIEW: the menu, once it comes up again. The D-pad goes over its buttons, row by row.
  await pad.hold('view');
  await expect(page.locator('#terminal')).toBeHidden();
  await pad.letGo('view');
  await expect(page.getByText('Simulation suspended')).toBeVisible();
  await expect(page.locator('#terminal-hints')).toHaveText(/A CHOOSE\s*B RESUME/);
  await expect(picked(page)).toHaveText('[R] Resume');
  // The keys of a keyboard are not what this player wants to hear of.
  await expect(page.locator('#terminal-body')).not.toContainText('Quick save / quick load');
  await pad.press('down');
  await expect(picked(page)).toHaveText(/Picture/);
  await pad.press('right');
  await expect(picked(page)).toHaveText('[D] Report a problem');
  await pad.press('right');
  await expect(picked(page)).toHaveText('[C] Controller');
  await pad.press('a');
  await expect(page.locator('#terminal-body .hot')).toHaveText('CONTROLLER');
  await pad.press('b');
  await expect(page.locator('#terminal')).toBeHidden();

  // Out again. The question whether to leave starts on the answer that loses nothing.
  await pad.press('view');
  await expect(page.getByText('Simulation suspended')).toBeVisible();
  await pad.stick('left', 0.9, 0);
  await pad.stick('left', 0, 0);
  await pad.press('right');
  await expect(picked(page)).toHaveText('[X] Exit to console');
  await pad.press('a');
  await expect(page.getByText('End simulation?')).toBeVisible();
  await expect(picked(page)).toHaveText('[N] Stay');
  await expect(page.locator('#terminal-hints')).toHaveText(/A CHOOSE\s*B STAY/);
  await pad.press('left');
  await expect(picked(page)).toHaveText('[Y] Exit to console');
  await pad.press('a');
  await expect(page.getByRole('heading', { name: 'SIMULATION 02: Fallout 2' })).toBeVisible({ timeout: 30_000 });
});

test('a controller picked up half way: the menu turns to it, and the first press only shows where it is', async ({ page }) => {
  const pad = await plugPad(page);
  await openConsole(page, 'fo2');
  await pickFolder(page, await fakeFallout2Folder());
  await loaded(page);
  await pause(page, 1500);
  await page.keyboard.press('1');
  await expect(page.getByText('PRESS ANY KEY OR CLICK TO BEGIN')).toBeVisible({ timeout: 60_000 });
  await holdEngine(page);
  await page.keyboard.press('Enter');
  await page.keyboard.press('F9');
  await expect(page.getByText('Simulation suspended')).toBeVisible();
  await expect(page.locator('#terminal-body')).toContainText('Quick save / quick load');
  await expect(picked(page)).toHaveCount(0);

  await pad.press('a');
  await expect(page.getByText('Simulation suspended')).toBeVisible();
  await expect(picked(page)).toHaveText('[R] Resume');
  await expect(page.locator('#terminal-body')).not.toContainText('Quick save / quick load');

  // And back to the keys.
  await page.keyboard.press('Shift');
  await expect(picked(page)).toHaveCount(0);
  await expect(page.locator('#terminal-hints')).toContainText('R RESUME');
});

test('where a button does not let the page make a sound, the gate asks for a key first', async ({ page }) => {
  const pad = await plugPad(page, { counts: false });
  await openConsole(page, 'fo2');
  await pickFolder(page, await fakeFallout2Folder());
  await loaded(page);
  await page.goto('play.html?game=fo2');
  await expect(page.getByText(/TO BEGIN/)).toBeVisible({ timeout: 60_000 });
  await holdEngine(page);
  await pad.press('a');
  await expect(page.locator('#terminal-body .amber')).toContainText('This browser wants a key press or a click');
  await pad.press('a');
  await expect(page.locator('#terminal-body .amber')).toHaveCount(1);
  // SHIFT begins nothing by itself, and is a key press all the same.
  await page.keyboard.press('Shift');
  await expect(page.getByText(/TO BEGIN/)).toBeVisible();
  await pad.press('a');
  await expect(page.locator('#terminal-body .hot')).toHaveText('CONTROLLER');
});

test('a file picker the browser keeps shut for a controller is not left without a word', async ({ page }) => {
  const pad = await plugPad(page, { counts: false });
  await openConsole(page, 'fo2');
  await expect(selected(page)).toContainText('Load holodisk');
  await pad.press('up');
  await pad.press('down');
  await expect(selected(page)).toContainText('Load holodisk');
  await pad.press('a');
  await expect(page.locator('.foot .menu-note')).toContainText('This browser opens its file picker only for a key press or a click');
});

// ---------------------------------------------------------------------
// The real games, with a controller and nothing else
// ---------------------------------------------------------------------

type Point = [x: number, y: number];

/** What to aim for, as points of the 640x480 picture: New Game in the main menu, the first thing carried, Save Game in the options. */
const GAMES: { id: 'fo1' | 'fo2'; title: string; dir?: string; newGame: Point; carried: Point; saveGame: Point }[] = [
  { id: 'fo1', title: 'Fallout', dir: process.env.FO1_DIR, newGame: [443, 103], carried: [151, 54], saveGame: [317, 104] },
  { id: 'fo2', title: 'Fallout 2', dir: process.env.FO2_DIR, newGame: [47, 77], carried: [112, 57], saveGame: [317, 86] },
];
/** The ready-made character's Take. */
const TAKE: Point = [88, 330];

/** Brings the pointer to a point of the game's picture as a player does: watching it, and easing off on the way. */
async function aim(page: Page, pad: FakePad, [x, y]: Point): Promise<void> {
  for (let look = 0; look < 120; look++) {
    const [dx, dy] = await page.evaluate(
      ([x, y]) => {
        const { overseerEngine, pointerAt } = window as unknown as { overseerEngine: { screen: { width: number } }; pointerAt?: [number, number] };
        const box = document.getElementById('canvas')!.getBoundingClientRect();
        const scale = box.width / overseerEngine.screen.width;
        // It starts in the middle.
        const [atX, atY] = pointerAt ?? [box.width / 2, box.height / 2];
        return [x - atX / scale, y - atY / scale] as const;
      },
      [x, y] as const,
    );
    const far = Math.hypot(dx, dy);
    if (far < 2) {
      await pad.stick('left', 0, 0);
      return;
    }
    const push = far > 150 ? 1 : far > 40 ? 0.6 : 0.36;
    await pad.stick('left', (dx / far) * push, (dy / far) * push);
    // The last of the way in touches, not to sail past.
    if (far < 15) await pad.stick('left', 0, 0);
  }
  throw new Error(`the stick never brought the pointer to ${x}, ${y}`);
}

test.describe('the real games', () => {
  test.use({ onDisk: true });

  for (const game of GAMES) {
    test(`${game.title}: a game begun, played, saved and left with a controller alone`, async ({ page }) => {
      test.skip(!game.dir, `set ${game.id.toUpperCase()}_DIR to your ${game.title} folder to run this`);
      const faults: string[] = [];
      page.on('pageerror', (error) => faults.push(error.message));
      const pad = await plugPad(page);
      await page.addInitScript(() => {
        localStorage.setItem('overseer-console:pad-help', '1');
        window.addEventListener(
          'mousemove',
          (event) => {
            if (event.isTrusted) return;
            const box = document.getElementById('canvas')!.getBoundingClientRect();
            Object.assign(window, { pointerAt: [event.clientX - box.left, event.clientY - box.top] });
          },
          true,
        );
      });
      const shot = async (name: string) => {
        const path = test.info().outputPath(`${game.id}-${name}.png`);
        await page.screenshot({ path });
        await test.info().attach(`${game.title}: ${name}`, { path, contentType: 'image/png' });
      };
      const toast = page.locator('#toast');
      /** Presses a button that opens one of the game's screens, and B, which closes it again. */
      const opens = async (button: Parameters<FakePad['press']>[0], what: string) => {
        const before = await fingerprint(page);
        await pad.press(button);
        await pause(page, 1500);
        await shot(what);
        expect(distance(await fingerprint(page), before), what).toBeGreaterThan(2);
        await pad.press('b');
        await pause(page, 1200);
        expect(distance(await fingerprint(page), before), `${what}, closed`).toBeLessThan(1);
      };

      await openConsole(page, game.id, { skipIntro: true });
      await pickFolder(page, game.dir!);
      await loaded(page, 300_000);
      await pause(page, 1500);
      while (!(await selected(page).textContent())?.includes('Begin simulation')) await pad.press('up');
      await pad.press('a');
      await page.waitForURL(/play\.html/);
      await expect(page.getByText('PRESS ANY BUTTON TO BEGIN')).toBeVisible({ timeout: 60_000 });
      await pad.press('a');
      await expect(page.locator('#terminal')).toBeHidden();
      await waitForPicture(page, 4000);

      // The left stick aims, A clicks: a new game, with the first ready-made character. B skips the film.
      await aim(page, pad, game.newGame);
      await pad.press('a', 80);
      await pause(page, 3500);
      await aim(page, pad, TAKE);
      await shot('character-picker');
      await pad.press('a', 80);
      await pause(page, 4500);
      // Once more only if the film was not running yet: in the game B opens the options.
      await expect(async () => {
        await pad.press('b');
        await expect.poll(() => inProgress(page), { timeout: 12_000 }).toBe(true);
      }).toPass({ timeout: 90_000 });
      await pause(page, 6000);

      // Pushed on at the edge the stick scrolls the map. Let go there it stops, and the game answers to its keys again.
      const start = await fingerprint(page);
      await pad.stick('left', -1, 0);
      await pause(page, 2500);
      await pad.stick('left', 0, 0);
      await pause(page, 600);
      const scrolled = await fingerprint(page);
      expect(distance(scrolled, start)).toBeGreaterThan(4);
      await opens('y', 'inventory');
      await opens('up', 'skilldex');
      await opens('right', 'pip-boy');
      await opens('down', 'character');
      await opens('left', 'map');

      // In the inventory X switches to the hand that acts. Held on the first thing there, A opens the action menu, whose
      // next line, from ten pixels down, is Drop.
      await pad.press('y');
      await pause(page, 1200);
      await aim(page, pad, game.carried);
      await pad.press('x', 80);
      await pause(page, 500);
      await pad.hold('a');
      await pause(page, 1200);
      await aim(page, pad, [game.carried[0], game.carried[1] + 15]);
      await pause(page, 300);
      await shot('action-menu');
      await pad.letGo('a');
      await pause(page, 800);
      await pad.press('b');
      await pause(page, 1000);

      // The left stick pressed in: back to the character. LT: what lies on the ground, for as long as it is held.
      await pad.press('ls');
      await pause(page, 1200);
      const centred = await fingerprint(page);
      expect(distance(centred, scrolled)).toBeGreaterThan(4);
      const unlit = await pixelsOf(page, ITEM_YELLOW);
      await pad.hold('lt');
      await pause(page, 1200);
      await shot('lit');
      expect(await pixelsOf(page, ITEM_YELLOW)).toBeGreaterThan(unlit + 60);
      await pad.letGo('lt');
      await pause(page, 1200);
      expect(await pixelsOf(page, ITEM_YELLOW)).toBeLessThan(unlit + 30);

      // VIEW held is for the quick save and the quick load, and opens no menu then. The right stick looks around in between.
      await pad.hold('view');
      await pad.press('rb');
      await pad.letGo('view');
      await expect(toast).toHaveText('QUICK SAVED IN SLOT 07');
      await expect(page.locator('#terminal')).toBeHidden();
      await pad.stick('right', 1, 0);
      await pause(page, 1500);
      await pad.stick('right', 0, 0);
      await pause(page, 1200);
      expect(distance(await fingerprint(page), centred)).toBeGreaterThan(4);
      await pad.hold('view');
      await pad.press('lb');
      await pad.letGo('view');
      await expect(toast).toHaveText('QUICK LOADED FROM SLOT 07', { timeout: 30_000 });
      await pause(page, 2500);
      // Fallout 2 brings a save's view back a little off where it was.
      await pad.press('ls');
      await pause(page, 1200);
      expect(distance(await fingerprint(page), centred)).toBeLessThan(2);

      // A save with a description. The keyboard comes up by itself: the D-pad goes over it, A types, X takes back.
      await pad.press('b');
      await pause(page, 1200);
      await aim(page, pad, game.saveGame);
      await pad.press('a', 80);
      await pause(page, 1800);
      await pad.press('menu');
      const marked = page.locator('#keys button.picked');
      await expect(marked).toHaveText('G');
      await pad.press('a', 60);
      await pad.press('right');
      await expect(marked).toHaveText('H');
      await pad.press('a', 60);
      await pad.press('y', 60);
      await pad.press('up');
      await expect(marked).toHaveText('Y');
      await pad.press('lb');
      await pad.press('a', 60);
      await pause(page, 500);
      await shot('description');
      await pad.press('x', 60);
      await pad.press('a', 60);
      await pause(page, 500);
      await pad.press('menu');
      await expect(toast).toHaveText('SAVED TO BROWSER STORAGE', { timeout: 30_000 });
      await expect(page.locator('#keys')).toBeHidden();

      // RT starts a fight, and on the player's turn ends that turn.
      const yourTurn = () => page.evaluate(() => (window as unknown as { overseerEngine: { playerTurn(): boolean } }).overseerEngine.playerTurn());
      await pause(page, 1500);
      expect(await yourTurn()).toBe(false);
      await pad.press('rt', 60);
      await expect.poll(yourTurn, { timeout: 30_000 }).toBe(true);
      await pause(page, 1000);
      await pad.press('rt', 60);
      await expect.poll(yourTurn, { timeout: 15_000 }).toBe(false);

      // VIEW alone: the menu, and out through it. The console shows the save as it was named.
      await pad.press('view');
      await expect(page.getByText('Simulation suspended')).toBeVisible();
      await shot('menu');
      for (let press = 1; press <= 30 && !(await picked(page).textContent())?.includes('Exit to console'); press++) await pad.press(press % 6 ? 'right' : 'down');
      await pad.press('a');
      await expect(picked(page)).toHaveText('[N] Stay');
      await pad.press('left');
      await pad.press('a');
      await expect(page.getByRole('heading', { name: new RegExp(`${game.title}$`) })).toBeVisible({ timeout: 30_000 });
      await page.goto(`#/saves/${game.id}`);
      await expect(page.locator('.menu li').filter({ hasText: 'gh y' })).toBeVisible();

      expect(faults).toEqual([]);
      await expect(page.getByText('System fault')).toHaveCount(0);
    });
  }
});
