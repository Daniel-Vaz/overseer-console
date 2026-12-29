# Features

Everything the console does, in one place. For the short tour see the [README](../README.md); the console's
own **Operations manual** (entry 6 of the main directory) explains each of these from inside it.

- [The games](#the-games)
- [Van Buren](#van-buren)
- [Mods](#mods)
- [Playing](#playing)
- [Touch screens](#touch-screens)
- [Controllers](#controllers)
- [Saves](#saves)
- [Save archives](#save-archives)
- [Save editor](#save-editor)
- [The vault](#the-vault)
- [Problem reports](#problem-reports)
- [Privacy](#privacy)

## The games

- **Your own copy of the games.** No game data is hosted or distributed here. You need to own them
  ([GOG](https://www.gog.com/game/fallout), [Steam](https://store.steampowered.com/app/38400), Epic).
- **Fallout and Fallout 2**, played by the open source Community Edition engines, compiled to WebAssembly.
- **Copies in other languages.** A French or Russian copy is played in its language, and the console names perks,
  items and places the way that copy does. The save editor takes names in its letters.
- **Games from a folder, a zip, or your cloud.** Pick the folder a store installed the game to, or drop it on the
  console. A game folder can also be loaded as one zip of it, which is how a whole game, music included, gets onto
  a device that cannot pick folders; or from your own Dropbox or Google Drive (see [Dropbox link](dropbox.md) and
  [Google Drive link](google-drive.md)), where the console puts it for you from another device.

## Van Buren

- **The tech demo of the Fallout 3 Black Isle never finished** (2003), as Simulation 03, on
  [Open Van Buren](https://github.com/sulkytroll/open-vanburen), compiled to WebAssembly and drawn with WebGL 2.
- **Fetched from the Internet Archive with one key**, and unpacked in the browser: 242 MB downloaded, 560 MB kept.
  Or loaded from your own copy of `F3_Demo.rar`, or the folder it was unpacked to.
- **Kept apart from the games**: no deck, saves, mods or add-ons, a page of its own, and `F9` / `F11` around it.
  See [Van Buren](van-buren.md).

## Mods

<p align="center"><img src="images/mods.webp" width="800" alt="The Mod library: Fallout Et Tu, the Restoration Project and Fallout: Sonora, each for deck B"></p>

- **A Mod library.** Mods are played on the game they were made for, with saves of their own; the game stays as it
  was sold, one key away on its deck. See [Mods](mods.md).
- **Bring your own.** Hand the console a mod as it is downloaded (a zip or its folder) or a game folder it was
  installed in. It keeps only what differs from your game in the deck, and does what a mod's installer would do.
- **Add-ons.** Small mods with no game of their own (FO2tweaks, Party Orders, a talking head, music) loaded once and
  laid over a game or any of its mods, several at a time, switched on and off on its page: their archives join its
  load order, their loose data and music go where the engine reads them over its own. See [Add-ons](mods.md#add-ons).
- **Install a known mod.** Each of the nine at the version the console's tests play, from its makers' own link: a zip
  downloaded by your Dropbox into its Mods folder, or by your browser and checked when you hand it over; a 7z or an
  installer step by step, then its folder. A mod loaded at an older version is offered the newer one.
- **Nine it knows by name.** Fallout Et Tu (put together from your Fallout and played on your Fallout 2, no
  extraction tool), the Restoration Project, the Megamod, Sonora, Nevada, Olympus 2207, Resurrection and Fallout
  Yesterday for Fallout 2, Fallout Fixt for Fallout: where to get each, what to hand over, and how well it plays on the
  engine.
- **sfall's made-up traits and perks.** The Fallout 2 engine plays a mod's own traits and perks: on the character
  screen, offered in the perk box, and kept in saved games. Fallout Yesterday's hundred and more are made that way.
- **sfall's hook scripts and virtual files.** Fallout 2's engine runs a mod's `hs_*.int` hook scripts and lets its
  scripts make and change files the game then reads, kept in saved games where a script asks. It plays MP3 music
  and sounds too, as Fallout Yesterday has some.
- **More of sfall for scripts.** sfall's drugs file (new drugs' addictions, effect limits and withdrawal times),
  where the player may rest, text and overlays drawn on the game's windows, and its OnExplosion hook.
- **Companions in combat, as sfall has them.** With sfall's CombatControl on (Fallout Et Tu and Fallout Yesterday
  ship it so), a party member's action menu tells it whom to attack; with control switched on in its settings, the
  player plays party members on their turns.
- **sfall's Hero Appearance.** The look picked for your character, its race and style, in the Restoration Project
  and Fallout Yesterday: on the character screen as it is made, and in the game.
- **What mods reach for in the original program.** Fallout 2's engine answers for what mods are known to read, write
  and call in the original program's memory: Fallout Yesterday's traits, poison and stealing, Resurrection's skill
  points, Et Tu's Pip-Boy rest and Nevada's inventory filter. A mod's scripts are told they run on the sfall it came
  with.
- **sfall settings for Fallout.** Fallout's engine follows what a mod's `ddraw.ini` sets of sfall: Fallout Fixt's
  fixes, its faster game, the middle mouse button, and Shift or HILITE lighting up what lies on the ground.
- **A mod in its deck.** Put a mod in its game's deck and the deck plays it; switch back with one key.
- **Components.** The parts a mod's load order switches on, as its installer would offer them, switched on and off
  any time.
- **Settings.** The `.ini` files of a mod or add-on as switches and values (FO2tweaks' components, Inventory Filter's
  options), with what the file says of each; the engine is handed the files with your changes made in them.
- **Check.** Whether a Fallout 2 mod or add-on will work on the engine, as far as its scripts tell: said when an
  add-on is loaded, and in full on its page.

## Playing

<table>
  <tr>
    <td width="33%"><img src="images/picture-classic.webp" alt="Fallout 2 at its original 640 x 480, scaled up"></td>
    <td width="33%"><img src="images/picture-wide.webp" alt="Fallout 2 widened to the shape of the window"></td>
    <td width="33%"><img src="images/picture-high.webp" alt="Fallout 2 at high resolution"></td>
  </tr>
  <tr>
    <td align="center"><sub>Classic 4:3</sub></td>
    <td align="center"><sub>Wide</sub></td>
    <td align="center"><sub>High resolution</sub></td>
  </tr>
</table>

- **Continue.** One key takes you from the console straight into your latest save.
- **A picture for each game.** The original 640 x 480, widened to the shape of the window, or high resolution:
  chosen game by game and mod by mod. The two originals start at the picture they were drawn for, a mod at the one
  its makers meant: Fallout Et Tu at the high resolution it was laid out for. While a game runs, its menu (F9)
  changes it, or fits it to a window that changed shape: the game is autosaved and carries on from there in the
  new picture a few seconds later.
- **Fast forward.** F8 runs a game several times as fast, for the long walk across a map and the turns of a
  dozen rats, and back again.
- **The games with what their engines add, or without.** One setting has Shift light up what lies on the ground in
  Fallout, Fallout 2 and their mods, and gives Fallout 2 and its mods a wider inventory, companions' own inventories,
  doors that open as you walk into them and more; switched off, the games play as the originals did.
- **A console menu over the game.** F9 freezes the game and its clock and opens the console's own menu:
  resume, fullscreen, back to the console, and the keys. Switching to another tab freezes it too.
- **Fullscreen.** F11, or from the F9 menu.

| Key | In the game |
| --- | --- |
| F4 / F5 | The game's own save and load screens |
| F6 / F7 | Quick save into slot 07, quick load from it |
| F8 | Fast forward, on and off |
| F9 | The console menu |
| F11 | Fullscreen |
| Shift F8 / F9 / F11 | The game's own key, for an add-on that takes one (Inventory Filter switches on F11) |

<p align="center"><img src="images/suspended.webp" width="800" alt="The console menu over a paused game of Fallout 2, with the keys listed"></p>

## Touch screens

<p align="center"><img src="images/touch.webp" width="800" alt="Fallout 2 on a phone held sideways, with the touch buttons on both sides"></p>

Tap, drag, press-and-hold and two-finger gestures stand in for the mouse, with on-screen mouse buttons,
one-tap shortcuts for the inventory, map, character screen, Pip-Boy, skilldex, the weapon's attack mode, the
end of a turn, quick save and quick load, ESC and ENTER, a switch that keeps what lies on the ground highlighted,
and a keyboard that appears when a game asks for text. While a game asks how many items to move, ATTACK reads ALL:
ALL, then ENTER, moves a whole stack. Up to four buttons of the player's own, for each game, press the keys they
choose in the console menu: switching hands, resting, a skill, or any key of the keyboard. Inventories, containers
and traders' goods scroll under a swiping finger, as a phone's lists do.

## Controllers

An Xbox, PlayStation or Switch controller works the console and plays Fallout, Fallout 2 and their mods. Press a
button of it, and the line under each screen names that controller's buttons. In the console the D-pad or the left
stick selects, A opens, B goes back, and MENU on the main directory continues the latest save.

| Button | In the game |
| --- | --- |
| Left stick | Move the pointer |
| Right stick | Scroll the map, or a list |
| A | Click. Hold for the action menu or a drag |
| X | Switch the cursor between walking and using |
| B / MENU | ESC / ENTER |
| Y | Inventory |
| D-pad | Up skilldex, right Pip-Boy, down character, left map |
| RT | Start a fight. In a fight, end your turn |
| LT | Hold it to light up what lies on the ground |
| LB / RB | Use the other hand / next attack mode of the weapon in hand |
| VIEW + RB / VIEW + LB | Quick save into slot 07, quick load from it |
| Stick clicks | Left: centre on you. Right: fast forward |
| VIEW | The console menu |

When a game asks for text a keyboard comes up, and the D-pad and A type on it. Firefox and Safari want one key press or
click before a page may make a sound, and the start of a game asks for it; they open their file pickers for a mouse or a
key only. The Van Buren demo has no controller support.

## Saves

- **Saves as in the originals.** Saved games work as they always did, and can be exported to and imported
  from zip files.
- **A thousand save slots.** Both games' save screens have a hundred pages of ten slots, turned with the arrow keys
  left and right (ten pages with Shift) or BACK and MORE under the list. Fallout's own had just the one page.
- **Autosave.** On arriving on another map, and every ten minutes of play (or five, fifteen, thirty; or on new maps
  alone, or never), a game is saved by itself, in turn in slots 8, 9 and 10, at the first moment out of a fight or a
  conversation. Slots 1 to 6 and every slot from 11 on are the player's own, and so is any save made by hand in 8 to
  10.
- **Quick save in slot 7.** F6 saves into slot 7 at once and F7 loads it, without asking for a slot: on a touch
  screen they are two buttons beside the picture.
- **A history for every slot.** Saving over a slot keeps what was in it: every slot has earlier versions to
  roll back to. An erased save is kept for a week, and can be put back.
- **Saves that know their add-ons.** Each save notes the add-ons that were on when it was made. Played with one of
  them off, the console says so first and offers to switch it back on; loaded from the game's own menu, it says so
  and offers to start again from it with them on.
- **Saves looked over before they are restored.** A zip's saves are checked first: one the game could not load (no
  readable SAVE.DAT, the other game's, a map file missing) is turned away, and what could keep the rest from playing as
  made is said before they are put in place (another game or mod, a map this one does not have, add-ons that are off).
- **A reminder to back up.** Each game's deck and archive say when its saves last left the browser, to a zip file or
  to your cloud, and say it in amber while that has never happened.
- **A cloud link, if you want one.** Carry saves between devices, and games and mods to any of them, through your own
  Dropbox (2 GB free) or Google Drive (up to 15 GB free), one at a time. See [Dropbox link](dropbox.md) and
  [Google Drive link](google-drive.md).
- **Saves in sync, if you want that too.** With a cloud linked, one switch has each save sent there as the game makes
  it, and what your other devices saved fetched as the console opens and before a game starts. A slot saved on two
  devices is left alone until you have chosen between them, side by side. See
  [Saves in sync](cloud-storage.md#saves-in-sync).

## Save archives

<p align="center"><img src="images/archives.webp" width="800" alt="A save in the archives with its screenshot and character sheet"></p>

They show each save's screenshot and character sheet, read from the save file itself, and name the place it
was made in as the game does, from the game's own data.

## Save editor

<p align="center"><img src="images/editor-special.webp" width="800" alt="The S.P.E.C.I.A.L. page of the save editor"></p>

Change a saved character: name, level, S.P.E.C.I.A.L., skills and tags, traits, perks, hit points and what they
carry; karma, reputations, town standing, addictions and kills; the companions' hit points and packs; and what the
Pip-Boy keeps: the date, quests, holodisks, the places on the world map, Vault 13's water and the car's fuel, or
any of the game's global variables by name.

The game's own pictures (from your copy) are drawn in phosphor and its own rules applied (what a perk adds, what
a level brings, what curing an addiction takes back), freely or by the rules of its character screen. Quick
actions max a character out. Every change is listed and can be undone; the save it replaces is kept as an
earlier version.

<table>
  <tr>
    <td width="50%"><img src="images/editor-pipboy.webp" alt="The Pip-Boy page: date and quests"></td>
    <td width="50%"><img src="images/editor-items.webp" alt="The item picker with pictures and stats"></td>
  </tr>
</table>

## The vault

<p align="center"><img src="images/vault.webp" width="800" alt="The console in its vault, with its whole cast walking past at once: a glowing one, mole rats, a ghoul, a dog and radroaches"></p>

On a screen with room to spare the console stands in an abandoned vault: lamps that fail, a pipe that drips,
and now and then something that walks past. Most of it answers to being clicked, its great door is shut exactly
when the console's storage is sealed, and a console left alone gets a visitor on its glass.

Painted in the browser, one coarse pixel at a time, from nothing but code: no artwork from the games. It holds
still for those who have asked their system for less motion, and can be switched off in the settings.

## Problem reports

When something goes wrong, the console writes up what it knows the same way every time: its build, the game or mod
and its engine, add-ons, settings, the browser and the machine, and the engine's last words. It is on a game's menu
(F9) and its System fault screen, and in the manual's chapter on faults. You say what went wrong in a few words, which
become its title. It can be opened as a new [issue on GitHub](https://github.com/Daniel-Vaz/overseer-console/issues)
with all of it filled in, copied, or saved as a file. Nothing is sent by itself, and it names no accounts, saves or
files of yours.

## Privacy

**No server, no account, no tracking.** Game files and saves stay in the browser's private storage on your
device. Nothing is uploaded, unless you link your own Dropbox or Google Drive: then the saves you upload or have kept
in sync, and the games and mods you put there, go to a folder of the console's own there and nowhere else, and the link
reaches nothing else in your cloud.
