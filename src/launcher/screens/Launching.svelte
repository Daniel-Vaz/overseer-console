<script lang="ts">
  // A game about to start, while the console looks whether the cloud holds a later save of it; and that save, once it is in.
  import { onMount } from 'svelte';
  import { whereabouts } from '../../lib/gamefacts';
  import { gameDef } from '../../lib/games';
  import Glyph from '../components/Glyph.svelte';
  import Menu from '../components/Menu.svelte';
  import { ago } from '../format';
  import { sfx } from '../sfx';
  import type { PendingLaunch } from '../state.svelte';
  import { consoleState as sys } from '../state.svelte';
  import type { MenuItem } from '../types';

  let { launch }: { launch: PendingLaunch } = $props();

  const slotName = (slot: number) => `SLOT ${String(slot).padStart(2, '0')}`;
  const def = $derived(gameDef(launch.game));
  const { newer } = $derived(launch);
  /** The slot that was asked for holds what it held: it can still be played. */
  const asAsked = $derived(newer !== undefined && launch.slot !== undefined && newer.slot !== launch.slot);

  onMount(() => {
    sys.hints = [
      ['↑↓', 'SELECT'],
      ['ENTER', 'OPEN'],
      ['ESC', 'STAY HERE'],
    ];
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && event.key !== 'Backspace') return;
      event.preventDefault();
      event.stopPropagation();
      sfx.back();
      launch.decide(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const items = $derived<MenuItem[]>([
    newer
      ? {
          key: 'c',
          label: `Continue from ${slotName(newer.slot)}`,
          state: ago(newer.savedAt),
          icon: 'resume',
          note: `"${newer.description || 'no description'}", ${newer.character}${newer.level ? ` (level ${newer.level})` : ''}, ${whereabouts(sys.places[launch.game], newer)}, ${newer.gameDate}.`,
          action: () => launch.decide({ slot: newer.slot }),
        }
      : {
          key: 'g',
          label: 'Start without waiting',
          icon: 'play',
          note: `Starts ${def.title} with the saves that are here now. Whatever ${sys.cloud.name} holds comes the next time.`,
          action: () => launch.decide({ slot: launch.slot }),
        },
    ...(asAsked
      ? [
          {
            key: 'p',
            label: `Play ${slotName(launch.slot!)} all the same`,
            icon: 'save',
            note: 'The save you chose, which is an older one.',
            action: () => launch.decide({ slot: launch.slot }),
          } satisfies MenuItem,
        ]
      : []),
    { key: '0', label: 'Stay here', icon: 'back', action: () => launch.decide(null) },
  ]);
</script>

<h1>{def.title}</h1>
<div class="signed gap" role="status">
  <Glyph name={newer ? 'import-save' : 'uplink'} />
  <div>
    {#if newer}
      <p class="hot">A LATER SAVE HAS COME FROM YOUR {sys.cloud.name.toUpperCase()}.</p>
      <p>
        {slotName(newer.slot)} "{newer.description || 'no description'}": {newer.character}{newer.level ? `, level ${newer.level}` : ''},
        {whereabouts(sys.places[launch.game], newer)}, {newer.gameDate}. It was saved on another device.
      </p>
    {:else}
      <p class="hot">LOOKING FOR LATER SAVES IN YOUR {sys.cloud.name.toUpperCase()}<span class="cursor"></span></p>
      <p class="dim">{sys.sync.busy ?? 'DONE'}</p>
    {/if}
  </div>
</div>
<Menu {items} label="Before the game starts" />
