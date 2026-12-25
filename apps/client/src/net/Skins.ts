import type * as THREE from 'three';
import type { SkinChoice } from '@blockops/shared';
import { defaultSkinFor, defaultSkinPalette, defaultSkinTexture } from '../render/character/DefaultSkins.ts';
import { decodeSkin, skinPalette, skinTexture } from '../render/character/SkinTexture.ts';

/**
 * Skins of the players in the current room (docs/design/CHARACTERS.md → Skins), filled from the server's `skin`
 * messages. Uploaded PNGs are decoded once, off the frame loop; `version` bumps when something is ready so
 * RemotePlayers can re-apply. A player without an entry wears one of our outfits, picked by their id.
 */
interface Entry {
  tex: THREE.Texture;
  slim: boolean;
  palette: number[];
  /** Uploaded textures are ours to dispose. */
  owned: boolean;
}

class SkinStore {
  private entries = new Map<number, Entry>();
  /** Latest request per player, so a slow decode can't overwrite a newer choice. */
  private pending = new Map<number, number>();
  private seq = 0;
  version = 0;

  set(id: number, choice: SkinChoice) {
    const req = ++this.seq;
    this.pending.set(id, req);
    if (choice === null) return this.put(id, null);
    if ('preset' in choice) {
      return this.put(id, { tex: defaultSkinTexture(choice.preset), slim: false, palette: defaultSkinPalette(choice.preset), owned: false });
    }
    void decodeSkin(new Blob([choice.png as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
      .then((skin) => {
        if (this.pending.get(id) !== req) return;
        skin.slim = choice.slim;
        this.put(id, { tex: skinTexture(skin), slim: choice.slim, palette: skinPalette(skin), owned: true });
      })
      .catch(() => {
        if (this.pending.get(id) === req) this.put(id, null); // unreadable: fall back to one of ours
      });
  }

  private put(id: number, e: Entry | null) {
    const old = this.entries.get(id);
    if (old?.owned) old.tex.dispose();
    if (e) this.entries.set(id, e);
    else this.entries.delete(id);
    this.version++;
  }

  /** Texture + arm width for a player (their skin, or one of ours). */
  look(id: number): { tex: THREE.Texture; slim: boolean } {
    const e = this.entries.get(id);
    return e ?? { tex: defaultSkinTexture(defaultSkinFor(id)), slim: false };
  }

  /** Death-cube colours for a player. */
  palette(id: number): number[] {
    return this.entries.get(id)?.palette ?? defaultSkinPalette(defaultSkinFor(id));
  }

  remove(id: number) {
    this.pending.delete(id);
    this.put(id, null);
  }

  clear() {
    for (const id of [...this.entries.keys()]) this.put(id, null);
    this.pending.clear();
  }
}

export const skinStore = new SkinStore();
