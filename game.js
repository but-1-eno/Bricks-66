"use strict";

(() => {
  const WIDTH = 800;
  const HEIGHT = 540;
  const PADDLE_WIDTH = 120;
  const PADDLE_HEIGHT = 13;
  const PADDLE_Y = HEIGHT - 34;
  const PADDLE_SPEED = 570;
  const BALL_RADIUS = 7;
  const START_SPEED = 340;
  const MAX_SPEED = 610;
  const MAX_PADDLE_ANGLE = 65 * Math.PI / 180;
  const STEP = 1 / 120;
  const EPSILON = 0.000001;
  const SEPARATION = 0.025;
  const STARTING_LIVES = 3;
  const POINTS_PER_BRICK = 100;
  const COUNTDOWN_DURATION = 3000;
  const WEB_PAGE = location.protocol === "https:" || location.protocol === "http:";
  const PALETTE = [
    ["#7db45c", "#b3d58a", "#537f3e"],
    ["#e5ba5b", "#f5d887", "#a77e39"],
    ["#df8a52", "#f3b682", "#a65a37"],
    ["#d37268", "#e99e8f", "#9a4a45"],
    ["#ad86af", "#d3abcb", "#7c5a81"],
    ["#71a5b6", "#a0c9d3", "#4e7886"],
  ];

  const canvas = document.querySelector("#field");
  const touchExtension = document.querySelector("#touch-extension");
  const portraitMode = window.matchMedia("(orientation: portrait)");
  const context = canvas.getContext("2d");
  const scoreOutput = document.querySelector("#score");
  const livesOutput = document.querySelector("#lives");
  const lifeLights = document.querySelectorAll(".life-lights i");
  const primaryButton = document.querySelector("#primary");
  const restartButton = document.querySelector("#restart");
  const menuButton = document.querySelector("#menu");
  const installPanel = document.querySelector("#install-panel");
  const installButton = document.querySelector("#install");
  const installHelp = document.querySelector("#install-help");
  const installAddress = document.querySelector("#install-address");
  const screenMessage = document.querySelector("#screen-message");
  const screenTitle = document.querySelector("#screen-title");
  const screenDetail = document.querySelector("#screen-detail");
  const announcement = document.querySelector("#announcement");

  if (!context) {
    screenTitle.textContent = "Canvas indisponível";
    screenDetail.textContent = "Abra o jogo em um navegador compatível com Canvas 2D.";
    primaryButton.disabled = true;
    restartButton.disabled = true;
    return;
  }

  const paddle = { x: 0 };
  const ball = { x: 0, y: 0, vx: 0, vy: 0 };
  const movementKeys = new Set();
  let activePointer = null;
  let bricks = [];
  let score = 0;
  let lives = STARTING_LIVES;
  let state = "menu";
  let pausedState = null;
  let countdownDeadline = 0;
  let countdownRemaining = 0;
  let countdownNumber = null;
  let serveDirection = 1;
  let lastFrame = null;
  let accumulated = 0;
  let surfaceWidth = 0;
  let surfaceHeight = 0;

  let installPrompt = null;
  let appInstalled = false;
  const standaloneMode = window.matchMedia("(display-mode: standalone)");

  function toggleInstallHelp(visible) {
    installHelp.hidden = !visible;
    installButton.setAttribute("aria-expanded", String(visible));
  }

  function refreshInstallPanel() {
    const isInstalled = appInstalled || standaloneMode.matches || navigator.standalone === true;
    if (isInstalled && document.activeElement === installButton) {
      primaryButton.focus({ preventScroll: true });
    }
    installPanel.hidden = isInstalled;
  }

  installAddress.hidden = WEB_PAGE && window.isSecureContext;
  refreshInstallPanel();
  standaloneMode.addEventListener?.("change", refreshInstallPanel);

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event;
  });

  window.addEventListener("appinstalled", () => {
    appInstalled = true;
    installPrompt = null;
    toggleInstallHelp(false);
    refreshInstallPanel();
  });

  installButton.addEventListener("click", async () => {
    if (state !== "menu" || installPanel.hidden) return;
    if (!installPrompt) {
      toggleInstallHelp(installHelp.hidden);
      return;
    }

    const prompt = installPrompt;
    installPrompt = null;
    toggleInstallHelp(false);
    try {
      await prompt.prompt();
    } catch {
      if (state === "menu" && !installPanel.hidden) toggleInstallHelp(true);
    }
  });

  function makeBricks() {
    const columns = 8;
    const margin = 40;
    const gap = 10;
    const height = 23;
    const width = (WIDTH - margin * 2 - gap * (columns - 1)) / columns;

    return PALETTE.flatMap((colors, row) => (
      Array.from({ length: columns }, (_, column) => ({
        x: margin + column * (width + gap),
        y: 52 + row * 32,
        width,
        height,
        colors,
      }))
    ));
  }

  function updateReadouts() {
    scoreOutput.textContent = String(score).padStart(4, "0");
    livesOutput.textContent = String(lives);
    lifeLights.forEach((light, index) => light.classList.toggle("spent", index >= lives));
  }

  function showState(nextState, title, detail, action) {
    const wasInGame = state !== "menu";
    state = nextState;
    if (!canMovePaddle()) releasePointer();
    const inGame = state !== "menu";
    if (inGame !== wasInGame) {
      document.body.classList.toggle("in-game", inGame);
      restartButton.hidden = !inGame;
      menuButton.hidden = !inGame;
      if (inGame) toggleInstallHelp(false);
    }
    screenMessage.hidden = nextState === "playing";
    screenMessage.classList.toggle("countdown", nextState === "countdown");
    screenTitle.textContent = title;
    screenDetail.textContent = detail;
    primaryButton.textContent = action;
    announcement.textContent = nextState === "countdown"
      ? countdownAnnouncement(title)
      : title ? `${title} ${detail}` : "Partida em andamento.";
  }

  function dockBall() {
    ball.x = paddle.x + PADDLE_WIDTH / 2;
    ball.y = PADDLE_Y - BALL_RADIUS - 2;
  }

  function setPaddle(x) {
    paddle.x = Math.max(0, Math.min(WIDTH - PADDLE_WIDTH, x));
    if (state === "ready" || state === "countdown") dockBall();
  }

  function placeBall() {
    movementKeys.clear();
    ball.vx = 0;
    ball.vy = 0;
    setPaddle((WIDTH - PADDLE_WIDTH) / 2);
    dockBall();
  }

  function resetBoard() {
    releasePointer();
    bricks = makeBricks();
    lives = STARTING_LIVES;
    score = 0;
    serveDirection = 1;
    pausedState = null;
    countdownDeadline = 0;
    countdownRemaining = 0;
    accumulated = 0;
    updateReadouts();
    placeBall();
  }

  function openMenu() {
    resetBoard();
    showState("menu", "Pronto para jogar?", "Quebre todos os blocos sem deixar a bola cair.", "Jogar");
  }

  function beginCountdown(remaining = COUNTDOWN_DURATION) {
    countdownDeadline = performance.now() + remaining;
    countdownNumber = Math.ceil(remaining / 1000);
    accumulated = 0;
    showState("countdown", String(countdownNumber), "", "Pausar");
  }

  function countdownAnnouncement(number) {
    return `Lançamento em ${number} ${Number(number) === 1 ? "segundo" : "segundos"}.`;
  }

  function newGame() {
    resetBoard();
    beginCountdown();
  }

  function serve() {
    const angle = 22 * Math.PI / 180;
    ball.vx = Math.sin(angle) * START_SPEED * serveDirection;
    ball.vy = -Math.cos(angle) * START_SPEED;
    serveDirection *= -1;
    accumulated = 0;
    showState("playing", "", "", "Pausar");
  }

  function pause() {
    if (state !== "playing" && state !== "countdown") return;
    pausedState = state;
    if (state === "countdown") countdownRemaining = Math.max(0, countdownDeadline - performance.now());
    movementKeys.clear();
    accumulated = 0;
    showState("paused", "Partida pausada", "Continue quando estiver pronto.", "Continuar");
  }

  function primaryAction() {
    switch (state) {
      case "menu":
      case "won":
      case "lost":
        newGame();
        break;
      case "ready":
        beginCountdown();
        break;
      case "countdown":
      case "playing":
        pause();
        break;
      case "paused":
        accumulated = 0;
        if (pausedState === "countdown") {
          if (countdownRemaining > 0) beginCountdown(countdownRemaining);
          else serve();
        } else {
          showState("playing", "", "", "Pausar");
        }
        pausedState = null;
        break;
    }
  }

  function loseLife() {
    lives -= 1;
    updateReadouts();
    if (lives > 0) {
      placeBall();
      const lifeText = lives === 1 ? "1 vida restante." : `${lives} vidas restantes.`;
      showState("ready", "Prepare o próximo lançamento", lifeText, "Lançar bola");
      return;
    }

    movementKeys.clear();
    showState("lost", "Fim de jogo", `${score} pontos. Tente limpar a matriz de novo.`, "Jogar de novo");
  }

  function strikeBrick(brickIndex) {
    bricks.splice(brickIndex, 1);
    score += POINTS_PER_BRICK;
    updateReadouts();
    if (bricks.length === 0) {
      movementKeys.clear();
      showState("won", "Matriz limpa!", `Todos os blocos destruídos. ${score} pontos.`, "Jogar de novo");
    }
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

  function brickImpact(brick, index, duration) {
    // A ray from the ball's center against each brick expanded by the ball radius.
    const x = collisionSpan(ball.x, ball.vx, brick.x - BALL_RADIUS, brick.x + brick.width + BALL_RADIUS);
    const y = collisionSpan(ball.y, ball.vy, brick.y - BALL_RADIUS, brick.y + brick.height + BALL_RADIUS);

    if (!x || !y) return null;

    const entry = Math.max(x.entry, y.entry);
    const exit = Math.min(x.exit, y.exit);
    if (entry < -EPSILON || entry > duration || entry > exit) return null;

    return {
      kind: "brick",
      index,
      time: Math.max(0, entry),
      nx: x.entry >= y.entry - EPSILON ? -Math.sign(ball.vx) : 0,
      ny: y.entry >= x.entry - EPSILON ? -Math.sign(ball.vy) : 0,
    };
  }

  function firstImpact(duration) {
    let nearest = null;

    function consider(impact) {
      if (!impact || impact.time < -EPSILON || impact.time > duration) return;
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
      const time = (PADDLE_Y - BALL_RADIUS - ball.y) / ball.vy;
      const impactX = ball.x + ball.vx * time;
      if (impactX >= paddle.x - BALL_RADIUS && impactX <= paddle.x + PADDLE_WIDTH + BALL_RADIUS) {
        consider({ kind: "paddle", time, nx: 0, ny: -1 });
      }

      consider({ kind: "drain", time: (HEIGHT + BALL_RADIUS - ball.y) / ball.vy });
    }

    bricks.forEach((brick, index) => consider(brickImpact(brick, index, duration)));
    return nearest;
  }

  function reboundFromPaddle() {
    const offset = (ball.x - paddle.x - PADDLE_WIDTH / 2) / (PADDLE_WIDTH / 2);
    const angle = Math.max(-1, Math.min(1, offset)) * MAX_PADDLE_ANGLE;
    const speed = Math.min(MAX_SPEED, Math.hypot(ball.vx, ball.vy) + 17);
    ball.vx = Math.sin(angle) * speed;
    ball.vy = -Math.cos(angle) * speed;
  }

  function moveBall(duration) {
    let remaining = duration;

    for (let contacts = 0; contacts < 6 && remaining > EPSILON; contacts += 1) {
      const impact = firstImpact(remaining);
      const travel = impact ? impact.time : remaining;
      ball.x += ball.vx * travel;
      ball.y += ball.vy * travel;
      remaining -= travel;
      if (!impact) return;

      if (impact.kind === "drain") {
        loseLife();
        return;
      }

      if (impact.kind === "paddle") {
        reboundFromPaddle();
      } else {
        if (impact.nx) ball.vx *= -1;
        if (impact.ny) ball.vy *= -1;
      }

      ball.x += impact.nx * SEPARATION;
      ball.y += impact.ny * SEPARATION;

      if (impact.kind === "brick") {
        strikeBrick(impact.index);
        if (state === "won") return;
      }
    }
  }

  function update(duration) {
    if (!canMovePaddle()) return;

    const left = movementKeys.has("ArrowLeft") || movementKeys.has("KeyA");
    const right = movementKeys.has("ArrowRight") || movementKeys.has("KeyD");
    if (left !== right) setPaddle(paddle.x + (right ? 1 : -1) * PADDLE_SPEED * duration);
    if (state === "playing") moveBall(duration);
  }

  function setSurfaceSize() {
    const density = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(surfaceWidth * density));
    const height = Math.max(1, Math.round(surfaceHeight * density));

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    context.setTransform(width / WIDTH, 0, 0, height / HEIGHT, 0, 0);
  }

  function draw() {
    context.fillStyle = "#242c25";
    context.fillRect(0, 0, WIDTH, HEIGHT);

    context.fillStyle = "#e5d9a90c";
    for (let x = 20; x < WIDTH; x += 20) context.fillRect(x, 0, 1, HEIGHT);
    for (let y = 20; y < HEIGHT; y += 20) context.fillRect(0, y, WIDTH, 1);

    context.strokeStyle = "#c4b98c3e";
    context.strokeRect(21.5, 27.5, WIDTH - 43, HEIGHT - 50);
    context.fillStyle = "#d4c49188";
    context.fillRect(19, 25, 5, 5);
    context.fillRect(WIDTH - 24, 25, 5, 5);

    for (const brick of bricks) {
      const { x, y, width, height, colors: [base, top, bottom] } = brick;
      context.fillStyle = "#161e19";
      context.fillRect(x + 2, y + 3, width, height);
      context.fillStyle = base;
      context.fillRect(x, y, width, height);
      context.fillStyle = top;
      context.fillRect(x + 1, y + 1, width - 2, 2);
      context.fillStyle = bottom;
      context.fillRect(x, y + height - 3, width, 3);
    }

    context.fillStyle = "#f0dbab";
    context.fillRect(paddle.x, PADDLE_Y, PADDLE_WIDTH, PADDLE_HEIGHT);
    context.fillStyle = "#9e855c";
    context.fillRect(paddle.x, PADDLE_Y + PADDLE_HEIGHT - 3, PADDLE_WIDTH, 3);
    context.fillStyle = "#625d43";
    context.fillRect(paddle.x + (PADDLE_WIDTH - 20) / 2, PADDLE_Y + 5, 20, 2);

    if (state === "lost") return;
    context.fillStyle = "#fff1cd";
    context.beginPath();
    context.arc(ball.x, ball.y, BALL_RADIUS, 0, Math.PI * 2);
    context.fill();
  }

  function frame(time) {
    setSurfaceSize();
    if (lastFrame !== null) accumulated += Math.min((time - lastFrame) / 1000, 0.05);
    lastFrame = time;

    while (accumulated >= STEP) {
      accumulated -= STEP;
      update(STEP);
    }

    if (state === "countdown") {
      const nextNumber = Math.ceil((countdownDeadline - time) / 1000);
      if (nextNumber <= 0) {
        serve();
      } else if (nextNumber !== countdownNumber) {
        countdownNumber = nextNumber;
        screenTitle.textContent = String(countdownNumber);
        announcement.textContent = countdownAnnouncement(countdownNumber);
      }
    }

    draw();
    requestAnimationFrame(frame);
  }

  function canMovePaddle() {
    return state === "ready" || state === "countdown" || state === "playing";
  }

  function moveWithPointer(event) {
    if (!canMovePaddle()) return;
    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0) return;
    const x = (event.clientX - bounds.left) * WIDTH / bounds.width;
    setPaddle(x - PADDLE_WIDTH / 2);
  }

  function startDrag(event) {
    if (!canMovePaddle() || activePointer) return;

    const target = event.currentTarget;
    if (target === touchExtension && (event.pointerType !== "touch" || !portraitMode.matches)) return;
    if (event.pointerType !== "mouse") {
      if (!event.isPrimary) return;
      target.setPointerCapture(event.pointerId);
      activePointer = { id: event.pointerId, target };
    }
    moveWithPointer(event);
  }

  function ownsPointer(event) {
    return activePointer?.id === event.pointerId && activePointer?.target === event.currentTarget;
  }

  function drag(event) {
    if (ownsPointer(event) || (!activePointer && event.currentTarget === canvas && event.pointerType === "mouse")) {
      moveWithPointer(event);
    }
  }

  function releasePointer() {
    const capture = activePointer;
    activePointer = null;
    if (capture?.target.hasPointerCapture(capture.id)) capture.target.releasePointerCapture(capture.id);
  }

  function endDrag(event) {
    if (ownsPointer(event)) releasePointer();
  }

  for (const target of [canvas, touchExtension]) {
    target.addEventListener("pointerdown", startDrag);
    target.addEventListener("pointermove", drag);
    target.addEventListener("pointerup", endDrag);
    target.addEventListener("pointercancel", endDrag);
    target.addEventListener("lostpointercapture", endDrag);
  }

  portraitMode.addEventListener?.("change", (event) => {
    if (!event.matches) releasePointer();
  });

  document.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;

    const { code } = event;
    if (["ArrowLeft", "ArrowRight", "KeyA", "KeyD"].includes(code)) {
      if (canMovePaddle()) {
        event.preventDefault();
        movementKeys.add(code);
      }
      return;
    }

    if (code === "Space" && !event.target.closest?.("button")) {
      event.preventDefault();
      if (!event.repeat) primaryAction();
    } else if (code === "Escape" && (state === "playing" || state === "countdown") && !event.repeat) {
      event.preventDefault();
      pause();
    }
  });

  document.addEventListener("keyup", (event) => movementKeys.delete(event.code));

  function suspend() {
    movementKeys.clear();
    releasePointer();
    pause();
  }

  window.addEventListener("blur", suspend);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) suspend();
  });
  primaryButton.addEventListener("click", primaryAction);
  restartButton.addEventListener("click", newGame);
  menuButton.addEventListener("click", () => {
    openMenu();
    primaryButton.focus({ preventScroll: true });
  });
  new ResizeObserver(([entry]) => {
    surfaceWidth = entry.contentRect.width;
    surfaceHeight = entry.contentRect.height;
  }).observe(canvas);

  const initialBounds = canvas.getBoundingClientRect();
  surfaceWidth = initialBounds.width;
  surfaceHeight = initialBounds.height;
  openMenu();
  requestAnimationFrame(frame);
})();

if ((location.protocol === "https:" || location.protocol === "http:") &&
    window.isSecureContext && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js", {
    scope: "./",
    updateViaCache: "none",
  }).catch((error) => console.warn("Não foi possível preparar o jogo para uso offline.", error));
}
