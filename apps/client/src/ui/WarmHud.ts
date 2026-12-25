import { skinStore } from '../net/Skins.ts';
import type { Hud } from './Hud.ts';
import { glyph, headUrl } from './HudIcons.ts';
import { weaponSilhouette } from './WeaponIcons.ts';

/** How long it is all there (ms), and how faint: enough to be drawn, too little to be seen. */
const LONG = 350, FAINT = '0.01';

/**
 * The browser builds what it needs to draw a kind of thing (a glow, a grey picture, a ring) the first time it draws one, and the
 * whole game stands still meanwhile: in a browser that had never run it, 0.1 s when somebody died and 0.3 s when you
 * did. So all of the HUD that turns up in the middle of a fight is there once while the game loads, over the loading tablet, too faint
 * to see. (The same idea as render/Warm.ts, for the page instead of the scene.) Then everything goes back to how it was.
 */
export async function warmHud(hud: Hud) {
  const $ = (id: string) => document.getElementById(id)!, root = $('hud'), bar = $('match-bar'), was = [root.hidden, bar.hidden];
  const head = headUrl(skinStore.look(0).tex), gun = await weaponSilhouette('longbow'), face = `<img class="fh" src="${head}" style="box-shadow:0 0 0 1px #e2574c" alt="">`;
  root.style.opacity = FAINT;
  root.style.zIndex = '99999';
  root.hidden = bar.hidden = false;
  try {
    hud.setHead(head);
    hud.setTeamHeads('warm', [{ id: 1, url: head, me: true }, { id: 2, url: head, me: false }], [{ id: 3, url: head }]);
    hud.setHeadState(2, true, 3);
    hud.setHeadState(3, true, -1);
    hud.setHealth(20, 100);
    hud.tick(0.01);
    hud.damageFrom(0.7);
    hud.hit(true, true);
    hud.flashToast('ELIMINATED', true, LONG);
    hud.notice('.', LONG);
    hud.event(`${face}<span class="ev-chat">.</span>`, LONG);
    hud.banner('.', '.', true);
    for (const cls of ['', 'me', 'died', 'streak']) hud.feed(`<span class="fp">${face}.</span><img class="kf-w" src="${gun}" alt="">${glyph('headshot', 'glyph kf-g hs')}<span class="fp">.</span>`, cls);
    hud.showDeathCard(`<div class="dc-top"><small class="dc-by">.</small></div><div class="dc-row"><img class="dc-head" src="${head}" alt=""><div class="dc-who"><b>.</b><div class="dc-hp"><span class="dc-bar"><i style="width:50%;background:#e2574c"></i></span><span class="dc-hpn">.</span></div></div><div class="dc-gun"><img class="dc-sil" src="${gun}" alt=""><div class="dc-how"><span class="hs">${glyph('headshot')}.</span></div></div></div>`);
    hud.setDeathStats('<div class="tk">. <b>.</b></div><div class="gv">. <b>.</b></div>');
    hud.setDeathTimer(2, 0.6);
    hud.setScoped(true);
    await new Promise((r) => setTimeout(r, LONG));
  } finally {
    away(hud);
    [root.hidden, bar.hidden] = was as [boolean, boolean];
    root.style.opacity = root.style.zIndex = '';
  }
}

/** All of it gone again. */
function away(hud: Hud) {
  hud.setScoped(false);
  hud.hideDeathCard();
  hud.clearFeed();
  hud.clearNotices();
  document.getElementById('events')?.replaceChildren();
  for (const id of ['hitmarker', 'toast', 'banner']) document.getElementById(id)?.classList.remove('show', 'kill', 'head');
  hud.setHealth(100, 100);
  hud.tick(0.01);
  hud.setTeamHeads('', [], []);
}
