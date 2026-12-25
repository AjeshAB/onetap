# Water

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

**Status (2026-12-22): built, first used for the two pools on [Afterhours](MAP_AFTERHOURS.md). The owner: "The water is amazing". Then Saffron's canal and fountains (on dev, waiting for the owner's OK).**

Owner: "We need better water shaders ... one of my plans for other maps as well. Proper minecraft shader like wavy water, of
course calmer for static areas like this pool, reactive to players and bullets."

![The pool on the Afterhours terrace](../media/afterhours-pool.jpg)

## Putting water on a map

Dig the hole with ordinary blocks (floor, sides, steps), then say where the water stands in the `MapDef`:

```ts
water: [{
  area: [-39, -32, -16, -5],            // x0, x1, z0, z1
  y: -0.3,                              // the surface when still
  floor: -1.2,                          // the bottom
  solids: [[-36.6, -35.2, -11.2, -9.8]], // what stands in it: ripples bounce off
  wind: 0.35,                           // how high the waves are: 0 = a mirror, 0.35 = a sheltered pool, 0.6 = Saffron's canal
  speed: 1,                             // how fast they travel: 1 = a pool, 6 = the canal. High and slow looks wrong (owner)
  dry: [[[x, z], ...]],                 // outlines with no water inside: a boat's hull
  color: 0x2f7f8c,                      // what deep water turns to
  clear: 3.2,                           // how far you see through it (m)
}],
```

That's all. The rest follows: the mirror, the waves, people and things tinted under it, ripples, splashes, sounds.

- **Up to 4 bodies per map** (`MAX_WATER`). Give them the same `y`: there is one mirror, and it is the nearest body's. One at another
  height falls back to the colours of the sky.
- **Make it deep enough not to hide in, or don't.** A crouched eye is 1.05 m over the floor. The Afterhours pools hold 0.9 m of water, so
  nobody can duck under it.
- Lights under water: ordinary `glow` blocks and lamps in the pool's side. The light bake doesn't know about water.
- `color` is the colour as you see it at night or by day, already lit. A day map wants it brighter.
- The light, sound and music bakes don't depend on `water`, only on the blocks.

## What it does

| | |
|---|---|
| **Waves** | three layers of one wave picture sliding over each other, moving the surface itself (a grid of about 12 cm) and its slope. `wind` scales them |
| **Mirror** | the scene drawn again from below the surface at half size, looked up where the bent ray goes. City lights, palms, players, tracers and muzzle flashes all show in it |
| **Looking in** | the picture behind the water, shifted the way a bent ray would, by how much water there really is at that spot. Things standing in front of the water are left out |
| **Colour** | red goes first, then the rest, by how much water you look through. It is worked out in the materials of the map and of the people (`WaterShader.ts`), so a wading player's legs turn blue-green too |
| **Lines of light** | a baked loop of real bent sunlight (`npm run bake:caustics`: every ray followed through moving waves, 64 pictures, 4.5 s, 272 KB). Each spot looks up where its light came in through the surface, back along the sun's bent ray, so the lines stretch on walls and slopes. By day the bottom has them only where the sun reaches. Walls always have some, above and under the surface, even facing away from the sun: a bare one looks broken (owner). Never on what faces away from the water |
| **Ripples** | a real little wave simulation on the graphics card, 4 cm to a dot, 60 steps a second: rings from bullets, wakes behind people, and they bounce off the sides and off `solids`. It sleeps when nothing has touched the water for 7 s |
| **Splashes** | pale cubes (the game's own look). No foam: the owner didn't like it (2026-12-22). Bullets small, grenades bigger, jumping in bigger again, a frag in the pool a proper column |

**What sets it off:** every bullet of anyone's (`Effects.tracer`, so a new gun needs nothing), grenades going in, explosions, and
the feet of everyone alive, bots included (`wade`).

**It changes nothing about the fight.** You walk at the same speed, bullets go through as through air, damage is the same. A molotov burns as
long and as wide as anywhere, but its flames float on top.

**Sounds** are recordings (CC0, see [ASSETS.md](ASSETS.md)): bullets going in, people getting in and out, and your own wading instead of your footsteps on
stone. Other people's wading is silent, because nobody else's footsteps can be heard anywhere in the game. You do hear them go in and come out.

**Getting in and out** (`Sfx.splash`). `wade` in Water.ts tells three things apart: a **drop** (falling for more than 0.08 s: a jump, or off the edge), a **step**
(walking down the stairs) and getting **out** (also over the edge). Each has its own recordings (6 real jumps, 8 strides, 6 lifts), never the same one twice running, at a
slightly different pitch and level, with a second one on top: the water coming back after a jump, the other leg after a step, and drips after getting out, a
random piece of 13 s. Before, all of it was one splash at three speeds, and walking down a step played it as hard as a jump (owner: "off", "same-y").

**Wading** (`Sfx.wading`) is one 30 s recording of somebody walking through deep water, playing twice from different places, one for each
leg. Each swells as that leg pushes, so the rhythm is your stride (a push every 0.44 s running) and the water in it is different every
time. The first version was a 0.6 s snippet per step, restarted every 0.2 s: the owner heard it loop. In the pool it is as loud as your footsteps on stone.

## What it costs

Nothing on a map without water: its shaders don't have it. Nothing while none of it is on your screen either: the graphics card
is asked every frame whether any of the water was visible (an occlusion query), so water behind a wall is not mirrored.

With water on the screen: the scene once more at a quarter of the pixels, one copy of the picture, one draw for all the water, one small
draw per ripple step. Measured figures are in [PERFORMANCE.md](../PERFORMANCE.md).

The **Low** quality preset has no mirror and no bending: the sky's colours over plain see-through water, with the same waves, ripples and splashes.

## Code

- `apps/client/src/render/Water.ts`: the surface, the mirror, the ripples, the splashes. `buildWater` is called by the map builder;
  the game calls `wade` for feet, `updateWater` and then `prepareWater` just before it draws the world.
- `apps/client/src/render/WaterShader.ts`: the waves, and how things look under water (`patchWater`, through `enableFlashlights(..., { water: true })`).
- The mirror is drawn exactly like the screen (`isXRRenderTarget`), or every material on the map would need a second shader.
- What is under water writes its depth into the picture's alpha (`uWaterMark`), which is how the surface knows how far to bend it and
  what is in front of it. The surface puts the alpha back to 1, except in the thin strip a wave leaves bare when it dips
  under its level. That is why `#game` has a black background: the page used to shine through there as a pale line.
- `renderOrder = -1`: the water is drawn first of everything see-through, so smoke and glass in front of it stay in front.
- Sounds: `python scripts/water-takes.py` makes them from the recordings.

In the map viewer: `mapview.waterCross(x, y, z, x2, y2, z2)` fires a bullet through it, `mapview.waterBlast(x, y, z, 5)` a grenade,
`mapview.wade(id, x, y, z, dt)` moves someone's feet (from `mapview.each((dt) => ...)`), `mapview.setWaterQuality(false)` shows the Low version.

## Not done

- Saffron at night and Afterhours have no single light, so there the lines are everywhere, not only where the moon reaches.
- Slower movement in water, or others' wading being audible: gameplay, so the owner's call.
- Rain on it (rings from drops) for Mudline's trenches.
