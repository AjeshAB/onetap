import type { Client, Room } from 'colyseus';
import { SKIN_CHANGE_COOLDOWN, sanitizeSkinChoice, type SkinChoice } from '@blockops/shared';

/**
 * Player skins for one room (docs/design/CHARACTERS.md → Skins): validated, kept in memory while the player is in
 * the room, relayed to everyone. Nothing is stored after the room closes.
 */
export class SkinRelay {
  private skins = new Map<number, SkinChoice>();
  private lastChange = new Map<number, number>();

  constructor(private room: Room) {}

  /** A player sent their skin. Invalid or too-frequent messages are dropped. */
  set(playerId: number, msg: unknown) {
    const choice = sanitizeSkinChoice(msg);
    if (choice === undefined) return;
    const now = Date.now();
    if (now - (this.lastChange.get(playerId) ?? -Infinity) < SKIN_CHANGE_COOLDOWN * 1000) return;
    this.lastChange.set(playerId, now);
    if (choice === null) this.skins.delete(playerId);
    else this.skins.set(playerId, choice);
    this.room.broadcast('skin', [playerId, choice]);
  }

  /** Bring a new player up to date with everyone else's skins. */
  sendAll(client: Client) {
    for (const [id, choice] of this.skins) client.send('skin', [id, choice]);
  }

  drop(playerId: number) {
    this.skins.delete(playerId);
    this.lastChange.delete(playerId);
  }
}
