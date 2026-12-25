<h1 align="center">One Tap</h1>

<p align="center"><b>A multiplayer sniper shooter for the browser. One good shot and they are down.</b></p>

<p align="center">
  <img src="apps/client/public/modes/onetap.jpg" alt="A player high in the air over Saffron, a Longbow sniper rifle already at their shoulder" width="100%" />
</p>

Everyone for themselves with a sniper, a sidearm and a knife. You jump high, you never reload, and one good shot ends it. It runs in the
browser with no install and no account, and you host it yourself.

> **Thanks to [BLOCKOPS](https://github.com/Bad-Astronomer/Block-Ops)** by [@Bad-Astronomer](https://github.com/Bad-Astronomer).
> One Tap is built on it: the engine, the netcode, the maps, the guns, the bots and the tablet all come from there. If you like this,
> go and play the original.

## How it plays

| | |
|---|---|
| **Snipers** | Longbow or Sparrow. Any hit kills |
| **Sidearms** | Service, Whisper, G-18, Hand Cannon or Sixer. A headshot kills |
| **Knives** | Butterfly, combat knife, tanto or tomahawk. A stab kills, from any side |
| **Ammo** | Never runs out, no reloading |
| **Jumping** | Half the usual gravity: onto the roofs, and a scoped sniper stays steady in the air |
| **View** | At least 105° |
| **Winning** | First to 30 kills, or the most after 10 minutes |
| **Mouse** | Sensitivity from 0.01 to 10, on the same scale as Valorant |

**Find Match** joins the busiest public game and fills it with bots. **Host** gives you a room of your own with your rules and a code for
your friends. **Practice** is just you and straw dummies.

<table>
  <tr>
    <td width="50%"><img src="docs/media/tablet-play.jpg" alt="The PLAY tab: a picture of Saffron, the list of maps and a yellow FIND MATCH button" /></td>
    <td width="50%"><img src="docs/media/tablet-loadout.jpg" alt="The LOADOUT tab: a sniper, a sidearm and a knife" /></td>
  </tr>
  <tr>
    <td><img src="docs/media/map-saffron-day.jpg" alt="Saffron by day: crates stacked in the bazaar, sunlight falling through the gaps in the cloth roof" /></td>
    <td><img src="docs/media/map-afterhours.jpg" alt="Afterhours: the tower of speakers in the middle of the dance floor, pink light frames, lasers and low fog" /></td>
  </tr>
</table>

**Maps:** Saffron, a market town by day or by lamplight, and Afterhours, a rooftop nightclub where the music drowns out gunfire.

## Getting started

```bash
# Node 22 or newer
npm install
npm run dev          # game server on :2568 + client on http://localhost:5174
npm run playtest     # production build, served: game server :2567 + client http://localhost:5173
npm run tunnel       # public https URL for :5173 (Cloudflare quick tunnel) so others can join
```

Open **http://localhost:5174** in **Chrome**. On a local network, others open the `LAN: play at …` address the server prints.

### Hosting with Docker

Everything in one container on one port:

```bash
docker run -d --name onetap --restart unless-stopped -p 8080:8080 ghcr.io/ajeshab/onetap
```

Then open **http://localhost:8080**. To build it yourself: `docker build -t onetap .`

**On your own domain with Cloudflare** (nginx in the container serves the game, Cloudflare gives it HTTPS, and your server needs no open ports):

1. In the Cloudflare dashboard, create a **Tunnel** and copy its token.
2. Give the tunnel a public hostname, such as `play.example.com`, with the service `http://onetap:8080`.
3. On the server, next to [docker-compose.yml](docker-compose.yml):

```bash
echo "TUNNEL_TOKEN=your-token" > .env
docker compose up -d
```

Keep the token to yourself; git ignores `.env`.

Good to know:

- Hosts that choose the port themselves (Render, Railway, Fly.io) can set `PORT`. The host has to allow WebSockets.
- Run **one** container: matches live in its memory, so a restart ends them and two copies wouldn't see each other's rooms.

### Controls

These are the defaults; change them in Settings.

| Move | | Fight | | Game | |
|---|---|---|---|---|---|
| `WASD` | move | `LMB` | fire, slash | `Tab` | scoreboard |
| `Space` | jump | `RMB` / `Z` | aim (`Z` toggles), stab | `B` | loadout |
| `Shift` | sprint | `1` `2` `3` | sniper, sidearm, knife | `/` | chat |
| `C` / `Ctrl` | crouch, slide while sprinting | `Q` / wheel | last weapon / cycle | `Esc` | match menu |
| | | `V` | fire mode | `F` | show off your weapon; ready up in warmup |
| | | | | `F3` | performance stats |

## How it works

- **One simulation, shared.** Movement and physics live in `packages/shared` and run the same in the browser and on the server, at 60 Hz.
- **The server decides.** Players are predicted and corrected, hits are checked against what the shooter saw.
- **Bots run on the server** and fill empty places.
- **Replays** are written on your own computer and play back in the real game, with clips as video.
- **Built for thin laptops.** Baked light and sound, few draw calls, adaptive resolution. The goal is 60 fps on a MacBook Air M4.

```
apps/client       browser game: render/, game/, net/, ui/ (the tablet), input/, audio/, replay/, tools/ (dev pages)
apps/server       Colyseus server: LobbyRoom + MatchRoom, bots/
packages/shared   movement, physics, protocol, maps, weapons, the rules (onetap.ts): used by both sides
assets-src/       untouched source models and recordings
scripts/          tests, asset pipeline, light and sound baking
docs/             design, decisions, performance
```

`npm run typecheck` checks all of it; the tests are listed in [PLAYBOOK.md](docs/PLAYBOOK.md). In the code the project is still called
`blockops`.

## Credits and licence

- **[BLOCKOPS](https://github.com/Bad-Astronomer/Block-Ops)**, designed and directed by [@Bad-Astronomer](https://github.com/Bad-Astronomer), is what
  this game is made from. Thank you!
- Models by [Quaternius](https://quaternius.com) and [Kenney](https://kenney.nl), and recordings by many people on Freesound, all CC0 and all named in
  [CREDITS.md](CREDITS.md).
- [three.js](https://threejs.org), [Rapier](https://rapier.rs), [Colyseus](https://colyseus.io), [Vite](https://vite.dev) and [TypeScript](https://www.typescriptlang.org).
  Weapon values come from [ReGameDLL_CS](https://github.com/rehlds/ReGameDLL_CS) (numbers only, no code).

[MIT License](LICENSE), as BLOCKOPS. Third-party assets and libraries keep their own licences.
