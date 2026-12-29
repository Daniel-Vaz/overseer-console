<script lang="ts">
  import { onMount, tick as settled } from 'svelte';
  import { gameDef, isBaseGame, isGameId, isModId, type GameId } from '../lib/games';
  import { isKnownMod } from '../lib/mods/catalog';
  import { padName } from '../lib/pad';
  import { sourcesFromDrop } from '../lib/storage/importer';
  import Glyph from './components/Glyph.svelte';
  import Pest from './components/Pest.svelte';
  import Vault from './components/Vault.svelte';
  import { isTyping } from './keys';
  import { screenOf } from './mods';
  import { consolePad, padHints } from './pad';
  import Boot from './screens/Boot.svelte';
  import Addon from './screens/Addon.svelte';
  import Cloud from './screens/Cloud.svelte';
  import Credits from './screens/Credits.svelte';
  import Report from './screens/Report.svelte';
  import Game from './screens/Game.svelte';
  import Launching from './screens/Launching.svelte';
  import Main from './screens/Main.svelte';
  import Manual from './screens/Manual.svelte';
  import Mod from './screens/Mod.svelte';
  import ModInstall from './screens/ModInstall.svelte';
  import Modify from './screens/Modify.svelte';
  import Mods from './screens/Mods.svelte';
  import Picture from './screens/Picture.svelte';
  import Saves from './screens/Saves.svelte';
  import Settings from './screens/Settings.svelte';
  import VanBuren from './screens/VanBuren.svelte';
  import { sfx } from './sfx';
  import { consoleState as sys } from './state.svelte';
  import { syncState } from './sync';
  import type { Hint } from './types';
  import { REMARKS } from './vault/remarks';

  const BOOTED_KEY = 'overseer-console:booted';

  function readRoute(): string[] {
    return location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  }

  let route = $state(readRoute());
  // The power-on sequence plays once per browser session.
  let booted = $state(sessionStorage.getItem(BOOTED_KEY) === '1');
  let dragging = $state(0);
  let clock = $state('');
  let body: HTMLElement | undefined = $state();
  let housing: HTMLElement | undefined = $state();
  /** There is more of the screen below what shows. */
  let more = $state(false);

  /** How the saves stand with the cloud, where they are kept in sync: the LINK lamp. */
  const sync = $derived(syncState());

  const section = $derived(route[0] ?? '');
  const game = $derived<GameId | null>(isGameId(route[0]) ? route[0] : isGameId(route[1]) ? route[1] : null);
  /** The game whose deck is on the screen. */
  const deck = $derived(isBaseGame(section) ? section : null);
  /** The mod whose own page is on the screen. */
  const modPage = $derived(section === 'mods' && isModId(route[1]) ? route[1] : null);
  /** The add-on whose own page is on the screen. */
  const addonPage = $derived(section === 'mods' && route[1] === 'addons' && route[2] ? route[2] : null);
  /** What the Mod library shows, when it is on the screen. */
  const library = $derived(route[1] === 'load' ? 'load' : route[1] === 'known' ? 'known' : route[1] === 'addons' ? 'addons' : 'library');

  /** The main directory is on the screen. */
  const atMain = $derived(booted && !sys.launch && section === '');
  /** The line under the screen: the screen's keys, or a controller's buttons for them while that is what the player uses. */
  const hints = $derived<Hint[]>(
    !sys.pad ? sys.hints : [...padHints(sys.hints, sys.pad), ...(atMain && sys.continueFrom() ? [[padName('menu', sys.pad), 'CONTINUE'] satisfies Hint] : [])],
  );

  $effect(() => {
    // A mod's page was its deck's while Fallout Et Tu had a deck of its own.
    if (isModId(section)) {
      history.replaceState(null, '', `#/mods/${section}`);
      route = readRoute();
    }
    // The Dropbox link was a screen of its own before there was a choice of clouds.
    if (section === 'settings' && route[1] === 'dropbox') {
      history.replaceState(null, '', '#/settings/cloud/dropbox');
      route = readRoute();
    }
  });

  /** Under Cloud link: the cloud a screen is about, or Put in your cloud. */
  const cloudTitle = $derived(
    route[2] === 'put'
      ? 'CLOUD LINK // PUT'
      : route[2] === 'dropbox'
        ? 'CLOUD LINK // DROPBOX'
        : route[2] === 'drive'
          ? 'CLOUD LINK // GOOGLE DRIVE'
          : sys.cloud.linked
            ? `CLOUD LINK // ${sys.cloud.name.toUpperCase()}`
            : 'CLOUD LINK',
  );

  const title = $derived(
    !booted
      ? 'POWER-ON SELF TEST'
      : sys.launch
        ? 'STAND BY'
        : section === ''
          ? 'MAIN DIRECTORY'
          : section === 'saves'
            ? route[2] === 'modify'
              ? 'SAVE ARCHIVES // MODIFY'
              : 'SAVE ARCHIVES'
            : section === 'settings'
              ? route[1] === 'cloud'
                ? cloudTitle
                : route[1] === 'picture'
                  ? 'PICTURE'
                  : 'TERMINAL SETTINGS'
              : section === 'manual'
                ? 'OPERATIONS MANUAL'
                : section === 'credits'
                  ? 'CREDITS AND LEGAL'
                  : section === 'report'
                    ? 'PROBLEM REPORT'
                    : section === 'mods'
                      ? modPage
                        ? `MOD LIBRARY // ${gameDef(modPage).short}`
                        : addonPage
                          ? `MOD LIBRARY // ${(sys.addons.find((addon) => addon.id === addonPage)?.title ?? 'ADD-ON').toUpperCase()}`
                          : library === 'addons'
                            ? 'MOD LIBRARY // ADD-ON'
                            : library === 'load'
                              ? 'MOD LIBRARY // LOAD'
                              : library === 'known'
                                ? 'MOD LIBRARY // KNOWN MODS'
                                : route[1] === 'install'
                                  ? 'MOD LIBRARY // INSTALL'
                                  : 'MOD LIBRARY'
                      : deck
                        ? `HOLODISK DECK ${gameDef(deck).deck}`
                        : section === 'vanburen'
                          ? 'PROTOTYPE // VAN BUREN'
                          : 'UNKNOWN',
  );

  /** Goes to a screen. `replace`: in place of this one in the browser's history, for a screen that has become another. */
  function go(path: string, replace = false): void {
    const hash = path ? `#/${path}` : '#/';
    if (replace) history.replaceState(null, '', hash);
    else location.hash = hash;
    // The hashchange event arrives a moment later. Switch screens now, so a
    // key typed right after this one already belongs to the new screen.
    route = readRoute();
    body?.scrollTo(0, 0);
  }

  function back(): void {
    if (!route.length) return;
    sfx.back();
    go(route.slice(0, -1).join('/'));
  }

  function finishBoot(): void {
    booted = true;
    sessionStorage.setItem(BOOTED_KEY, '1');
  }

  function tick(): void {
    clock = new Date().toLocaleTimeString([], { hour12: false });
  }

  /** Finds out whether the screen runs on below what shows of it. */
  function gauge(): void {
    more = !!body && body.scrollHeight - body.scrollTop - body.clientHeight > 6;
  }

  onMount(() => {
    void sys.refresh().then(() => sys.syncSaves());
    tick();
    const timer = setInterval(tick, 1000);
    const onHash = () => {
      route = readRoute();
      // A new screen starts at its top.
      body?.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    // Coming back from a game: saves and timestamps may have changed.
    const onShow = (event: PageTransitionEvent) => {
      const read = sys.refresh();
      if (event.persisted) void read.then(() => sys.syncSaves());
    };
    window.addEventListener('pageshow', onShow);
    // A copy that is running ends with the page. The browser asks before it lets that happen.
    const onLeave = (event: BeforeUnloadEvent) => {
      if (sys.working) event.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);

    consolePad({
      main: () => atMain,
      hints: () => sys.hints,
      scroll: (pixels) => body?.scrollBy({ top: pixels }),
      used: (maker) => (sys.pad = maker),
      strange: () => sys.notify("This browser does not know that controller's layout. One for Xbox, PlayStation or Switch works."),
    });
    // To most browsers a controller's button is no reason to open a file picker, and they say nothing of it.
    const onPicker = (event: Event) => {
      const picker = event.target instanceof HTMLInputElement && event.target.type === 'file';
      if (picker && sys.pad && navigator.userActivation?.isActive === false) sys.notify('This browser opens its file picker only for a key press or a click, not for a controller.');
    };
    window.addEventListener('click', onPicker, true);

    // What is on the screen changes, and so does the room it has.
    let pending = 0;
    const regauge = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(gauge);
    };
    const watcher = new MutationObserver(regauge);
    const sizes = new ResizeObserver(regauge);
    if (body) {
      watcher.observe(body, { childList: true, subtree: true, characterData: true });
      sizes.observe(body);
    }
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(pending);
      watcher.disconnect();
      sizes.disconnect();
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('pageshow', onShow);
      window.removeEventListener('beforeunload', onLeave);
      window.removeEventListener('click', onPicker, true);
    };
  });

  function onKeydown(event: KeyboardEvent): void {
    if (!booted || event.defaultPrevented || isTyping(event)) return;
    if (event.key === 'Escape' || event.key === 'Backspace') {
      if (route.length) {
        event.preventDefault();
        back();
      }
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      body?.scrollBy({ top: (event.key === 'PageDown' ? 0.8 : -0.8) * body.clientHeight });
      event.preventDefault();
    }
  }

  // Dropping a game folder anywhere on the console imports it.
  function hasFiles(event: DragEvent): boolean {
    return !!event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files');
  }

  function onDragEnter(event: DragEvent): void {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragging++;
  }

  function onDragLeave(event: DragEvent): void {
    if (!hasFiles(event)) return;
    dragging = Math.max(0, dragging - 1);
  }

  function onDragOver(event: DragEvent): void {
    if (hasFiles(event)) event.preventDefault();
  }

  async function onDrop(event: DragEvent): Promise<void> {
    if (!hasFiles(event) || !event.dataTransfer) return;
    event.preventDefault();
    dragging = 0;
    if (!booted) finishBoot();
    // Put in your cloud takes what is dropped on it to the cloud, not into storage.
    const target = sys.dropTarget;
    if (target ? target.blocked() : sys.busy || !sys.supported) {
      sfx.deny();
      return;
    }
    const sources = await sourcesFromDrop(event.dataTransfer);
    if (target) {
      target.take(sources);
      return;
    }
    // On the Mod library a mod, on a mod's page new files for it; on a deck its game.
    const preferred = section === 'mods' ? (modPage ?? 'mod') : (game ?? undefined);
    const imported = await sys.importFrom(sources, preferred);
    // An add-on, which "Load a mod" was handed, is shown on its own page.
    if (sys.job.game === 'addon') {
      go(sys.job.addon ? `mods/addons/${sys.job.addon}` : 'mods/addons');
      return;
    }
    // Show the result on the screen of the game or mod that was found.
    const found = imported ?? (sys.job.game && sys.job.game !== 'mod' && isGameId(sys.job.game) ? sys.job.game : null);
    go(found ? screenOf(found) : preferred && !isBaseGame(preferred) ? (modPage ? `mods/${modPage}` : 'mods/load') : (deck ?? 'fo2'));
  }

  function toggle(key: 'crt' | 'sound'): void {
    sys.update({ [key]: !sys.settings[key] });
    sfx.switch();
  }

  // The tube warms up when the console is switched on; it can be made to do so again. Off and on
  // again never fixed a water chip, but it is always worth a try, and the vault is on the same circuit.
  let warming = $state(true);
  async function cyclePower(): Promise<void> {
    sfx.switch();
    sys.remark(REMARKS.power);
    window.dispatchEvent(new CustomEvent('overseer:vault', { detail: 'dip' }));
    // The tube has to have been cold for a moment before it can warm up afresh.
    warming = false;
    await settled();
    requestAnimationFrame(() => (warming = true));
  }
</script>

<svelte:window
  onkeydown={onKeydown}
  ondragenter={onDragEnter}
  ondragleave={onDragLeave}
  ondragover={onDragOver}
  ondrop={onDrop}
/>

<div class="room">
  {#if sys.settings.vault}
    <Vault {housing} sealed={sys.storage ? sys.storage.persisted : null} />
  {/if}
  <div class="housing" class:warm-up={warming} class:crt-on={sys.settings.crt} class:crt-off={!sys.settings.crt} bind:this={housing}>
    <span class="stamp" aria-hidden="true">OVERSEER'S OFFICE &#9670; AUTHORIZED PERSONNEL ONLY</span>
    <div class="tube-well">
      <div class="tube">
        <div class="refresh"></div>
        <div class="screen">
          <header class="bar">
            <span>OVERSEER CONSOLE // {title}</span>
            <span>{clock}</span>
          </header>

          <main class="body" bind:this={body} tabindex="-1" onscroll={gauge}>
            {#if !booted}
              <Boot ondone={finishBoot} />
            {:else if sys.launch}
              <Launching launch={sys.launch} />
            {:else if section === ''}
              <Main {go} />
            {:else if section === 'saves' && game && route[2] === 'modify' && Number(route[3]) > 0}
              {#key `${game}/${route[3]}`}
                <Modify {go} {game} slot={Number(route[3])} />
              {/key}
            {:else if section === 'saves'}
              <Saves {go} {game} slot={Number(route[2]) || undefined} />
            {:else if section === 'settings' && route[1] === 'cloud'}
              <Cloud {go} sub={route[2]} />
            {:else if section === 'settings' && route[1] === 'picture'}
              <Picture {go} />
            {:else if section === 'settings'}
              <Settings {go} />
            {:else if section === 'manual'}
              {#key route[1]}
                <Manual {go} chapter={route[1]} />
              {/key}
            {:else if section === 'credits'}
              <Credits {go} />
            {:else if section === 'report'}
              <Report {go} />
            {:else if modPage}
              {#key modPage}
                <Mod {go} game={modPage} />
              {/key}
            {:else if addonPage}
              {#key addonPage}
                <Addon {go} id={addonPage} />
              {/key}
            {:else if section === 'mods' && route[1] === 'install'}
              {#key route.join('/')}
                <ModInstall {go} mod={isKnownMod(route[2]) ? route[2] : undefined} />
              {/key}
            {:else if section === 'mods'}
              {#key route.join('/')}
                <Mods {go} view={library} known={library === 'known' && isKnownMod(route[2]) ? route[2] : undefined} />
              {/key}
            {:else if deck}
              {#key deck}
                <Game {go} game={deck} />
              {/key}
            {:else if section === 'vanburen'}
              <VanBuren {go} />
            {:else}
              <h1>Unknown directory</h1>
              <p class="gap"><a href="#/">Return to the main directory</a></p>
            {/if}
          </main>

          <footer class="foot">
            <!-- A screen longer than the tube says so, the way a pager does. -->
            {#if more}
              <span class="more" aria-hidden="true">-- MORE --</span>
            {/if}
            <!-- What the entry under the cursor does. Under the screen, so that it shows wherever the screen has been scrolled to. -->
            {#if sys.notice}
              <p class="menu-note amber" role="status">{sys.notice}</p>
            {:else if sys.noted}
              <p class="menu-note" aria-live="polite">{sys.note}</p>
            {/if}
            <div class="hints">
              {#each hints as [key, label] (key)}
                <span><b>{key}</b> {label}</span>
              {/each}
            </div>
          </footer>
        </div>

        {#if dragging > 0}
          <div class="dropzone">
            <Glyph name="folder" />
            <span>{sys.dropTarget ? sys.dropTarget.label : 'Release to load holodisk'}</span>
          </div>
        {/if}

        {#if sys.settings.vault}
          <Pest />
        {/if}
      </div>
    </div>

    <div class="controls">
      {#key sys.plate}
        <span class="nameplate" class:speaking={sys.plate !== ''}>{sys.plate || 'OVERSEER CONSOLE'}</span>
      {/key}
      <button class="lamp on" type="button" title="Power" onclick={cyclePower}>PWR<span class="sr-only"> off and on again</span></button>
      <span class="lamp amber optional" class:on={sys.working} class:busy={sys.working} title="Disk activity">DISK</span>
      {#if sync}
        <span class="lamp optional" class:green={!sync.tone} class:amber={sync.tone} class:on={sync.word !== '...'} class:busy={sys.sync.busy} title={`Saves in the cloud: ${sync.word.toLowerCase()}`}>LINK</span>
      {/if}
      <span class="hazard"></span>
      <button class="switch" type="button" aria-pressed={sys.settings.crt} onclick={() => toggle('crt')}>
        CRT<span class="sr-only"> effects</span>
      </button>
      <button class="switch" type="button" aria-pressed={sys.settings.sound} onclick={() => toggle('sound')}>
        SND<span class="sr-only"> effects</span>
      </button>
    </div>
  </div>
</div>
