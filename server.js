const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const WebSocket = require('ws');

const PORT = process.env.PORT || 3000;

const GRID_WIDTH = 40;
const GRID_HEIGHT = 30;
const MAX_FOOD = 3;
const TICK_RATE = 10;
const TICK_MS = 1000 / TICK_RATE;

const COLORS = ['#ff5c8a', '#57b8ff', '#8ddf62', '#f7c948', '#b388ff', '#00d3a7', '#ff9f43'];

function randomInt(max) {
  return Math.floor(Math.random() * max);
}

function nowMs() {
  return Date.now();
}

function randomName() {
  const animals = ['Viper', 'Mamba', 'Krait', 'Cobra', 'Python', 'Anaconda', 'Asp'];
  return `${animals[randomInt(animals.length)]}-${randomInt(9999).toString().padStart(4, '0')}`;
}

function makePlayerId() {
  return crypto.randomBytes(8).toString('hex');
}

function dirOpposite(a, b) {
  return (a === 'up' && b === 'down') ||
    (a === 'down' && b === 'up') ||
    (a === 'left' && b === 'right') ||
    (a === 'right' && b === 'left');
}

function dirDelta(dir) {
  switch (dir) {
    case 'up': return { x: 0, y: -1 };
    case 'down': return { x: 0, y: 1 };
    case 'left': return { x: -1, y: 0 };
    case 'right': return { x: 1, y: 0 };
    default: return { x: 0, y: 0 };
  }
}

function pointKey(p) {
  return `${p.x},${p.y}`;
}

function serveStatic(req, res) {
  const urlPath = req.url === '/' ? '/index.html' : req.url;
  const sanitized = path.normalize(urlPath).replace(/^\.\.(\/|\\|$)+/, '');
  const filePath = path.join(__dirname, 'public', sanitized);

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(filePath);
    const map = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8'
    };

    res.writeHead(200, { 'Content-Type': map[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(serveStatic);
const wss = new WebSocket.Server({ server });

const state = {
  tick: 0,
  foods: [],
  players: new Map(),
  sockets: new Map()
};

function occupiedSet() {
  const occ = new Set();
  for (const player of state.players.values()) {
    if (!player.alive) {
      continue;
    }
    for (const cell of player.snake) {
      occ.add(pointKey(cell));
    }
  }
  return occ;
}

function spawnFood() {
  const occ = occupiedSet();
  for (const f of state.foods) {
    occ.add(pointKey(f));
  }

  let attempts = 0;
  while (attempts < 500) {
    attempts += 1;
    const pos = { x: randomInt(GRID_WIDTH), y: randomInt(GRID_HEIGHT) };
    if (!occ.has(pointKey(pos))) {
      state.foods.push(pos);
      return;
    }
  }
}

function keepFoodFilled() {
  while (state.foods.length < MAX_FOOD) {
    spawnFood();
  }
}

function chooseSpawn() {
  const occ = occupiedSet();
  for (let i = 0; i < 400; i += 1) {
    const x = 3 + randomInt(GRID_WIDTH - 6);
    const y = 3 + randomInt(GRID_HEIGHT - 6);
    const candidate = [{ x, y }, { x: x - 1, y }, { x: x - 2, y }];
    const collides = candidate.some((c) => occ.has(pointKey(c)));
    if (!collides) {
      return candidate;
    }
  }

  return [{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 3, y: 5 }];
}

function serializeState() {
  return {
    type: 'state',
    serverTime: nowMs(),
    tick: state.tick,
    grid: { width: GRID_WIDTH, height: GRID_HEIGHT },
    foods: state.foods,
    players: [...state.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      alive: p.alive,
      score: p.score,
      direction: p.direction,
      snake: p.snake,
      lastProcessedInputSeq: p.lastProcessedInputSeq
    }))
  };
}

function broadcast(payload) {
  const data = JSON.stringify(payload);
  for (const ws of state.sockets.values()) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  }
}

function sendTo(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function gameTick() {
  state.tick += 1;

  const alivePlayers = [...state.players.values()].filter((p) => p.alive);
  if (alivePlayers.length === 0) {
    keepFoodFilled();
    broadcast(serializeState());
    return;
  }

  const prevOccupied = new Set();
  for (const p of alivePlayers) {
    for (const cell of p.snake) {
      prevOccupied.add(pointKey(cell));
    }
  }

  const nextHeads = new Map();
  for (const p of alivePlayers) {
    if (p.pendingDirection && !dirOpposite(p.direction, p.pendingDirection)) {
      p.direction = p.pendingDirection;
    }
    p.pendingDirection = null;

    const d = dirDelta(p.direction);
    const head = p.snake[0];
    nextHeads.set(p.id, { x: head.x + d.x, y: head.y + d.y });
  }

  const headCounts = new Map();
  for (const head of nextHeads.values()) {
    const key = pointKey(head);
    headCounts.set(key, (headCounts.get(key) || 0) + 1);
  }

  const dead = new Set();
  for (const p of alivePlayers) {
    const head = nextHeads.get(p.id);
    if (head.x < 0 || head.x >= GRID_WIDTH || head.y < 0 || head.y >= GRID_HEIGHT) {
      dead.add(p.id);
      continue;
    }

    const headKey = pointKey(head);
    if ((headCounts.get(headKey) || 0) > 1) {
      dead.add(p.id);
      continue;
    }

    const tail = p.snake[p.snake.length - 1];
    const tailKey = pointKey(tail);

    if (prevOccupied.has(headKey) && headKey !== tailKey) {
      dead.add(p.id);
      continue;
    }
  }

  for (const p of alivePlayers) {
    if (dead.has(p.id)) {
      p.alive = false;
      continue;
    }

    const newHead = nextHeads.get(p.id);
    p.snake.unshift(newHead);

    const foodIdx = state.foods.findIndex((f) => f.x === newHead.x && f.y === newHead.y);
    if (foodIdx >= 0) {
      p.score += 1;
      state.foods.splice(foodIdx, 1);
    } else {
      p.snake.pop();
    }
  }

  keepFoodFilled();
  broadcast(serializeState());
}

function handleInput(player, msg) {
  if (!player.alive) {
    return;
  }

  const dir = msg.direction;
  const seq = Number.isFinite(msg.seq) ? msg.seq : player.lastProcessedInputSeq;

  if (!['up', 'down', 'left', 'right'].includes(dir)) {
    return;
  }

  if (!dirOpposite(player.direction, dir)) {
    player.pendingDirection = dir;
  }

  if (seq > player.lastProcessedInputSeq) {
    player.lastProcessedInputSeq = seq;
  }
}

function handleRespawn(player) {
  if (player.alive) {
    return;
  }

  player.snake = chooseSpawn();
  player.direction = 'right';
  player.pendingDirection = null;
  player.alive = true;
  player.lastProcessedInputSeq = 0;
  player.score = 0;
}

wss.on('connection', (ws) => {
  const playerId = makePlayerId();
  const player = {
    id: playerId,
    name: randomName(),
    color: COLORS[state.players.size % COLORS.length],
    snake: chooseSpawn(),
    direction: 'right',
    pendingDirection: null,
    score: 0,
    alive: true,
    lastProcessedInputSeq: 0
  };

  state.players.set(playerId, player);
  state.sockets.set(playerId, ws);

  sendTo(ws, {
    type: 'welcome',
    playerId,
    tickRate: TICK_RATE,
    tickMs: TICK_MS,
    grid: { width: GRID_WIDTH, height: GRID_HEIGHT }
  });

  broadcast({
    type: 'event',
    message: `${player.name} joined`
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch (_err) {
      return;
    }

    if (!msg || typeof msg !== 'object') {
      return;
    }

    if (msg.type === 'input') {
      handleInput(player, msg);
    } else if (msg.type === 'setName' && typeof msg.name === 'string') {
      const sanitized = msg.name.trim().slice(0, 16);
      if (sanitized) {
        player.name = sanitized;
      }
    } else if (msg.type === 'respawn') {
      handleRespawn(player);
    }
  });

  ws.on('close', () => {
    state.players.delete(playerId);
    state.sockets.delete(playerId);
    broadcast({
      type: 'event',
      message: `${player.name} left`
    });
  });
});

keepFoodFilled();
setInterval(gameTick, TICK_MS);

server.listen(PORT, () => {
  console.log(`Multiplayer Snake running on http://localhost:${PORT}`);
});
