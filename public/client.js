const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const overlay = document.getElementById('overlay');
const statsEl = document.getElementById('stats');
const eventsEl = document.getElementById('events');
const nameInput = document.getElementById('nameInput');
const nameBtn = document.getElementById('nameBtn');

let ws = null;
let connected = false;
let myPlayerId = null;
let tickMs = 100;

let gridWidth = 40;
let gridHeight = 30;
let cellSize = 25;

let state = {
  foods: [],
  players: [],
  tick: 0,
  serverTime: 0
};

let lastSnapshotAt = performance.now();
let localInputSeq = 0;
let pendingInputs = [];
let predicted = {
  snake: null,
  direction: 'right'
};

const keyToDir = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
  W: 'up',
  S: 'down',
  A: 'left',
  D: 'right'
};

const events = [];

function addEvent(text) {
  const ts = new Date().toLocaleTimeString();
  events.unshift(`[${ts}] ${text}`);
  if (events.length > 8) {
    events.pop();
  }
  eventsEl.innerHTML = events.map((e) => `<div>${e}</div>`).join('');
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

function reconnect() {
  overlay.textContent = 'Connecting...';
  overlay.style.display = 'flex';

  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.addEventListener('open', () => {
    connected = true;
  });

  ws.addEventListener('close', () => {
    connected = false;
    myPlayerId = null;
    overlay.textContent = 'Disconnected... retrying';
    overlay.style.display = 'flex';
    setTimeout(reconnect, 1000);
  });

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);

    if (msg.type === 'welcome') {
      myPlayerId = msg.playerId;
      tickMs = msg.tickMs;
      gridWidth = msg.grid.width;
      gridHeight = msg.grid.height;
      resizeCanvas();
      overlay.style.display = 'none';
      return;
    }

    if (msg.type === 'event') {
      addEvent(msg.message);
      return;
    }

    if (msg.type === 'state') {
      state = msg;
      lastSnapshotAt = performance.now();

      const me = state.players.find((p) => p.id === myPlayerId);
      if (me) {
        pendingInputs = pendingInputs.filter((i) => i.seq > (me.lastProcessedInputSeq || 0));

        predicted.snake = me.snake.map((c) => ({ x: c.x, y: c.y }));
        predicted.direction = me.direction;

        // Reapply not-yet-acked local inputs, then keep simulating locally between snapshots.
        for (const input of pendingInputs) {
          if (!dirOpposite(predicted.direction, input.direction)) {
            predicted.direction = input.direction;
          }
        }
      }
      return;
    }
  });
}

function sendInput(direction) {
  if (!connected || !ws || ws.readyState !== WebSocket.OPEN) {
    return;
  }

  localInputSeq += 1;
  const packet = {
    type: 'input',
    direction,
    seq: localInputSeq,
    clientTime: Date.now()
  };

  pendingInputs.push(packet);
  ws.send(JSON.stringify(packet));

  if (!predicted.snake) {
    return;
  }

  if (!dirOpposite(predicted.direction, direction)) {
    predicted.direction = direction;
  }
}

function sendRespawn() {
  if (!connected || !ws || ws.readyState !== WebSocket.OPEN) {
    return;
  }

  ws.send(JSON.stringify({ type: 'respawn' }));
}

document.addEventListener('keydown', (e) => {
  const dir = keyToDir[e.key];
  if (dir) {
    e.preventDefault();
    sendInput(dir);
  } else if (e.key === 'r' || e.key === 'R') {
    sendRespawn();
  }
});

nameBtn.addEventListener('click', () => {
  const name = nameInput.value.trim();
  if (!name || !ws || ws.readyState !== WebSocket.OPEN) {
    return;
  }

  ws.send(JSON.stringify({ type: 'setName', name }));
});

function resizeCanvas() {
  const maxW = 1000;
  const maxH = 750;

  const cellByW = Math.floor(maxW / gridWidth);
  const cellByH = Math.floor(maxH / gridHeight);
  cellSize = Math.max(12, Math.min(cellByW, cellByH));

  canvas.width = gridWidth * cellSize;
  canvas.height = gridHeight * cellSize;
}

function drawGrid() {
  for (let y = 0; y < gridHeight; y += 1) {
    for (let x = 0; x < gridWidth; x += 1) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#152434' : '#1b2f44';
      ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
    }
  }
}

function drawFoods() {
  ctx.fillStyle = '#ff5f57';
  for (const food of state.foods) {
    const px = food.x * cellSize;
    const py = food.y * cellSize;
    const pad = Math.max(2, Math.floor(cellSize * 0.2));
    ctx.fillRect(px + pad, py + pad, cellSize - pad * 2, cellSize - pad * 2);
  }
}

function drawSnake(snake, color, alpha = 1) {
  if (!snake || snake.length === 0) {
    return;
  }

  ctx.save();
  ctx.globalAlpha = alpha;

  for (let i = 0; i < snake.length; i += 1) {
    const s = snake[i];
    const px = s.x * cellSize;
    const py = s.y * cellSize;
    const pad = i === 0 ? 1 : 2;
    ctx.fillStyle = i === 0 ? '#ffffff' : color;
    ctx.fillRect(px + pad, py + pad, cellSize - pad * 2, cellSize - pad * 2);
  }

  ctx.restore();
}

function updateStats() {
  const sorted = [...state.players].sort((a, b) => b.score - a.score);
  statsEl.innerHTML = sorted.map((p) => {
    const me = p.id === myPlayerId ? ' (you)' : '';
    const deadClass = p.alive ? '' : ' dead';
    return `
      <div class="player-line${deadClass}">
        <span style="color:${p.color}">${p.name}${me}</span>
        <strong>${p.score}</strong>
      </div>
    `;
  }).join('');
}

let lastPredictionStep = performance.now();

function stepPrediction(now) {
  if (!predicted.snake || predicted.snake.length === 0) {
    return;
  }

  while (now - lastPredictionStep >= tickMs) {
    lastPredictionStep += tickMs;

    const d = dirDelta(predicted.direction);
    const head = predicted.snake[0];
    const newHead = { x: head.x + d.x, y: head.y + d.y };

    predicted.snake.unshift(newHead);
    predicted.snake.pop();
  }
}

function render(now) {
  stepPrediction(now);

  drawGrid();
  drawFoods();

  for (const p of state.players) {
    if (!p.alive) {
      continue;
    }

    if (p.id === myPlayerId && predicted.snake) {
      drawSnake(predicted.snake, p.color, 1);
    } else {
      drawSnake(p.snake, p.color, 0.95);
    }
  }

  const me = state.players.find((p) => p.id === myPlayerId);
  if (me && !me.alive) {
    overlay.textContent = 'You died - press R to respawn';
    overlay.style.display = 'flex';
  } else if (myPlayerId) {
    overlay.style.display = 'none';
  }

  updateStats();
  requestAnimationFrame(render);
}

reconnect();
resizeCanvas();
requestAnimationFrame(render);
