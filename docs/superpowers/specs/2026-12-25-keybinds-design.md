# Keybind editing in Settings

Approved by the owner, 2026-12-25.

**Intent.** Players can change their keys. Assumed why: not everyone uses WASD, some are left-handed, some bring habits from other shooters.

**Goals.** A CONTROLS section at the bottom of the SETTINGS tab (menu and in a match); hints and help show the player's own keys.
**Non-goals.** Rebinding the scroll wheel, Esc, F3, or the keys of menus, replays and spectating; gamepads; profiles; key combinations.
**Anti-goals.** A key that silently does nothing; a hint that names the wrong key; allocation per frame or tick.

## Approaches

1. **One list of actions** that the game, the settings page and the hints read. Touches every place a key is read. *Picked.*
2. Translate one key into another at the input. Smaller, but breaks where a key does two jobs, and hints stay wrong.

## Behaviour

- **Actions:** forward, back, left, right, jump, sprint, crouch, fire, aim (hold), aim (toggle), sniper, sidearm, knife,
  last weapon, fire mode, show off / ready up (one action), scoreboard, loadout, chat.
- **Two keys per action.** Defaults are today's keys.
- **Change:** click a box: PRESS A KEY; a key or any mouse button (side buttons too) sets it. Esc cancels, Backspace clears.
- **Taken key:** it moves to the new action and a note names the action that lost it. An action with no key is red.
- **Fixed:** Esc, F3, wheel; browser and system keys can't be picked.
- **Saved** with the other settings in the browser. Damaged or older saves fall back to defaults.
- **RESET CONTROLS** is separate from RESET TO DEFAULTS.
- **Limit:** outside fullscreen, and in Firefox / Safari, the browser keeps combinations like Ctrl+W.

## Left to the builder

Layout details within the existing settings style, wording of notes, file split.
