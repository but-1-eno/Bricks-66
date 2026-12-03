import {
  advance, BALL_RADIUS, CAMPAIGN_VERSION as PHYSICS_VERSION, COUNTDOWN_DURATION, createBoard,
  dockBall, HEIGHT, launch, LEVEL_COUNT, nextLevel, paddleSample, PADDLE_HEIGHT, PADDLE_WIDTH,
  PADDLE_Y, STEP, WIDTH,
} from "./engine.mjs";
import { createTelemetry, telemetryEndpoint, TELEMETRY_PREFERENCE } from "./telemetry-client.mjs";

(() => {
  const PADDLE_SPEED = 570;
  const API_BASE = "https://bricks-66.rafael-bueno-com.chatgpt.site/api/";
  const SESSION_KEY = "bricks66-player-token";
  const WEB_PAGE = location.protocol === "https:" || location.protocol === "http:";

  const canvas = document.querySelector("#field");
  const touchExtension = document.querySelector("#touch-extension");
  const portraitMode = window.matchMedia("(orientation: portrait)");
  const context = canvas.getContext("2d");
  const levelOutput = document.querySelector("#level");
  const scoreOutput = document.querySelector("#score");
  const livesLabel = document.querySelector("#lives-label");
  const livesOutput = document.querySelector("#lives");
  const lifeLightsGroup = document.querySelector("#life-lights");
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
  const nicknamePanel = document.querySelector("#nickname-panel");
  const nicknameForm = document.querySelector("#nickname-form");
  const nicknameInput = document.querySelector("#nickname");
  const nicknameSubmit = document.querySelector("#nickname-submit");
  const nicknameEdit = document.querySelector("#nickname-edit");
  const practiceEnter = document.querySelector("#practice-enter");
  const practiceExit = document.querySelector("#practice-exit");
  const identityRetry = document.querySelector("#identity-retry");
  const playerStatus = document.querySelector("#player-status");
  const ranking = document.querySelector("#ranking");
  const rankingList = document.querySelector("#ranking-list");
  const rankingStatus = document.querySelector("#ranking-status");
  const rankingRetry = document.querySelector("#ranking-retry");
  const menuRanking = document.querySelector("#menu-ranking");
  const menuRankingStatus = document.querySelector("#menu-ranking-status");
  const menuRankingList = document.querySelector("#menu-ranking-list");
  const menuRankingRetry = document.querySelector("#menu-ranking-retry");
  const metricsPanel = document.querySelector("#metrics-panel");
  const metricsOptIn = document.querySelector("#metrics-opt-in");
  const metricsEndpoint = telemetryEndpoint(
    document.querySelector('meta[name="bricks66-telemetry-endpoint"]')?.content,
    location.href,
    new URL(API_BASE).origin,
  );
  const telemetry = createTelemetry({ endpoint: metricsEndpoint });

  if (!context) {
    screenTitle.textContent = "Canvas indisponível";
    screenDetail.textContent = "Abra o jogo em um navegador compatível com Canvas 2D.";
    primaryButton.disabled = true;
    restartButton.disabled = true;
    return;
  }

  const paddle = { x: 0 };
  const movementKeys = new Set();
  let activePointer = null;
  let board = createBoard(PHYSICS_VERSION);
  let player = null;
  let playerToken = loadPlayerToken();
  let practice = false;
  let editingNickname = false;
  let identityLoading = false;
  let identityError = "";
  let savingNickname = false;
  let match = null;
  let starting = false;
  let state = "menu";
  let resultScoreDisplayed = false;
  let menuRankingRequest = 0;
  let pausedState = null;
  let countdownDeadline = 0;
  let countdownRemaining = 0;
  let countdownNumber = null;
  let lastFrame = null;
  let accumulated = 0;
  let surfaceWidth = 0;
  let surfaceHeight = 0;

  let installPrompt = null;
  let appInstalled = false;
  const standaloneMode = window.matchMedia("(display-mode: standalone)");

  if (metricsEndpoint) {
    let optedIn = false;
    try {
      optedIn = localStorage.getItem(TELEMETRY_PREFERENCE) === "yes";
    } catch {
      // A escolha continua editável durante esta visita.
    }
    metricsPanel.hidden = false;
    metricsOptIn.checked = optedIn;
    telemetry.setEnabled(optedIn);

    metricsOptIn.addEventListener("change", () => {
      telemetry.setEnabled(metricsOptIn.checked);
      try {
        if (metricsOptIn.checked) localStorage.setItem(TELEMETRY_PREFERENCE, "yes");
        else localStorage.removeItem(TELEMETRY_PREFERENCE);
      } catch {
        // Nenhuma observação é guardada para outra visita.
      }
    });
    window.addEventListener("storage", (event) => {
      if (event.key !== TELEMETRY_PREFERENCE && event.key !== null) return;
      metricsOptIn.checked = event.newValue === "yes";
      telemetry.setEnabled(metricsOptIn.checked);
    });
    window.addEventListener("pagehide", () => telemetry.setEnabled(false));
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) telemetry.setEnabled(metricsOptIn.checked);
    });
  }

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

  function loadPlayerToken() {
    try {
      return localStorage.getItem(SESSION_KEY);
    } catch {
      return null;
    }
  }

  function savePlayerToken(token) {
    playerToken = token;
    try {
      if (token) localStorage.setItem(SESSION_KEY, token);
      else localStorage.removeItem(SESSION_KEY);
    } catch {
      // A sessão continua válida enquanto esta página estiver aberta.
    }
  }

  async function api(path, body) {
    const headers = {};
    if (playerToken && path !== "leaderboard") headers.Authorization = `Bearer ${playerToken}`;
    const options = {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      headers,
      signal: AbortSignal.timeout?.(12000),
    };
    if (body !== undefined) {
      options.method = "POST";
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }

    const response = await fetch(new URL(path, API_BASE), options);
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.error || "Não foi possível acessar o ranking.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function refreshIdentity() {
    const canPlay = practice || Boolean(player);
    nicknameForm.hidden = practice || Boolean(player && !editingNickname);
    nicknameEdit.hidden = practice || !player;
    nicknameEdit.disabled = starting || savingNickname;
    nicknameEdit.setAttribute("aria-expanded", String(editingNickname));
    nicknameEdit.textContent = editingNickname ? "Cancelar" : "Trocar nick";
    nicknameSubmit.textContent = editingNickname ? "Salvar nick" : "Confirmar";
    practiceEnter.hidden = practice;
    practiceEnter.disabled = starting;
    practiceExit.hidden = !practice;
    identityRetry.hidden = practice || !identityError || identityLoading || savingNickname;
    primaryButton.disabled = !canPlay || starting || (!practice && savingNickname);
    if (state === "menu") {
      primaryButton.hidden = !canPlay;
      if (practice) playerStatus.textContent = "Modo treino. Vidas ilimitadas, sem ranking.";
      else if (identityLoading || savingNickname) playerStatus.textContent = "Verificando nickname…";
      else playerStatus.textContent = player ? `Jogando como ${player}.` : identityError;
    }
  }

  async function loadIdentity() {
    if (practice || identityLoading || savingNickname) return;
    identityLoading = true;
    identityError = "";
    refreshIdentity();
    try {
      player = (await api("player")).nickname;
      if (!player && playerToken) savePlayerToken(null);
    } catch {
      identityError = "Não foi possível conectar ao ranking. O modo treino funciona offline.";
    } finally {
      identityLoading = false;
      refreshIdentity();
    }
  }

  function enterPractice() {
    if (state !== "menu" || practice || starting) return;
    practice = true;
    editingNickname = false;
    nicknameInput.value = "";
    openMenu();
    primaryButton.focus({ preventScroll: true });
  }

  practiceEnter.addEventListener("click", enterPractice);

  nicknameEdit.addEventListener("click", () => {
    if (!player || practice || starting || savingNickname || state !== "menu") return;
    editingNickname = !editingNickname;
    nicknameInput.value = editingNickname ? player : "";
    refreshIdentity();
    if (editingNickname) nicknameInput.focus();
  });

  practiceExit.addEventListener("click", () => {
    if (!practice || state !== "menu") return;
    practice = false;
    openMenu();
    if (identityError) void loadIdentity();
    if (player) primaryButton.focus({ preventScroll: true });
    else nicknameInput.focus();
  });

  nicknameForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (practice || state !== "menu" || starting || savingNickname) return;
    const nickname = nicknameInput.value;
    if (nickname.normalize("NFKC").trim().toLowerCase() === "agenor") {
      enterPractice();
      return;
    }
    if (identityLoading || (!editingNickname && (player || playerToken))) {
      playerStatus.textContent = "Aguarda confirmar a sessão ou entra no treino.";
      return;
    }

    savingNickname = true;
    nicknameSubmit.disabled = true;
    refreshIdentity();
    let nicknameError = "";
    try {
      const path = editingNickname ? "player/nickname" : "players";
      const data = await api(path, { nickname });
      player = data.nickname;
      if (data.token) savePlayerToken(data.token);
      editingNickname = false;
      nicknameInput.value = "";
      identityError = "";
    } catch (error) {
      nicknameError = error.status ? error.message : "Sem conexão com o ranking. Tenta de novo.";
      if (error.status === 401) {
        player = null;
        editingNickname = false;
        savePlayerToken(null);
      }
    } finally {
      savingNickname = false;
      nicknameSubmit.disabled = false;
      refreshIdentity();
    }
    if (practice) return;
    if (nicknameError) {
      playerStatus.textContent = nicknameError;
      nicknameInput.focus();
    } else {
      void loadMenuLeaderboard();
      primaryButton.focus({ preventScroll: true });
    }
  });
  identityRetry.addEventListener("click", loadIdentity);

  function showLeaderboard(list, entries) {
    list.replaceChildren();
    for (const entry of entries) {
      const item = document.createElement("li");
      const name = document.createElement("span");
      const points = document.createElement("strong");
      name.textContent = entry.nickname;
      points.textContent = entry.score;
      item.append(name, points);
      list.append(item);
    }
  }

  async function loadMenuLeaderboard() {
    if (practice) return;
    const requestId = ++menuRankingRequest;
    menuRankingRetry.hidden = true;
    menuRankingStatus.textContent = "Carregando o ranking…";
    try {
      const { leaderboard } = await api("leaderboard");
      if (requestId !== menuRankingRequest || state !== "menu" || practice) return;
      showLeaderboard(menuRankingList, leaderboard);
      menuRankingStatus.textContent = leaderboard.length ? "" : "Ainda não há pontuações.";
    } catch {
      if (requestId !== menuRankingRequest || state !== "menu" || practice) return;
      menuRankingList.replaceChildren();
      menuRankingStatus.textContent = "Não foi possível carregar o ranking.";
      menuRankingRetry.hidden = false;
    }
  }

  menuRankingRetry.addEventListener("click", loadMenuLeaderboard);

  async function submitResult() {
    const finishedMatch = match;
    if (practice || !finishedMatch || finishedMatch.submitting) return;
    finishedMatch.submitting = true;
    rankingRetry.hidden = true;
    rankingStatus.textContent = "Atualizando o ranking…";

    try {
      const data = await api(`matches/${finishedMatch.id}/finish`, { serves: finishedMatch.serves });
      if (state === "menu") void loadMenuLeaderboard();
      if (match !== finishedMatch) return;
      showLeaderboard(rankingList, data.leaderboard);
      rankingStatus.textContent = data.leaderboard.length ? "" : "Ainda não há pontuações.";
    } catch (error) {
      if (match !== finishedMatch) return;
      rankingStatus.textContent = error.status ? error.message : "Não foi possível registrar a pontuação.";
      rankingRetry.hidden = Boolean(error.status && error.status < 429);
      try {
        const data = await api("leaderboard");
        if (match === finishedMatch) showLeaderboard(rankingList, data.leaderboard);
      } catch {
        // O botão permite tentar enviar novamente quando a conexão voltar.
      }
    } finally {
      finishedMatch.submitting = false;
    }
  }

  rankingRetry.addEventListener("click", submitResult);

  function updateReadouts() {
    levelOutput.textContent = `${board.level}/${LEVEL_COUNT}`;
    scoreOutput.textContent = String(board.score).padStart(4, "0");
    livesLabel.textContent = practice ? "Vidas · Treino" : "Vidas";
    livesOutput.textContent = practice ? "∞" : String(board.lives);
    lifeLightsGroup.hidden = practice;
    lifeLights.forEach((light, index) => light.classList.toggle("spent", index >= board.lives));
  }

  function showState(nextState, title, detail, action) {
    if (!practice) {
      if (nextState !== "playing") telemetry.stopPlay();
      if (nextState !== "lost" && nextState !== "won") telemetry.resultVisibility(false);
    }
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
    nicknamePanel.hidden = inGame;
    menuRanking.hidden = inGame || practice;
    const finished = nextState === "lost" || nextState === "won";
    resultScoreDisplayed = finished && !practice;
    ranking.hidden = !resultScoreDisplayed;
    document.body.classList.toggle("game-finished", finished);
    if (inGame) primaryButton.hidden = false;
    screenMessage.hidden = nextState === "playing";
    screenMessage.classList.toggle("countdown", nextState === "countdown");
    screenTitle.textContent = title;
    screenDetail.textContent = detail;
    primaryButton.textContent = action;
    announcement.textContent = nextState === "countdown"
      ? countdownAnnouncement(title)
      : title ? `${title} ${detail}` : "Partida em andamento.";
  }

  function setPaddle(x) {
    paddle.x = Math.max(0, Math.min(WIDTH - PADDLE_WIDTH, x));
    if (state === "ready" || state === "countdown") dockBall(board, paddle.x);
  }

  function placeBall() {
    movementKeys.clear();
    paddle.x = (WIDTH - PADDLE_WIDTH) / 2;
    dockBall(board, paddle.x);
  }

  function resetBoard() {
    releasePointer();
    board = createBoard(PHYSICS_VERSION, { practice });
    pausedState = null;
    countdownDeadline = 0;
    countdownRemaining = 0;
    accumulated = 0;
    updateReadouts();
    placeBall();
  }

  function openMenu() {
    match = null;
    if (!practice) telemetry.discardMatch();
    resetBoard();
    showState("menu", "Pronto para jogar?", "Quebre os blocos das cinco fases.", "Jogar");
    refreshIdentity();
    void loadMenuLeaderboard();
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

  async function newGame(resultAction) {
    if (practice) {
      resetBoard();
      beginCountdown();
      return;
    }
    if (!player || starting || savingNickname) return;
    if (resultAction) recordResultAction(resultAction);
    starting = true;
    editingNickname = false;
    refreshIdentity();
    playerStatus.textContent = "Preparando a partida…";
    restartButton.disabled = true;
    menuButton.disabled = true;

    try {
      const data = await api("matches", { version: PHYSICS_VERSION });
      if (state !== "menu" && state !== "won" && state !== "lost") {
        telemetry.finish("abandoned");
      }
      match = { id: data.id, serves: [] };
      resetBoard();
      rankingList.replaceChildren();
      beginCountdown();
      telemetry.startMatch();
    } catch (error) {
      const message = error.status ? error.message : "Não foi possível iniciar a partida. Tenta de novo.";
      playerStatus.textContent = message;
      if (state !== "menu") {
        if (resultScoreDisplayed) telemetry.resultVisibility(false);
        resultScoreDisplayed = false;
        screenDetail.textContent = message;
        announcement.textContent = message;
      }
      if (error.status === 401) {
        player = null;
        openMenu();
        await loadIdentity();
      }
    } finally {
      starting = false;
      primaryButton.disabled = !player;
      practiceEnter.disabled = false;
      nicknameEdit.disabled = false;
      restartButton.disabled = false;
      menuButton.disabled = false;
    }
  }

  function serve() {
    const sample = paddleSample(paddle.x);
    if (match) match.serves.push([sample]);
    launch(board, sample);
    accumulated = 0;
    showState("playing", "", "", "Pausar");
    if (!practice && !document.hidden && document.hasFocus()) telemetry.play();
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
        newGame();
        break;
      case "won":
      case "lost":
        newGame("replay");
        break;
      case "ready":
        beginCountdown();
        break;
      case "levelComplete":
        nextLevel(board);
        placeBall();
        updateReadouts();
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
          if (!practice && !document.hidden && document.hasFocus()) telemetry.play();
        }
        pausedState = null;
        break;
    }
  }

  function levelBonusText() {
    const { time, lives } = board.levelBonus;
    return `Bônus: +${time} por tempo e +${lives} por vidas.`;
  }

  function update(duration) {
    if (!canMovePaddle()) return;

    const left = movementKeys.has("ArrowLeft") || movementKeys.has("KeyA");
    const right = movementKeys.has("ArrowRight") || movementKeys.has("KeyD");
    if (left !== right) setPaddle(paddle.x + (right ? 1 : -1) * PADDLE_SPEED * duration);
    if (state !== "playing") return;

    const oldScore = board.score;
    advance(board, duration, () => {
      const sample = paddleSample(paddle.x);
      if (match) match.serves.at(-1).push(sample);
      return sample;
    });
    if (board.score !== oldScore || board.outcome !== "playing") updateReadouts();

    if (board.outcome === "ready") {
      placeBall();
      const remaining = board.lives === 1 ? "1 vida restante." : `${board.lives} vidas restantes.`;
      const lifeText = practice ? "Modo treino. Vidas ilimitadas." : remaining;
      showState("ready", "Prepare o próximo lançamento", lifeText, "Lançar bola");
    } else if (board.outcome === "levelComplete") {
      movementKeys.clear();
      showState("levelComplete", `Fase ${board.level} concluída!`, levelBonusText(), "Próxima fase");
    } else if (board.outcome === "lost" || board.outcome === "won") {
      movementKeys.clear();
      const won = board.outcome === "won";
      const title = won ? "Cinco fases concluídas!" : "Fim de jogo";
      const result = `${board.score} pontos.`;
      if (!practice) telemetry.finish(board.outcome, board.score);
      showState(board.outcome, title, won ? `${result} ${levelBonusText()}` : result, "Jogar de novo");
      if (!practice) void submitResult();
    }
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

    for (const brick of board.bricks) {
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
    context.arc(board.ball.x, board.ball.y, BALL_RADIUS, 0, Math.PI * 2);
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
    updateResultVisibility();
    requestAnimationFrame(frame);
  }

  function resultVisibility() {
    const foreground = !document.hidden && document.hasFocus();
    const bounds = screenDetail.getBoundingClientRect();
    const inViewport = bounds.width > 0 && bounds.height > 0 &&
      bounds.bottom > 0 && bounds.right > 0 &&
      bounds.top < window.innerHeight && bounds.left < window.innerWidth;
    return { visible: resultScoreDisplayed && foreground && inViewport, hidden: !foreground };
  }

  function updateResultVisibility() {
    if (practice || !telemetry.pendingResult()) return;
    const { visible, hidden } = resultVisibility();
    telemetry.resultVisibility(visible, hidden);
  }

  function recordResultAction(action) {
    if (practice || !telemetry.pendingResult()) return;
    const { visible, hidden } = resultVisibility();
    if (visible) telemetry.resultAction(action);
    else telemetry.resultVisibility(false, hidden);
  }

  function canMovePaddle() {
    return state === "ready" || state === "countdown" || state === "playing";
  }

  function moveWithPointer(event) {
    if (!canMovePaddle()) return;
    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0) return;
    const x = (event.clientX - bounds.left) * WIDTH / bounds.width;
    const previousX = paddle.x;
    if (ownsPointer(event)) {
      const delta = x - activePointer.lastX;
      activePointer.lastX = x;
      setPaddle(paddle.x + delta);
    } else {
      setPaddle(x - PADDLE_WIDTH / 2);
    }
    if (!practice && event.isTrusted && state === "playing" && paddle.x !== previousX) telemetry.firstCommand();
  }

  function startDrag(event) {
    if (!canMovePaddle() || activePointer) return;

    const target = event.currentTarget;
    if (target === touchExtension && (event.pointerType !== "touch" || !portraitMode.matches)) return;
    if (event.pointerType !== "mouse") {
      if (!event.isPrimary) return;
      const bounds = canvas.getBoundingClientRect();
      if (bounds.width <= 0) return;
      target.setPointerCapture(event.pointerId);
      activePointer = {
        id: event.pointerId,
        target,
        lastX: (event.clientX - bounds.left) * WIDTH / bounds.width,
      };
      return;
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
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing ||
        event.target.closest?.("input")) return;

    const { code } = event;
    if (["ArrowLeft", "ArrowRight", "KeyA", "KeyD"].includes(code)) {
      if (canMovePaddle()) {
        event.preventDefault();
        if (!practice && event.isTrusted && state === "playing" && !event.repeat && !movementKeys.has(code)) {
          telemetry.firstCommand();
        }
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
    if (!practice) telemetry.resultVisibility(false, true);
    pause();
  }

  window.addEventListener("blur", suspend);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) suspend();
  });
  primaryButton.addEventListener("click", primaryAction);
  restartButton.addEventListener("click", () => newGame("restart"));
  menuButton.addEventListener("click", () => {
    if (!practice) {
      recordResultAction("menu");
      telemetry.resultVisibility(false);
      if (state !== "menu" && state !== "won" && state !== "lost") telemetry.finish("abandoned");
    }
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
  void loadIdentity();
  requestAnimationFrame(frame);
})();

if ((location.protocol === "https:" || location.protocol === "http:") &&
    window.isSecureContext && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js", {
    scope: "./",
    updateViaCache: "none",
  }).catch((error) => console.warn("Não foi possível preparar o jogo para uso offline.", error));
}
