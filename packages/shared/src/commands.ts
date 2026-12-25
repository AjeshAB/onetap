import { PRIMARIES, SECONDARIES, type GunDef } from './weapons/defs.ts';

/**
 * Chat commands (owner 2026-12-16): a chat line starting with "/" is a command. Only in games hosted with ALLOW
 * CHEATS on (and offline practice, for the ones that make sense there). The server runs them; the client uses this
 * table for the hints under the chat box and Tab completion.
 *
 * Who: 'self' commands anyone in the room may use on themselves; 'host' commands only the host.
 */
export type CommandScope = 'self' | 'host';
/** What an argument is, for completion: a player's name, a gun, one of a few words, or a number. */
export type CommandArg = 'player' | 'gun' | 'bots' | 'number';

export interface CommandDef {
  name: string;
  /** Argument hint shown after the name, e.g. "<gun>". */
  usage: string;
  desc: string;
  scope: CommandScope;
  arg?: CommandArg;
  /** Works offline in practice too. */
  practice?: boolean;
}

export const COMMANDS: readonly CommandDef[] = [
  { name: 'help', usage: '', desc: 'List the commands', scope: 'self', practice: true },
  // yourself
  { name: 'creative', usage: '', desc: 'God and fly at once (on / off)', scope: 'self', practice: true },
  { name: 'god', usage: '', desc: 'Take no damage (on / off)', scope: 'self' },
  { name: 'fly', usage: '', desc: 'Flying (on / off): double-tap Space to take off', scope: 'self', practice: true },
  { name: 'speed', usage: '<0.5-3>', desc: 'Movement speed (no number: back to normal)', scope: 'self', arg: 'number', practice: true },
  { name: 'give', usage: '<gun>', desc: 'Put any gun in your hands', scope: 'self', arg: 'gun', practice: true },
  { name: 'heal', usage: '', desc: 'Back to full health', scope: 'self' },
  { name: 'kill', usage: '', desc: 'Kill yourself (stuck somewhere)', scope: 'self', practice: true },
  { name: 'tp', usage: '<player>', desc: 'Teleport to a player', scope: 'self', arg: 'player' },
  // the match
  { name: 'time', usage: '<minutes>', desc: 'Set the time left', scope: 'host', arg: 'number' },
  { name: 'end', usage: '', desc: 'End the match now', scope: 'host' },
  { name: 'restart', usage: '', desc: 'Restart the match', scope: 'host' },
  { name: 'kick', usage: '<player>', desc: 'Remove a player from the game', scope: 'host', arg: 'player' },
  // bots
  { name: 'bots', usage: '<off|easy|normal|hard>', desc: 'Bots fill the empty slots at this skill', scope: 'host', arg: 'bots' },
  { name: 'addbot', usage: '', desc: 'Add one bot', scope: 'host' },
  { name: 'kickbots', usage: '', desc: 'Remove every bot (and stop filling)', scope: 'host' },
  { name: 'freeze', usage: '', desc: 'Bots stand still and hold fire (on / off)', scope: 'host' },
];

export const BOT_WORDS = ['off', 'easy', 'normal', 'hard'] as const;
export const SPEED_RANGE = [0.5, 3] as const;

/** "/give longbow" → { name: 'give', args: ['longbow'], rest: 'longbow' }; null when it isn't a command. */
export function parseCommand(text: string): { name: string; args: string[]; rest: string } | null {
  const t = text.trim();
  if (!t.startsWith('/') || t.length < 2) return null;
  const [head = '', ...args] = t.slice(1).split(/\s+/);
  return { name: head.toLowerCase(), args, rest: args.join(' ') };
}

export const findCommand = (name: string) => COMMANDS.find((c) => c.name === name);

/** The commands for this place. */
export const commandsFor = (where: 'online' | 'practice'): readonly CommandDef[] => (where === 'practice' ? COMMANDS.filter((c) => c.practice) : COMMANDS);

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
export const CHEAT_GUNS: GunDef[] = [...PRIMARIES, ...SECONDARIES];

/** A gun by id or name, loosely: "g18", "G-18", "hand cannon", or a unique start ("long"). */
export function findGun(q: string): GunDef | null {
  const k = squash(q);
  if (!k) return null;
  const exact = CHEAT_GUNS.find((g) => g.id === k || squash(g.name) === k);
  if (exact) return exact;
  const starts = CHEAT_GUNS.filter((g) => g.id.startsWith(k) || squash(g.name).startsWith(k));
  return starts.length === 1 ? starts[0]! : null;
}

/** A player by name, loosely: exact (any case) first, else the only name that starts with / contains it. */
export function findByName<T extends { name: string }>(list: readonly T[], q: string): T | null {
  const k = q.trim().toLowerCase();
  if (!k) return null;
  const exact = list.find((p) => p.name.toLowerCase() === k);
  if (exact) return exact;
  const starts = list.filter((p) => p.name.toLowerCase().startsWith(k));
  if (starts.length === 1) return starts[0]!;
  const has = list.filter((p) => p.name.toLowerCase().includes(k));
  return has.length === 1 ? has[0]! : null;
}

/** Your cheat switches (server → you as 'cheat'; your client mirrors them so prediction matches). */
export interface CheatFlags {
  god: boolean;
  fly: boolean;
  speed: number;
}
export const noCheats = (): CheatFlags => ({ god: false, fly: false, speed: 1 });
