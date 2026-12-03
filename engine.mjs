export const WIDTH = 800;
export const HEIGHT = 540;
export const PADDLE_WIDTH = 120;
export const PADDLE_HEIGHT = 13;
export const PADDLE_Y = HEIGHT - 34;
export const BALL_RADIUS = 7;
export const STEP = 1 / 120;
export const COUNTDOWN_DURATION = 3000;
export const PHYSICS_VERSION = 1;
export const CAMPAIGN_VERSION = 2;

const PADDLE_PLANE = PADDLE_Y - BALL_RADIUS;
const START_SPEED = 340;
const MAX_SPEED = 610;
const MAX_PADDLE_ANGLE = 65 * Math.PI / 180;
const STARTING_LIVES = 3;
const POINTS_PER_BRICK = 100;
const EPSILON = 0.000001;
const SEPARATION = 0.025;
const POSITION_SCALE = 1024;
const MAX_PADDLE_X = (WIDTH - PADDLE_WIDTH) * POSITION_SCALE;
const REPLAY_LIMITS = {
  1: { serves: STARTING_LIVES, crossings: 1024, contacts: 4096, seconds: 20 * 60 },
  2: { serves: 7, crossings: 4096, contacts: 16384, seconds: 30 * 60 },
};

const PALETTE = [
  ["#7db45c", "#b3d58a", "#537f3e"],
  ["#e5ba5b", "#f5d887", "#a77e39"],
  ["#df8a52", "#f3b682", "#a65a37"],
  ["#d37268", "#e99e8f", "#9a4a45"],
  ["#ad86af", "#d3abcb", "#7c5a81"],
  ["#71a5b6", "#a0c9d3", "#4e7886"],
];

const LEVEL_LAYOUTS = [
  Array(PALETTE.length).fill("########"),
  [
    "#......#",
    "##....##",
    "###..###",
    "###..###",
    "##.##.##",
    "########",
  ],
  [
    "###..###",
    "#..##..#",
    "#.####.#",
    "#.####.#",
    "#..##..#",
    "###..###",
  ],
  [
    "########",
    "##.##.##",
    ".######.",
    ".######.",
    "..####..",
    "...##...",
  ],
  [
    "########",
    "########",
    "#.####.#",
    "###..###",
    "##.##.##",
    "########",
  ],
];

export const LEVEL_COUNT = LEVEL_LAYOUTS.length;

function makeBricks(level = 1) {
  const columns = 8;
  const margin = 40;
  const gap = 10;
  const width = (WIDTH - margin * 2 - gap * (columns - 1)) / columns;

  return LEVEL_LAYOUTS[level - 1].flatMap((cells, row) => (
    Array.from(cells).flatMap((cell, column) => cell === "#" ? [{
      x: margin + column * (width + gap),
      y: 52 + row * 32,
      width,
      height: 23,
      colors: PALETTE[row],
    }] : [])
  ));
}

export function createBoard(version = 1, { practice = false } = {}) {
  return {
    bricks: makeBricks(),
    ball: { x: 0, y: 0, vx: 0, vy: 0 },
    lives: STARTING_LIVES,
    score: 0,
    outcome: "ready",
    serveDirection: 1,
    duration: 0,
    contacts: 0,
    next: null,
    passedPaddle: false,
    ...(version === 2 ? { level: 1, levelDuration: 0, levelBonus: null } : {}),
    ...(practice ? { practice: true } : {}),
  };
}

export function nextLevel(board) {
  if (board.outcome !== "levelComplete") return;
  board.level += 1;
  board.bricks = makeBricks(board.level);
  board.levelDuration = 0;
  board.levelBonus = null;
  board.outcome = "ready";
}

export function paddleSample(x) {
  return Math.round(Math.max(0, Math.min(WIDTH - PADDLE_WIDTH, x)) * POSITION_SCALE);
}

function validSample(sample) {
  return Number.isInteger(sample) && sample >= 0 && sample <= MAX_PADDLE_X;
}

function dockBall(board, x) {
  board.ball.x = x + PADDLE_WIDTH / 2;
  board.ball.y = PADDLE_PLANE - 2;
}

export { dockBall };

export function launch(board, sample) {
  if (board.outcome !== "ready") return;
  dockBall(board, sample / POSITION_SCALE);
  const angle = 22 * Math.PI / 180;
  board.ball.vx = Math.sin(angle) * START_SPEED * board.serveDirection;
  board.ball.vy = -Math.cos(angle) * START_SPEED;
  board.serveDirection *= -1;
  board.outcome = "playing";
  board.passedPaddle = false;
  scheduleContact(board);
}

function collisionSpan(position, velocity, minimum, maximum) {
  if (Math.abs(velocity) < EPSILON) {
    if (position < minimum || position > maximum) return null;
    return { entry: -Infinity, exit: Infinity };
  }

  const first = (minimum - position) / velocity;
  const second = (maximum - position) / velocity;
  return { entry: Math.min(first, second), exit: Math.max(first, second) };
}

function brickImpact(ball, brick, index, duration) {
  const x = collisionSpan(ball.x, ball.vx, brick.x - BALL_RADIUS, brick.x + brick.width + BALL_RADIUS);
  const y = collisionSpan(ball.y, ball.vy, brick.y - BALL_RADIUS, brick.y + brick.height + BALL_RADIUS);
  if (!x || !y) return null;

  const entry = Math.max(x.entry, y.entry);
  const exit = Math.min(x.exit, y.exit);
  if (entry < -EPSILON || entry > duration || entry > exit) return null;

  return {
    kind: "brick",
    index,
    time: entry,
    nx: x.entry >= y.entry - EPSILON ? -Math.sign(ball.vx) : 0,
    ny: y.entry >= x.entry - EPSILON ? -Math.sign(ball.vy) : 0,
  };
}

function scheduleContact(board) {
  const { ball, bricks } = board;
  let nearest = null;

  function consider(impact) {
    if (!impact || impact.time < -EPSILON) return;
    if (!nearest || impact.time < nearest.time - EPSILON) {
      nearest = { ...impact, time: Math.max(0, impact.time) };
    }
  }

  if (ball.vx < 0) {
    consider({ kind: "wall", time: (BALL_RADIUS - ball.x) / ball.vx, nx: 1, ny: 0 });
  } else if (ball.vx > 0) {
    consider({ kind: "wall", time: (WIDTH - BALL_RADIUS - ball.x) / ball.vx, nx: -1, ny: 0 });
  }

  if (ball.vy < 0) {
    consider({ kind: "wall", time: (BALL_RADIUS - ball.y) / ball.vy, nx: 0, ny: 1 });
  } else if (ball.vy > 0) {
    if (!board.passedPaddle) consider({ kind: "paddle", time: (PADDLE_PLANE - ball.y) / ball.vy });
    consider({ kind: "drain", time: (HEIGHT + BALL_RADIUS - ball.y) / ball.vy });
  }

  const limit = nearest?.time ?? Infinity;
  const targetX = ball.x + ball.vx * limit;
  const targetY = ball.y + ball.vy * limit;
  const left = Math.min(ball.x, targetX) - BALL_RADIUS - EPSILON;
  const right = Math.max(ball.x, targetX) + BALL_RADIUS + EPSILON;
  const top = Math.min(ball.y, targetY) - BALL_RADIUS - EPSILON;
  const bottom = Math.max(ball.y, targetY) + BALL_RADIUS + EPSILON;

  for (let index = 0; index < bricks.length; index += 1) {
    const brick = bricks[index];
    if (brick.x > right || brick.x + brick.width < left ||
        brick.y > bottom || brick.y + brick.height < top) continue;
    consider(brickImpact(ball, brick, index, nearest?.time ?? limit));
  }

  board.next = { ...nearest, x: ball.x, y: ball.y, elapsed: 0 };
}

function resolveContact(board, readPaddle) {
  const contact = board.next;
  const { ball } = board;
  if (board.level !== undefined) {
    // Add each complete contact once regardless of how many rendering ticks it spans.
    board.duration += contact.time;
    board.levelDuration += contact.time;
  }

  if (contact.kind === "drain") {
    if (!board.practice) board.lives -= 1;
    board.outcome = board.lives ? "ready" : "lost";
    return;
  }

  if (contact.kind === "paddle") {
    const x = readPaddle() / POSITION_SCALE;
    if (ball.x >= x - BALL_RADIUS && ball.x <= x + PADDLE_WIDTH + BALL_RADIUS) {
      const offset = (ball.x - x - PADDLE_WIDTH / 2) / (PADDLE_WIDTH / 2);
      const angle = Math.max(-1, Math.min(1, offset)) * MAX_PADDLE_ANGLE;
      const speed = Math.min(MAX_SPEED, Math.hypot(ball.vx, ball.vy) + 17);
      ball.vx = Math.sin(angle) * speed;
      ball.vy = -Math.cos(angle) * speed;
      ball.y -= SEPARATION;
    } else {
      board.passedPaddle = true;
    }
  } else {
    if (contact.nx) ball.vx *= -1;
    if (contact.ny) ball.vy *= -1;
    ball.x += contact.nx * SEPARATION;
    ball.y += contact.ny * SEPARATION;
  }

  if (contact.kind === "brick") {
    board.bricks.splice(contact.index, 1);
    board.score += POINTS_PER_BRICK;
    if (board.bricks.length === 0) {
      completeLevel(board);
      return;
    }
  }

  scheduleContact(board);
}

function completeLevel(board) {
  if (board.level === undefined) {
    board.outcome = "won";
    return;
  }

  const time = Math.max(0, 600 - 5 * Math.floor(board.levelDuration));
  const lives = 200 * board.lives;
  board.levelBonus = { time, lives };
  board.score += time + lives;
  board.outcome = board.level < LEVEL_COUNT ? "levelComplete" : "won";
}

function moveToElapsed(board, elapsed) {
  const contact = board.next;
  const delta = elapsed - contact.elapsed;
  contact.elapsed = elapsed;
  board.ball.x = contact.x + board.ball.vx * elapsed;
  board.ball.y = contact.y + board.ball.vy * elapsed;
  if (board.level === undefined) {
    // Preserve the original replay's accumulation for v1.
    board.duration += delta;
  }
  return delta;
}

export function advance(board, duration, readPaddle) {
  while (duration > 0 && board.outcome === "playing") {
    const contact = board.next;
    const travel = contact.time - contact.elapsed;
    const reachesContact = travel <= duration;
    duration -= moveToElapsed(board, reachesContact ? contact.time : contact.elapsed + duration);
    if (!reachesContact) return;

    board.contacts += 1;
    resolveContact(board, readPaddle);
  }
}

export function verifyReplay(serves, version = 1) {
  if (version !== 1 && version !== 2) return null;
  const limits = REPLAY_LIMITS[version];
  if (!Array.isArray(serves) || serves.length < 1 || serves.length > limits.serves) return null;
  let crossings = 0;
  for (const samples of serves) {
    if (!Array.isArray(samples) || samples.length < 1) return null;
    crossings += samples.length - 1;
    if (crossings > limits.crossings || !samples.every(validSample)) return null;
  }

  const board = createBoard(version);
  for (const samples of serves) {
    if (board.outcome === "levelComplete") nextLevel(board);
    if (board.outcome !== "ready") return null;
    launch(board, samples[0]);
    let index = 1;

    while (board.outcome === "playing") {
      if (board.contacts >= limits.contacts ||
          !Number.isFinite(board.next.time) ||
          board.duration + board.next.time > limits.seconds) return null;

      if (board.next.kind === "paddle" && index >= samples.length) return null;
      moveToElapsed(board, board.next.time);
      board.contacts += 1;
      resolveContact(board, () => samples[index++]);
    }

    if (index !== samples.length) return null;
  }

  if (board.outcome !== "won" && board.outcome !== "lost") return null;
  return { score: board.score, duration: board.duration, outcome: board.outcome };
}
