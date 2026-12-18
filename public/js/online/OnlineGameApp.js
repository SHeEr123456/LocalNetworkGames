/**
 * OnlineGameApp：联网对战的“壳”
 * - 负责 WebSocket 连接、房间创建/加入、聊天、通用 UI
 * - 根据房间的 gameType 选择具体游戏实现（象棋/坦克/飞行棋）
 */

import { ChessGameClient } from "../games/chess/ChessGameClient.js";
import { TankGameClient } from "../games/tank/TankGameClient.js";
import { FlyingGameClient } from "../games/flying/FlyingGameClient.js";
import { MonopolyGameClient } from "../games/monopoly/MonopolyGameClient.js";
import { MahjongGameClient } from "../games/mahjong/MahjongGameClient.js";
import { showToast } from "../core/toast.js";
import { sfx } from "../core/sfx.js";

/** 游戏类型 → 中文名（大厅、房间栏、房间列表共用） */
const GAME_LABELS = {
  chess: "中国象棋",
  tank: "坦克大战",
  flying: "飞行棋",
  monopoly: "大富翁 · 厦门",
  mahjong: "麻将",
};

export class OnlineGameApp {
  constructor({ el }) {
    this.el = el;

    /** @type {WebSocket|null} */
    this.socket = null;
    this.clientId = null;

    this.roomId = null;
    this.playerColor = null; // chess: red/black, tank: red/blue
    this.gameType = "chess";

    // 服务端下发的权威状态（不同 gameType 结构不同）
    this.gameState = null;

    // 当前游戏实例
    this.game = null;

    // 连接与自动重连
    this.serverUrl = "";
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.manualClose = false;
    this.pendingRoom = null;

    // 通用设置
    this.soundEnabled = true;
  }

  init() {
    // 绑定 UI 事件（替代旧版 inline onclick，避免全局污染）
    this.el.connectBtn.addEventListener("click", () => this.connectFromInput());
    this.el.createRoomBtn.addEventListener("click", () => this.createRoom());
    this.el.refreshRoomBtn.addEventListener("click", () => this.refreshRoomList());
    this.el.sendChatBtn.addEventListener("click", () => this.sendChatFromInput());
    this.el.chatInput.addEventListener("keypress", (e) => {
      if (e.key === "Enter") this.sendChatFromInput();
    });
    this.el.restartBtn.addEventListener("click", () => this.restartGame());
    this.el.surrenderBtn.addEventListener("click", () => this.surrender());
    this.el.toggleSoundBtn.addEventListener("click", () => this.toggleSound());

    if (this.el.rollDiceBtn) {
      this.el.rollDiceBtn.addEventListener("click", () => this.rollDice());
    }

    // 大厅：游戏卡片与侧栏导航共用一套选择逻辑，结果写入隐藏的 gameSelect
    this.el.gameGrid?.addEventListener("click", (e) => {
      const card = e.target.closest("[data-game]");
      if (card) this.selectGame(card.dataset.game);
    });
    this.el.gameNav?.addEventListener("click", (e) => {
      const item = e.target.closest("[data-game]");
      if (item) this.selectGame(item.dataset.game, true);
    });
    this.el.quickCreateBtn?.addEventListener("click", () => this.createRoom());
    this.el.monoFriends.addEventListener("click", () => this.createRoom());
    this.el.monoSolo.addEventListener("click", () => this.createRoom(true));
    this.el.monoLimit.addEventListener("change", () => this.describeMonopolyMode());
    this.el.backBtn?.addEventListener("click", () => {
      if (this.game?.confirmLeave) this.game.confirmLeave();
      else this.leaveToLobby();
    });
    this.el.gameSelect?.addEventListener("change", () => this.syncGameSelection());

    // 房间列表用事件委托，避免每次渲染重复绑定
    this.el.roomList?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-join]");
      if (btn && !btn.disabled) this.joinRoom(btn.dataset.join);
    });

    this.syncGameSelection();
    this.loadMahjongCatalog();
    this.updateStatus("等待连接服务器...", "info");
  }

  async loadMahjongCatalog() {
    try {
      const res = await fetch("/data/mahjong-rules.json");
      if (!res.ok) return;
      this.mjCatalog = await res.json();
      this.renderMahjongSetup();
    } catch (e) {
      /* 目录没载入时仍可按服务端默认规则开房 */
    }
  }

  /** 选择游戏类型（卡片 / 侧栏导航都会调用） */
  selectGame(gameType, silent = false) {
    if (!gameType || !this.el.gameSelect) return;
    this.el.gameSelect.value = gameType;
    this.syncGameSelection();
    if (gameType === "monopoly") {
      this.el.monopolySetup.scrollIntoView({ block: "nearest" });
      this.updateStatus("已选择大富翁，可直接开房或和电脑玩", "info");
      return;
    }
    if (!silent) {
      this.updateStatus(`已选择「${GAME_LABELS[gameType] || gameType}」，点击「创建新房间」开局`, "info");
    }
  }

  /** 让卡片与侧栏导航的高亮状态跟随 gameSelect */
  syncGameSelection() {
    const current = this.el.gameSelect?.value;
    this.el.gameGrid?.querySelectorAll("[data-game]").forEach((el) => {
      el.classList.toggle("active", el.dataset.game === current);
    });
    this.el.gameNav?.querySelectorAll("[data-game]").forEach((el) => {
      el.classList.toggle("active", el.dataset.game === current);
    });
    const mono = current === "monopoly";
    this.el.monopolySetup.hidden = !mono;
    // 复用人数选择，手机也能在同一处配好人数、赛制和时钟。
    if (mono) {
      this.el.monoSeats.append(this.el.playerCountSelect);
      this.describeMonopolyMode();
    } else if (this.el.monoSeats.contains(this.el.playerCountSelect)) {
      this.el.mahjongSetup.before(this.el.playerCountSelect);
    }
    this.renderMahjongSetup();
  }

  describeMonopolyMode() {
    const limit = Number(this.el.monoLimit.value);
    this.el.monoModeHint.textContent = limit
      ? `${limit} 轮后比净资产，每 ${limit === 12 ? 4 : 6} 轮选增益`
      : "不限轮次，最后一位没有破产的玩家获胜";
  }

  renderMahjongSetup() {
    const box = this.el.mahjongSetup;
    if (!box) return;
    const on = this.el.gameSelect?.value === "mahjong";
    box.hidden = !on;
    if (this.el.playerCountSelect) {
      this.el.playerCountSelect.disabled = on;
      if (on) this.el.playerCountSelect.value = "4";
    }
    if (!on || !this.mjCatalog || this._mjReady) return;
    const select = this.el.mjVariant;
    select.innerHTML = "";
    for (const [id, variant] of Object.entries(this.mjCatalog.variants)) {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = variant.name;
      select.append(opt);
    }
    select.addEventListener("change", () => this.renderMahjongOptions());
    this._mjReady = true;
    this.renderMahjongOptions();
  }

  renderMahjongOptions() {
    const id = this.el.mjVariant?.value || "quanzhou";
    const variant = this.mjCatalog?.variants?.[id];
    if (!variant || !this.el.mjOptions) return;
    if (this.el.mjNote) this.el.mjNote.textContent = variant.note || "";
    const common = this.el.mjCommon;
    common.innerHTML = "";
    if (variant.round !== "riichi") {
      common.append(this.mjField("局数", this.mjSelect("hands", [
        { value: "4", label: "4 局" },
        { value: "8", label: "8 局" },
        { value: "16", label: "16 局" },
      ], "8")));
      common.append(this.mjCheck("renchanCounts", "连庄也算一局", true));
    }
    const options = this.el.mjOptions;
    options.innerHTML = "";
    for (const spec of variant.options || []) {
      if (spec.type === "bool") options.append(this.mjCheck(spec.key, spec.label, !!spec.default, spec.help));
      else options.append(this.mjField(spec.label, this.mjSelect(spec.key, spec.choices, spec.default)));
    }
  }

  mjField(label, control) {
    const wrap = document.createElement("label");
    wrap.className = "mj-field";
    const span = document.createElement("span");
    span.textContent = label;
    wrap.append(span, control);
    return wrap;
  }

  mjSelect(key, choices, value) {
    const select = document.createElement("select");
    select.className = "select";
    select.dataset.mj = key;
    for (const choice of choices || []) {
      const opt = document.createElement("option");
      opt.value = String(choice.value);
      opt.textContent = choice.label;
      if (String(choice.value) === String(value)) opt.selected = true;
      select.append(opt);
    }
    return select;
  }

  mjCheck(key, label, checked, help) {
    const wrap = document.createElement("label");
    wrap.className = "mj-check";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.mj = key;
    input.checked = !!checked;
    const span = document.createElement("span");
    span.textContent = help ? `${label}（${help}）` : label;
    wrap.append(input, span);
    return wrap;
  }

  readMahjongOptions() {
    const options = {};
    let hands = 8;
    let renchanCounts = true;
    const root = this.el.mahjongSetup;
    if (!root) return { variant: "quanzhou", hands, renchanCounts, options };
    root.querySelectorAll("[data-mj]").forEach((node) => {
      const key = node.dataset.mj;
      if (key === "hands") hands = Number(node.value);
      else if (key === "renchanCounts") renchanCounts = node.checked;
      else if (node.type === "checkbox") options[key] = node.checked;
      else options[key] = node.value;
    });
    return {
      variant: this.el.mjVariant?.value || "quanzhou",
      hands,
      renchanCounts,
      options,
    };
  }

  shortRoomId(id) {
    return String(id || "").replace(/^room_/, "");
  }

  /** 主动离开房间并回到大厅（服务端会清理权威状态） */
  leaveToLobby() {
    this.send({ type: "leave_room" });
    this.resetToLobby();
    this.updateStatus("已返回大厅", "info");
  }

  connectFromInput() {
    let address = this.el.serverAddress.value.trim();
    // 兜底：跟随当前页面地址（含端口），避免把端口写死
    if (!address) address = window.location.host || "localhost:3000";
    address = address.replace(/^https?:\/\//, "");
    this.connect(address);
  }

  /**
   * 稳定的玩家标识：同一标签页内刷新页面会保留，新标签页则是新玩家。
   * 服务端用它认出"重连的仍是同一个人"，避免刷新后变成第二个占着回合位的自己。
   */
  playerUid() {
    const KEY = "lng_player_uid";
    try {
      let uid = sessionStorage.getItem(KEY);
      if (!uid || !/^[a-z0-9]{6,40}$/i.test(uid)) {
        uid = (Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)).toLowerCase();
        sessionStorage.setItem(KEY, uid);
      }
      return uid;
    } catch (e) {
      return "";
    }
  }

  connect(address) {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    // 同一页面只保留一条连接：先关掉旧的，避免同一个人留下两条连接互相打架
    if (this.socket) {
      const old = this.socket;
      this.socket = null;
      try {
        old.close();
      } catch (e) {
        /* 忽略 */
      }
    }

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const uid = this.playerUid();

    this.serverUrl = address;
    this.manualClose = false;

    const wsUrl = `${protocol}//${address}/${uid ? `?uid=${encodeURIComponent(uid)}` : ""}`;
    const socket = new WebSocket(wsUrl);
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.updateStatus("已连接到服务器", "success");
      this.el.roomListContainer.style.display = "block";
    };

    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      try {
        const data = JSON.parse(event.data);
        this.handleServerMessage(data);
      } catch (e) {
        console.error("消息解析失败:", e);
      }
    };

    socket.onclose = () => {
      // 已被新连接替换：忽略旧连接的关闭事件
      if (this.socket !== socket) return;
      this.pendingRoom = null;
      if (this.gameType === "monopoly" && this.roomId) {
        this.el.roomStateTag.textContent = "重连中";
        this.el.roomStateTag.className = "tag tag-wait";
        this.game?.onConnectionLost?.();
      }

      if (this.manualClose) {
        this.updateStatus("连接已断开", "error");
        this.resetToLobby();
        return;
      }
      // 同一身份自动重连，服务端会把我接回原来的房间
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      if (this.socket !== socket) return;
      this.updateStatus("连接错误，请检查服务器地址", "error");
    };
  }

  /** 断线自动重连（指数退避，最多 6 次） */
  scheduleReconnect() {
    if (this.reconnectTimer) return;
    if ((this.reconnectAttempts || 0) >= 6) {
      this.updateStatus("连接已断开，请点击「连接」重新加入", "error");
      this.resetToLobby();
      return;
    }
    this.reconnectAttempts = (this.reconnectAttempts || 0) + 1;
    const delay = Math.min(1000 * this.reconnectAttempts, 5000);

    this.updateStatus(`连接中断，${Math.round(delay / 1000)} 秒后自动重连…`, "info");

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(this.serverUrl || window.location.host);
    }, delay);
  }

  /** 主动断开（返回大厅 / 手动重连前调用），不触发自动重连 */
  disconnect() {
    this.manualClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.close();
      } catch (e) {
        /* 忽略 */
      }
      this.socket = null;
    }
  }

  send(msg) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(msg));
    return true;
  }

  handleServerMessage(data) {
    switch (data.type) {
      case "welcome":
        this.clientId = data.clientId;
        this.reconnectAttempts = 0;
        this.updateStatus(`已连接，客户端ID: ${this.clientId}`, "success");
        if (!data.resumed) {
          if (this.roomId && this.gameType === "monopoly") {
            // 断线超过服务端保留时间，不要在已失效的桌面上继续发动作。
            this.resetToLobby();
            showToast("原座位已释放，请从大厅重新加入", "warn");
          }
          this.send(this.pendingRoom || { type: "get_rooms" });
        }
        this.pendingRoom = null;
        break;

      case "room_created":
      case "room_joined":
        if (this.roomId !== data.roomId) this.el.chatMessages.replaceChildren();
        this.roomId = data.roomId;
        this.playerColor = data.color;
        this.gameType = data.gameType || "chess";
        this.gameState = data.gameState;

        this.enterGame();
        this.addChatMessage("系统", data.message || "进入房间", true);
        break;

      case "room_list":
        this.renderRoomList(data.rooms || []);
        break;

      case "player_joined":
        this.addChatMessage("系统", data.message || `玩家 ${data.clientId} 已加入房间`, true);
        break;

      case "player_left":
        this.addChatMessage("系统", data.message || `玩家 ${data.clientId} 已离开房间`, true);
        break;

      case "player_offline":
        this.addChatMessage("系统", data.message || "对手掉线了，正在等待重连…", true);
        this.game?.onPresence?.(data.clientId, false);
        this.updateStatus("对手掉线，等待重连…", "info");
        break;

      case "player_online":
        this.addChatMessage("系统", data.message || "对手已重新连接", true);
        this.game?.onPresence?.(data.clientId, true);
        this.updateStatus("对手已重新连接", "success");
        break;

      case "chat":
        // 服务端会广播给所有人，前端过滤“自己”以避免重复显示
        if (data.clientId !== this.clientId) {
          const who = this.gameType === "monopoly" && this.gameState?.players?.[data.clientId]?.name;
          this.addChatMessage(who || "对手", data.message, false);
          this.game?.onChat?.();
        }
        break;

      case "move":
        // chess 专用
        if (this.game && this.gameType === "chess") this.game.onServerMove(data);
        break;

      case "tank_state":
        // tank 专用（权威状态帧）
        if (this.game && this.gameType === "tank") this.game.onTankState(data);
        break;

      case "flying_state":
        // 飞行棋：同步完整状态
        if (this.game && this.gameType === "flying") {
          this.gameState = data.state || data.gameState || null;
          if (this.gameState) {
            this.game.onFlyingState(this.gameState);
            this.updatePlayerInfo();
          }
        }
        break;

      case "monopoly_state":
        // 大富翁：服务端每次动作后广播整份权威状态
        if (this.game && this.gameType === "monopoly" && data.state) {
          this.gameState = data.state;
          this.game.onMonopolyState(data.state);
          this.updateRoomTag();
        }
        break;

      case "mahjong_state":
        if (this.game && this.gameType === "mahjong" && data.state) {
          this.gameState = data.state;
          this.game.onMahjongState(data.state);
          this.updatePlayerInfo();
          this.updateRoomTag();
        }
        break;

      case "mahjong_emote":
        if (this.game && this.gameType === "mahjong") this.game.onEmote?.(data);
        break;

      case "game_restarted":
        this.gameState = data.gameState;
        if (this.gameType === "monopoly" && this.gameState?.players?.[this.clientId]) {
          this.playerColor = this.gameState.players[this.clientId].color;
          this.updatePlayerInfo();
          this.updateRoomTag();
        }
        if (this.game) this.game.onGameRestarted(data);
        this.clearMoveHistory();
        this.addChatMessage("系统", data.message || "游戏已重新开始", true);
        break;

      case "game_over":
        // 服务端宣布对局结束（认输等）
        if (this.gameState) {
          this.gameState.gameOver = true;
          this.gameState.winner = data.winner || null;
        }
        if (this.game) this.game.onGameOver?.(data);
        this.updatePlayerInfo();
        break;

      case "error":
        // 不再用 alert 打断操作：所有拒绝都走提示条，并把原因回传给当前游戏
        showToast(data.message || "操作未生效", "error");
        if (this.game?.onServerError) this.game.onServerError(data.message, data.action);
        else this.updateStatus(data.message || "操作未生效", "error");
        break;
    }
  }

  enterGame() {
    // 视图切换：大厅 → 房间（侧栏保留，作为连接信息与全局状态区）
    if (this.el.lobbyView) this.el.lobbyView.style.display = "none";
    this.el.gameContainer.style.display = "flex";
    if (this.el.createRoomSection) this.el.createRoomSection.style.display = "none";
    if (this.el.gameSelectSection) this.el.gameSelectSection.style.display = "none";

    // 创建/切换游戏实例
    if (this.game) this.game.destroy?.();

    // 先隐藏所有棋盘容器
    this.el.chessboard.style.display = "none";
    this.el.tankContainer.style.display = "none";
    if (this.el.flyingContainer) this.el.flyingContainer.style.display = "none";
    if (this.el.monopolyContainer) this.el.monopolyContainer.style.display = "none";
    if (this.el.mahjongContainer) this.el.mahjongContainer.style.display = "none";

    // 掷骰按钮：仅飞行棋使用（大富翁的骰子在自身操作区内）
    if (this.el.rollDiceBtn) {
      this.el.rollDiceBtn.style.display = this.gameType === "flying" ? "inline-block" : "none";
    }

    this.applyGameLayout();

    if (this.el.roomGameName) {
      const variant = this.gameType === "mahjong" ? this.gameState?.variantName : "";
      this.el.roomGameName.textContent = variant || GAME_LABELS[this.gameType] || this.gameType;
    }

    if (this.gameType === "tank") {
      this.el.tankContainer.style.display = "block";
      this.game = new TankGameClient({
        app: this,
        canvas: this.el.tankCanvas,
        touchPadEl: this.el.tankTouchPad,
      });
    } else if (this.gameType === "flying") {
      if (this.el.flyingContainer) this.el.flyingContainer.style.display = "block";
      this.game = new FlyingGameClient({
        app: this,
        canvas: this.el.flyingCanvas,
      });
    } else if (this.gameType === "mahjong") {
      if (this.el.mahjongContainer) this.el.mahjongContainer.style.display = "flex";
      this.game = new MahjongGameClient({
        app: this,
        root: this.el.mahjongContainer,
      });
    } else if (this.gameType === "monopoly") {
      if (this.el.monopolyContainer) this.el.monopolyContainer.style.display = "flex";
      this.game = new MonopolyGameClient({ app: this, root: this.el.gameContainer });
      window.scrollTo(0, 0);
    } else {
      this.el.chessboard.style.display = "block";
      this.game = new ChessGameClient({
        app: this,
        boardEl: this.el.chessboard,
        moveHistoryEl: this.el.moveHistory,
      });
    }

    this.updatePlayerInfo();
    this.updateRoomTag();
    this.game.initWithState(this.gameState);

    // 标记"正在对局中"，页面被刷新后可以自动重连回到牌桌
    try {
      sessionStorage.setItem("lng_in_room", "1");
    } catch (e) {
      /* 忽略隐私模式报错 */
    }
  }

  /** 切换游戏布局；只有大富翁使用全宽牌桌。 */
  applyGameLayout() {
    const isMono = this.gameType === "monopoly";
    const isMj = this.gameType === "mahjong";
    document.body.classList.toggle("mono-room", isMono);
    if (this.el.historyPanel) this.el.historyPanel.style.display = isMono || isMj ? "none" : "";
    this.el.roomGrid?.classList.toggle("mode-monopoly", isMono);
    this.el.roomGrid?.classList.toggle("mode-mahjong", isMj);
    document.body.classList.add("room-mode");
  }

  resetGameLayout() {
    document.body.classList.remove("mono-room");
    if (this.el.historyPanel) this.el.historyPanel.style.display = "";
    this.el.roomGrid?.classList.remove("mode-monopoly");
    this.el.roomGrid?.classList.remove("mode-mahjong");
    document.body.classList.remove("room-mode");
  }

  /** 房间栏状态标签：已结束 / 等待中 / 对局中 */
  updateRoomTag() {
    const el = this.el.roomStateTag;
    if (!el) return;
    const s = this.gameState;
    if (!s) {
      el.textContent = "等待中";
      el.className = "tag tag-wait";
      return;
    }
    if (s.gameOver) {
      el.textContent = "已结束";
      el.className = "tag tag-over";
    } else if (s.gameStarted === false) {
      el.textContent = "等待中";
      el.className = "tag tag-wait";
    } else {
      el.textContent = "对局中";
      el.className = "tag tag-live";
    }
  }

  resetToLobby() {
    this.roomId = null;
    this.playerColor = null;
    this.gameState = null;
    try {
      sessionStorage.removeItem("lng_in_room");
    } catch (e) {
      /* 忽略隐私模式报错 */
    }
    if (this.game) this.game.destroy?.();
    this.game = null;

    // 返回大厅视图（侧栏常驻，恢复其中的创建房间区块）
    if (this.el.lobbyView) this.el.lobbyView.style.display = "block";
    this.el.gameContainer.style.display = "none";
    this.el.roomListContainer.style.display = "none";
    if (this.el.createRoomSection) this.el.createRoomSection.style.display = "";
    if (this.el.gameSelectSection) this.el.gameSelectSection.style.display = "";

    if (this.el.rollDiceBtn) this.el.rollDiceBtn.style.display = "none";
    if (this.el.flyingContainer) this.el.flyingContainer.style.display = "none";
    if (this.el.monopolyContainer) this.el.monopolyContainer.style.display = "none";
    if (this.el.mahjongContainer) this.el.mahjongContainer.style.display = "none";

    this.resetGameLayout();

    if (this.el.roomStateTag) {
      this.el.roomStateTag.textContent = "等待中";
      this.el.roomStateTag.className = "tag tag-wait";
    }
  }

  createRoom(bots = false) {
    const gameType = this.el.gameSelect?.value || "chess";
    const maxPlayers = gameType === "mahjong" ? 4 : Number(this.el.playerCountSelect?.value || 2);
    const mahjong = gameType === "mahjong" ? this.readMahjongOptions() : undefined;
    const monopoly = gameType === "monopoly" ? {
      roundLimit: Number(this.el.monoLimit.value), timed: this.el.monoTimed.checked, bots,
    } : undefined;
    const request = { type: "create_room", gameType, maxPlayers, mahjong, monopoly };
    if (!this.send(request)) {
      if (monopoly) {
        this.pendingRoom = request;
        if (this.socket?.readyState !== WebSocket.CONNECTING) this.connectFromInput();
        this.updateStatus("正在连接并开房…", "info");
        return;
      }
      showToast("请先连接到服务器", "warn");
      return;
    }
    this.updateStatus("正在创建房间...", "info");
  }

  refreshRoomList() {
    if (!this.send({ type: "get_rooms" })) {
      showToast("请先连接到服务器", "warn");
      return;
    }
    this.updateStatus("刷新房间列表中...", "info");
  }

  joinRoom(roomId) {
    if (!this.send({ type: "join_room", roomId })) {
      showToast("请先连接到服务器", "warn");
      return;
    }
    this.updateStatus("正在加入房间...", "info");
  }

  sendChessMove(from, to, piece) {
    this.send({ type: "move", from, to, piece });
  }

  sendTankInput(keys) {
    this.send({ type: "tank_input", keys });
  }

  sendFlyingAction(payload) {
    this.send({ type: "flying_action", ...payload });
  }

  sendMonopolyAction(payload) {
    return this.send({ type: "monopoly_action", ...payload });
  }

  sendMahjongAction(payload) {
    this.send({ type: "mahjong_action", ...payload });
  }

  sendChatFromInput() {
    const message = this.el.chatInput.value.trim();
    if (!message) return;
    this.el.chatInput.value = "";
    this.send({ type: "chat", message });
    this.addChatMessage("我", message, false);
  }

  restartGame() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    if (confirm("确定要重新开始游戏吗？")) {
      this.send({ type: "restart" });
    }
  }

  surrender() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      showToast("请先连接到服务器", "warn");
      return;
    }
    if (!this.roomId) return;
    if (!confirm("确定要认输吗？")) return;
    this.send({ type: "surrender" });
  }

  toggleSound() {
    this.soundEnabled = !this.soundEnabled;
    this.el.toggleSoundBtn.textContent = `音效: ${this.soundEnabled ? "开" : "关"}`;
    sfx.setEnabled(this.soundEnabled);
    this.playSound("select");
  }

  playSound(type) {
    if (!this.soundEnabled) return;
    // 统一走合成音效：不再每次新建 AudioContext，也不会被自动播放策略静默吞掉
    const map = { select: "select", move: "click", capture: "gain", invalid: "error" };
    sfx.play(map[type] || type);
  }

  updateStatus(message, type = "info") {
    const el = this.el.connectionStatus;
    if (!el) return;
    el.textContent = message;
    el.className =
      "status" +
      (type === "success" ? " is-success" : type === "error" ? " is-error" : " is-info");
  }

  updatePlayerInfo() {
    const colorMapText = {
      red: "红方",
      black: "黑方",
      blue: "蓝方",
      green: "绿方",
      yellow: "黄方",
    };
    const colorMapColor = {
      red: "#B22222",
      black: "#000000",
      blue: "#2b63ff",
      green: "#1b8a3a",
      yellow: "#d4b100",
    };

    if (this.playerColor) {
      const txt = colorMapText[this.playerColor] || this.playerColor;
      const col = colorMapColor[this.playerColor] || "#000";
      this.el.playerColor.textContent = txt;
      this.el.playerColor.style.color = col;
    }

    const turn = this.gameState?.turn;
    if (turn) {
      const txt = colorMapText[turn] || turn;
      const col = colorMapColor[turn] || "#000";
      this.el.currentTurn.textContent = txt;
      this.el.currentTurn.style.color = col;
    }

    const short = this.roomId ? this.shortRoomId(this.roomId) : "-";
    if (this.el.roomId) this.el.roomId.textContent = short;
    if (this.el.roomIdEcho) this.el.roomIdEcho.textContent = short;
  }

  addChatMessage(sender, message, isSystem = false) {
    const chatElement = this.el.chatMessages;
    const messageElement = document.createElement("div");
    messageElement.className = `chat-message ${isSystem ? "system" : sender === "我" ? "" : "opponent"}`;
    const name = document.createElement("strong");
    name.textContent = `${sender}:`;
    messageElement.append(name, ` ${message}`);
    chatElement.appendChild(messageElement);
    chatElement.scrollTop = chatElement.scrollHeight;
  }

  clearMoveHistory() {
    this.el.moveHistory.innerHTML = "";
  }

  addMoveToHistory(text) {
    const moveElement = document.createElement("div");
    moveElement.className = "move-record";
    moveElement.textContent = text;
    this.el.moveHistory.appendChild(moveElement);
    this.el.moveHistory.scrollTop = this.el.moveHistory.scrollHeight;
  }

  renderRoomList(rooms) {
    const el = this.el.roomList;
    if (!el) return;

    const head =
      '<div class="row row-head"><span>房间号</span><span>游戏</span><span>人数</span><span>状态</span><span></span></div>';

    if (!rooms.length) {
      el.innerHTML = head + '<div class="empty-hint">暂无可用房间，先在左侧创建一个</div>';
      this.el.roomListContainer.style.display = "block";
      return;
    }

    el.innerHTML =
      head +
      rooms
        .map((room) => {
          const maxPlayers = room.maxPlayers || 2;
          const full = room.playerCount >= maxPlayers;
          const mode = room.gameType === "monopoly" ? ` · ${room.roundLimit ? room.roundLimit + " 轮" : "经典"}` : "";
          const label = (GAME_LABELS[room.gameType] || "其他") + mode;
          const joinCell = full || room.locked
            ? `<button class="btn btn-sm" type="button" disabled>${full ? "已满" : "已开局"}</button>`
            : `<button class="btn btn-sm btn-solid" type="button" data-join="${room.id}">加入</button>`;

          // 已结束的房间仍可加入（服务端会为新玩家自动重开一局），但要在列表里标清楚
          const stateTag = room.gameOver
            ? '<span class="tag tag-over">已结束 · 可重开</span>'
            : full
              ? '<span class="tag tag-live">已满员</span>'
              : room.gameStarted
                ? '<span class="tag tag-live">对局中</span>'
                : '<span class="tag tag-wait">等待中</span>';

          return `
            <div class="row">
              <span class="tnum">#${this.shortRoomId(room.id)}</span>
              <span class="row-game">${label}</span>
              <span class="row-count tnum">${room.playerCount} / ${maxPlayers}${room.bots ? ` · ${room.bots} 电脑` : ""}</span>
              <span>${stateTag}</span>
              <span class="row-join">${joinCell}</span>
            </div>
          `;
        })
        .join("");

    this.el.roomListContainer.style.display = "block";
  }

  rollDice() {
    if (this.gameType !== "flying") return;
    this.sendFlyingAction({ action: "roll" });
  }
}

