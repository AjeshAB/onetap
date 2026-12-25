import { MELEES, type LoadoutIds } from '@blockops/shared';

/**
 * Bot difficulty (docs/design/BOTS.md). Numbers follow the CS 1.6 / CZ bot profiles (ReGameDLL_CS BotProfile.db):
 * Skill / Aggression 0–1, ReactionTime and AttackDelay in seconds. We stop at CS "Hard"-ish skill on purpose: below
 * skill 0.8 CS bots aim at the body, not the head, and every level keeps a real reaction delay (owner: no aimbots).
 *
 *              CS template      Skill  Aggr  Reaction  AttackDelay
 *   easy    ≈  Easy / Fair      0.20   0.30  0.50 s    1.0 s
 *   normal  ≈  Normal           0.50   0.50  0.40 s    0.6 s
 *   hard    ≈  Tough / Hard     0.70   0.65  0.30 s    0.3 s
 */
export interface BotProfile {
  skill: number;
  aggression: number;
  /** Seconds between seeing an enemy and reacting to it (CS reaction queue). */
  reaction: number;
  /** Seconds after reacting before the first shot. */
  attackDelay: number;
}

export type BotSkillId = 'easy' | 'normal' | 'hard';
export const BOT_SKILL_IDS: BotSkillId[] = ['easy', 'normal', 'hard'];

export const BOT_PROFILES: Record<BotSkillId, BotProfile> = {
  easy: { skill: 0.2, aggression: 0.3, reaction: 0.5, attackDelay: 1.0 },
  normal: { skill: 0.5, aggression: 0.5, reaction: 0.4, attackDelay: 0.6 },
  hard: { skill: 0.7, aggression: 0.65, reaction: 0.3, attackDelay: 0.3 },
};

/**
 * How each gun class is used (metres; CS units × 0.025). `max` = never shoot past this; `prefer` = the distance the bot tries to
 * fight at. A sniper swaps to the pistol inside SNIPER_TO_PISTOL (CS: 310 u).
 */
export const CLASS_USE = { pistol: { max: 35, prefer: 8 }, sniper: { max: 250, prefer: 25 } };
export const SNIPER_TO_PISTOL = 7.75;

/** Original call-signs (shown as "BOT <name>"). */
export const BOT_NAMES = [
  'Ace', 'Blaze', 'Brick', 'Cobalt', 'Dash', 'Echo', 'Flint', 'Ghost', 'Havoc', 'Jinx', 'Kilo', 'Lynx',
  'Moss', 'Nova', 'Onyx', 'Pike', 'Quill', 'Rook', 'Sable', 'Tank', 'Vex', 'Wren', 'Yeti', 'Zed',
];

function weighted<T>(items: [T, number][], rand: () => number): T {
  let total = 0;
  for (const [, w] of items) total += w;
  let r = rand() * total;
  for (const [it, w] of items) if ((r -= w) <= 0) return it;
  return items[items.length - 1]![0];
}

/** A bot's loadout. The Longbow is rarer than the Sparrow: slower, but everybody dreads it. */
export function pickBotLoadout(rand: () => number = Math.random): LoadoutIds {
  return [
    weighted<string>([['longbow', 1], ['sparrow', 2]], rand),
    weighted<string>([['service', 4], ['whisper', 4], ['g18', 3], ['handcannon', 3], ['sixer', 1]], rand),
    MELEES[Math.floor(rand() * MELEES.length)]!.id,
  ];
}
