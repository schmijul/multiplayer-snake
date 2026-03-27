# Real-time Multiplayer Snake (Node.js + ws + Canvas)

Browser-based multiplayer Snake with an authoritative Node.js game server and WebSocket state sync.

## Screenshot

![Gameplay screenshot](imgs/gameplay-screenshot.png)

## Features

- Real-time multiplayer on one shared board
- Authoritative server game loop (`10 ticks/s`)
- Collision detection: walls, bodies, head-to-head
- Food spawning and score tracking
- Live leaderboard + join/leave events
- Client-side prediction + input reconciliation (basic latency compensation)
- Respawn flow (`R` key)

## Tech

- Backend: Node.js + `ws`
- Frontend: vanilla JS + HTML Canvas

## Run

```bash
npm install
npm start
```

Then open:

- http://localhost:3000

Open multiple browser tabs/windows to simulate multiple players.

## Controls

- Move: Arrow keys or `WASD`
- Respawn after death: `R`
- Set player name: sidebar input + `Set`

## Project Structure

- `server.js`: HTTP static server + WebSocket server + authoritative game state and tick loop
- `public/index.html`: UI shell and canvas
- `public/style.css`: layout + styling
- `public/client.js`: WebSocket client, rendering, input handling, prediction/reconciliation

## Notes on Networking Model

- Server is authoritative for all gameplay state.
- Client sends directional input events with monotonically increasing `seq` values.
- Server includes `lastProcessedInputSeq` per player in snapshots.
- Client drops acknowledged inputs and reapplies unacked ones for local prediction.
