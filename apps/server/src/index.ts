// BlockOps game server — Colyseus lobby + authoritative match rooms.
// See docs/ARCHITECTURE.md and docs/trd/TRD-002-multiplayer-rooms.md.
import { networkInterfaces } from 'node:os';
import { defineRoom, defineServer, LobbyRoom, WebSocketTransport } from 'colyseus';
import {
  DEFAULT_PORT,
  DEV_CLIENT_PORT,
  DEV_PORT,
  PLAYTEST_CLIENT_PORT,
  ROOM_LOBBY,
  ROOM_MATCH,
} from '@blockops/shared';
import { buildGrids } from './grids.ts';
import { MatchRoom } from './rooms/MatchRoom.ts';

// `--dev` (npm run dev) runs on DEV_PORT so it can sit beside the playtest server on DEFAULT_PORT.
const DEV = process.argv.includes('--dev');
const PORT = Number(process.env.PORT ?? (DEV ? DEV_PORT : DEFAULT_PORT));
const CLIENT_PORT = DEV ? DEV_CLIENT_PORT : PLAYTEST_CLIENT_PORT;

const server = defineServer({
  greet: false,
  // 32 KB: room messages carry uploaded skins (≤ 16 KB PNG); Colyseus' default cap is 4 KB.
  transport: new WebSocketTransport({ maxPayload: 32 * 1024 }),
  rooms: {
    [ROOM_LOBBY]: defineRoom(LobbyRoom),
    [ROOM_MATCH]: defineRoom(MatchRoom).enableRealtimeListing(),
  },
});

// Before anyone can be playing. (Not in dev: there the server starts again with every change, and a grid is made when it's needed)
if (!DEV) await buildGrids().catch((e) => console.error('[blockops] making the grids failed: each will be made when it is needed', e));
await server.listen(PORT);
console.log(`[blockops] game server listening on :${PORT}`);
// LAN play: other machines open the client on this PC's address (the client finds the server on the same host).
const lan = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i!.address);
for (const ip of lan) console.log(`[blockops] LAN: play at http://${ip}:${CLIENT_PORT}  (game server ${ip}:${PORT})`);
