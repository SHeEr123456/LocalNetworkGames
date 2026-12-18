const WebSocket = require("ws");
const http = require("http");
const fs = require("fs");
const path = require("path");

const { createChessState, applyChessMove } = require("./games/chess/chessGame");
const {
  createTankState,
  ensureTankPlayers,
  applyTankInput,
  tickTankRoom,
  makeTankBroadcastPayload,
} = require("./games/tank/tankGame");
const {
  createFlyingState,
  ensureFlyingPlayer,
  applyFlyingAction,
} = require("./games/flying/flyingGame");
const {
  createMonopolyState,
  ensureMonopolyPlayer,
  fillMonopolyBots,
  cleanupMonopolyPlayer,
  resetMonopolyState,
  applyMonopolyAction,
  expireMonopolyDeadline,
  makeMonopolyBroadcastPayload,
} = require("./games/monopoly/monopolyGame");
const { nextBot, botAction } = require("./games/monopoly/bot");
const {
  createMahjongState,
  ensureMahjongPlayer,
  cleanupMahjongPlayer,
  resetMahjongState,
  surrenderMahjong,
  applyMahjongAction,
  presentMahjong,
} = require("./games/mahjong/mahjongGame");

/**
 * 服务器说明
 * - HTTP：提供静态页面（public/）
 * - WebSocket：房间/对战/聊天
 */

/** 断线宽限期：刷新页面 / 手机切后台回来后，在这段时间内重连可接回原对局 */
const RECONNECT_GRACE_MS = 10000;
const HEARTBEAT_INTERVAL_MS = 30000;

class GameServer {
  constructor({ port = 3000, publicDir }) {
    this.port = port;
    this.publicDir = publicDir;

    this.server = http.createServer(this.handleHttpRequest.bind(this));
    this.wss = new WebSocket.Server({ server: this.server });

    this.clients = new Map(); // clientId -> { ws, roomId, color, clientId }
    this.rooms = new Map(); // roomId -> { id, clients:Set, gameType, gameState, turn, created }

    // Tank tick（20 FPS）
    this.tankTick = setInterval(() => this.updateTankRooms(), 50);

    this.setupWebSocket();
  }

  handleHttpRequest(req, res) {
    // 去除路径前导 / 防止 Windows 下 path.join 将其当作绝对路径
    let urlPath = req.url;
    if (urlPath.startsWith("/")) urlPath = urlPath.substring(1);
    if (!urlPath) urlPath = "index.html";

    const filePath = path.join(this.publicDir, urlPath);

    const mimeTypes = {
      ".html": "text/html",
      ".js": "application/javascript",
      ".mjs": "application/javascript",
      ".css": "text/css",
      ".json": "application/json",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".svg": "image/svg+xml",
      ".ico": "image/x-icon",
    };

    const extname = path.extname(filePath);
    const contentType = mimeTypes[extname] || "application/octet-stream";

    fs.readFile(filePath, (error, content) => {
      if (error) {
        if (error.code === "ENOENT") {
          // SPA/容错：找不到资源时回退 index.html
          fs.readFile(path.join(this.publicDir, "index.html"), (err, data) => {
            if (err) {
              res.writeHead(500);
              res.end("Error loading index.html");
              return;
            }
            res.writeHead(200, { "Content-Type": "text/html" });
            res.end(data, "utf-8");
          });
          return;
        }
        res.writeHead(500);
        res.end("Server Error: " + error.code);
        return;
      }

      res.writeHead(200, { "Content-Type": contentType });
      res.end(content, extname === ".png" || extname === ".jpg" || extname === ".jpeg" ? undefined : "utf-8");
    });
  }

  setupWebSocket() {
    this.wss.on("connection", (ws, req) => {
      // ---- 稳定玩家身份 ----
      // 客户端在 sessionStorage 里存一个持久 uid，刷新页面 / 手机切后台回来重连时会带回来。
      // 服务端据此认出"还是同一个人"，接管旧连接，而不是让它变成占着回合位的幽灵玩家。
      const uid = this.parseClientUid(req);
      const clientId = uid ? `client_${uid}` : this.generateClientId();

      const previous = this.clients.get(clientId);
      const client = {
        ws,
        roomId: previous ? previous.roomId : null,
        color: previous ? previous.color : null,
        clientId,
        isAlive: true,
      };

      if (previous) {
        // 取消旧连接的"宽限期清理"，避免刚接管就被删掉
        if (previous.cleanupTimer) clearTimeout(previous.cleanupTimer);
      }

      this.clients.set(clientId, client);

      if (previous) {
        console.log(`客户端重连接管: ${clientId}（原房间 ${client.roomId || "无"}）`);
        try {
          previous.ws.terminate();
        } catch (e) {
          /* 旧连接已断开，忽略 */
        }
      } else {
        console.log(`新客户端连接: ${clientId}`);
      }

      ws.on("pong", () => {
        client.isAlive = true;
      });

      ws.send(
        JSON.stringify({
          type: "welcome",
          clientId,
          resumed: !!client.roomId,
          message: "连接到游戏服务器",
        }),
      );

      ws.on("message", (message) => {
        try {
          const data = JSON.parse(message);
          this.handleMessage(clientId, data);
        } catch (e) {
          console.error("消息解析错误:", e);
        }
      });

      ws.on("close", () => {
        // 已被新连接接管：忽略旧连接的 close，避免误删新客户端和房间状态
        if (this.clients.get(clientId)?.ws !== ws) return;
        console.log(`客户端断开: ${clientId}`);
        this.handleDisconnect(clientId);
      });

      ws.on("error", (e) => {
        console.error(`客户端错误 ${clientId}:`, e);
      });

      // 刷新 / 重连：自动把玩家送回原房间并同步最新战况
      this.restoreClientRoom(client);
    });

    this.startHeartbeat();
  }

  /** 从 WebSocket 握手 URL 中取出客户端自带的持久 uid */
  parseClientUid(req) {
    try {
      const raw = (req && req.url) || "";
      const qs = raw.includes("?") ? raw.slice(raw.indexOf("?") + 1) : "";
      const uid = new URLSearchParams(qs).get("uid") || "";
      return /^[a-z0-9]{6,40}$/i.test(uid) ? uid : "";
    } catch (e) {
      return "";
    }
  }

  /** 重连后恢复房间视图与对局状态 */
  restoreClientRoom(client) {
    if (!client.roomId) return;
    const room = this.rooms.get(client.roomId);
    if (!room) {
      client.roomId = null;
      client.color = null;
      return;
    }

    client.ws.send(
      JSON.stringify({
        type: "room_joined",
        roomId: room.id,
        color: client.color,
        gameType: room.gameType,
        gameState: this.outboundState(room, client.clientId),
        maxPlayers: room.maxPlayers,
        resumed: true,
        message: "已恢复上次的对局",
      }),
    );

    // 让同房间另一端也拿到最新状态（人数/回合可能因重连而变化）
    this.broadcastToRoom(
      room.id,
      { type: "player_online", clientId: client.clientId, message: "对手已重新连接" },
      client.clientId,
    );
    this.broadcastStateToRoom(room);
  }

  /** 按房间类型广播一帧权威状态 */
  broadcastStateToRoom(room) {
    if (!room) return;
    if (room.gameType === "tank") {
      this.broadcastToRoom(room.id, makeTankBroadcastPayload(room));
    } else if (room.gameType === "flying") {
      this.broadcastToRoom(room.id, {
        type: "flying_state",
        gameType: "flying",
        state: room.gameState,
      });
    } else if (room.gameType === "monopoly") {
      this.skipOfflineTurns(room);
      this.broadcastToRoom(room.id, makeMonopolyBroadcastPayload(room));
    } else if (room.gameType === "mahjong") {
      this.pushMahjong(room);
    }
  }

  outboundState(room, clientId) {
    if (room && room.gameType === "mahjong") return presentMahjong(room.gameState, clientId);
    if (room?.gameType === "monopoly") return makeMonopolyBroadcastPayload(room).state;
    return room ? room.gameState : null;
  }

  pushMahjong(room) {
    if (!room) return;
    room.clients.forEach((cid) => {
      const client = this.clients.get(cid);
      if (!client || client.ws.readyState !== WebSocket.OPEN) return;
      client.ws.send(
        JSON.stringify({
          type: "mahjong_state",
          gameType: "mahjong",
          state: presentMahjong(room.gameState, cid),
        }),
      );
    });
  }

  /**
   * 兜底：回合指向已不在房间里的玩家时，自动把其移出名次，避免整局卡死。
   * （正常情况下稳定 uid + 连接接管已能避免幽灵，这里是最后一道保险）
   */
  skipOfflineTurns(room) {
    const s = room.gameState;
    if (!s || !Array.isArray(s.order) || !s.order.length) return;
    if (!s.gameStarted || s.gameOver) return;

    let guard = 0;
    while (guard++ < 8) {
      const cur = s.order[s.currentIndex];
      if (!cur) {
        s.currentIndex = 0;
        break;
      }
      if (room.clients.has(cur) || s.players[cur]?.bot) break;
      console.warn(`⚠️ 回合指向已离线玩家 ${cur}，自动跳过`);
      cleanupMonopolyPlayer(room, cur);
      if (!s.order.length) break;
    }
  }

  /** 心跳：及时清掉真正的死连接，避免它们长期占着房间与回合 */
  startHeartbeat() {
    this.heartbeat = setInterval(() => {
      Array.from(this.clients.entries()).forEach(([, c]) => {
        if (c.offline) return; // 宽限期内的离线连接无需心跳
        if (c.isAlive === false) {
          try {
            c.ws.terminate();
          } catch (e) {
            /* 忽略 */
          }
          return;
        }
        c.isAlive = false;
        try {
          c.ws.ping();
        } catch (e) {
          /* 忽略 */
        }
      });
    }, HEARTBEAT_INTERVAL_MS);
  }

  handleMessage(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client) return;

    switch (data.type) {
      case "create_room":
        this.createRoom(clientId, data.gameType || "chess", data.maxPlayers, data.mahjong, data.monopoly);
        break;
      case "join_room":
        this.joinRoom(clientId, data.roomId);
        break;
      case "move":
        this.handleMove(clientId, data);
        break;
      case "tank_input":
        this.handleTankInput(clientId, data);
        break;
      case "flying_action":
        this.handleFlyingAction(clientId, data);
        break;
      case "monopoly_action":
        this.handleMonopolyAction(clientId, data);
        break;
      case "monopoly_sync": {
        // 恢复前台时只给请求者补帧，不推进决策、续时或重启电脑计时器。
        const room = this.rooms.get(client.roomId);
        if (room?.gameType === "monopoly") client.ws.send(JSON.stringify(makeMonopolyBroadcastPayload(room)));
        break;
      }
      case "mahjong_action":
        this.handleMahjongAction(clientId, data);
        break;
      case "mahjong_emote":
        this.handleMahjongEmote(clientId, data);
        break;
      case "chat":
        this.handleChat(clientId, data);
        break;
      case "leave_room":
        this.leaveRoom(clientId);
        break;
      case "restart":
        this.handleRestart(clientId);
        break;
      case "surrender":
        this.handleSurrender(clientId);
        break;
      case "get_rooms":
        this.sendRoomList(clientId);
        break;
    }
  }

  createRoom(clientId, gameType = "chess", maxPlayers, mahjongOptions, monopolyOptions) {
    const client = this.clients.get(clientId);
    if (!client) return;
    if (client.roomId) this.leaveRoom(clientId);

    // 飞行棋与大富翁支持 2~4 人；麻将固定 4 人；象棋与坦克固定双人房
    const multiPlayer = gameType === "flying" || gameType === "monopoly";
    const normalizedMaxPlayers = gameType === "mahjong"
      ? 4
      : multiPlayer
        ? Math.max(2, Math.min(4, Math.floor(Number(maxPlayers) || 4)))
        : 2;

    const roomId = this.generateRoomId();
    const room = {
      id: roomId,
      clients: new Set([clientId]),
      gameType,
      gameState: this.initializeGameState(gameType, {
        maxPlayers: normalizedMaxPlayers,
        mahjong: mahjongOptions,
        monopoly: monopolyOptions,
      }),
      turn: "red",
      created: Date.now(),
      maxPlayers: normalizedMaxPlayers,
    };

    this.rooms.set(roomId, room);

    client.roomId = roomId;
    if (gameType === "flying") {
      ensureFlyingPlayer(room, clientId);
      const playerState = room.gameState.players?.[clientId];
      client.color = playerState ? playerState.color : null;
    } else if (gameType === "monopoly") {
      const playerState = ensureMonopolyPlayer(room, clientId);
      client.color = playerState ? playerState.color : null;
      if (monopolyOptions?.bots === true) fillMonopolyBots(room);
      this.armMonopolyDeadline(room);
    } else if (gameType === "mahjong") {
      const seat = ensureMahjongPlayer(room, clientId);
      client.color = seat ? seat.color : "red";
    } else {
      client.color = "red";
      if (gameType === "tank") ensureTankPlayers(room);
    }

    client.ws.send(
      JSON.stringify({
        type: "room_created",
        roomId,
        color: client.color,
        gameType: room.gameType,
        gameState: this.outboundState(room, clientId),
        maxPlayers: room.maxPlayers,
        message: room.gameState?.gameStarted ? "房间创建成功，游戏开始！" : "房间创建成功，等待其他玩家加入...",
      }),
    );

    this.broadcastRoomList();
  }

  joinRoom(clientId, roomId) {
    const client = this.clients.get(clientId);
    if (!client) return;

    const room = this.rooms.get(roomId);
    if (!room) return this.sendError(clientId, "房间不存在");
    const limit = room.maxPlayers || 2;
    if (room.clients.has(clientId)) return this.restoreClientRoom(client);
    if (room.clients.size >= limit) return this.sendError(clientId, "房间已满");
    if (room.gameType === "monopoly" && !room.gameState.gameOver) {
      if (Object.keys(room.gameState.players).length >= limit) return this.sendError(clientId, "座位已满");
      if (room.gameState.gameStarted && room.gameState.rollSeq) return this.sendError(clientId, "首步后座位锁定，请等待下一局");
    }

    // 仅在切换到其他房间时才退出旧房间；
    // 若已在目标房间（建房时自动入房后的重复 join），直接刷新状态即可。
    // 否则 leaveRoom 会把房内人数减到 0 而销毁房间，导致其他玩家"房间不存在"。
    if (client.roomId && client.roomId !== roomId) this.leaveRoom(clientId);

    room.clients.add(clientId);
    client.roomId = roomId;
    if (room.gameType === "flying") {
      ensureFlyingPlayer(room, clientId);
      const playerState = room.gameState.players?.[clientId];
      client.color = playerState ? playerState.color : null;
    } else if (room.gameType === "monopoly") {
      // 房间可能还停着上一局的结算结果（认输 / 有人破产后没人重开）。
      // 此时新玩家一进来就只会看到"某某获胜"，因此先自动重开一局。
      if (room.gameState?.gameOver) {
        this.restartMonopoly(room, "上一局已结束，已自动重新开局");
      }
      const playerState = ensureMonopolyPlayer(room, clientId);
      if (!playerState) {
        // 房间人数与对局名次不一致时兜底：不要让客户端"进了房间却没有玩家身份"
        room.clients.delete(clientId);
        client.roomId = null;
        return this.sendError(clientId, "房间已满或对局已开始，无法加入");
      }
      client.color = playerState.color;
    } else if (room.gameType === "mahjong") {
      const seat = ensureMahjongPlayer(room, clientId);
      if (!seat) {
        room.clients.delete(clientId);
        client.roomId = null;
        return this.sendError(clientId, "房间已满");
      }
      client.color = seat.color;
    } else {
      client.color = room.gameType === "chess" ? "black" : "blue";
      if (room.gameType === "tank") ensureTankPlayers(room);
    }

    client.ws.send(
      JSON.stringify({
        type: "room_joined",
        roomId,
        color: client.color,
        gameType: room.gameType,
        gameState: this.outboundState(room, clientId),
        maxPlayers: room.maxPlayers,
        opponent: Array.from(room.clients).find((id) => id !== clientId),
        message: "加入房间成功，游戏开始！",
      }),
    );

    this.broadcastToRoom(
      roomId,
      {
        type: "player_joined",
        clientId,
        color: client.color,
        gameType: room.gameType,
        message: "新玩家已加入，游戏开始！",
      },
      clientId,
    );

    // 新玩家加入可能触发飞行棋自动开局 / 坦克补位，
    // 需向全房同步一次权威状态，否则房主端会停留在旧的空状态
    if (room.gameType === "flying") {
      this.broadcastToRoom(room.id, {
        type: "flying_state",
        gameType: "flying",
        state: room.gameState,
      });
    } else if (room.gameType === "tank") {
      this.broadcastToRoom(room.id, makeTankBroadcastPayload(room));
    } else if (room.gameType === "monopoly") {
      this.broadcastToRoom(room.id, makeMonopolyBroadcastPayload(room));
    } else if (room.gameType === "mahjong") {
      this.pushMahjong(room);
    }

    this.broadcastRoomList();
  }

  handleMove(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client || !client.roomId) return;
    const room = this.rooms.get(client.roomId);
    if (!room) return;
    if (room.gameType !== "chess") return;

    const result = applyChessMove(room, client, data);
    if (!result.ok) return this.sendError(clientId, result.error);

    this.broadcastToRoom(room.id, result.payload);
  }

  handleTankInput(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client || !client.roomId) return;
    const room = this.rooms.get(client.roomId);
    if (!room || room.gameType !== "tank") return;
    applyTankInput(room, clientId, data.keys);
  }

  handleFlyingAction(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client || !client.roomId) return;
    const room = this.rooms.get(client.roomId);
    if (!room || room.gameType !== "flying") return;

    const result = applyFlyingAction(room, clientId, data);
    if (!result.ok) return this.sendError(clientId, result.error);

    this.broadcastToRoom(room.id, result.payload);
    
    // 如果无子可走，2.5秒后自动切换玩家
    if (result.noMoves) {
      const roomId = room.id;
      setTimeout(() => {
        const currentRoom = this.rooms.get(roomId);
        if (!currentRoom) return;
        const state = currentRoom.gameState;
        // 三重校验：state存在 + 阶段匹配 + 游戏未结束
        if (!state || state.gameOver || state.phase !== "SELECTING_PLANE") return;
        
        state.dice = null;
        state.consecutiveSixCount = 0;
        state.canMovePlanes = [];
        state.phase = "WAITING_DICE";
        
        // 切换玩家
        state.currentIndex = (state.currentIndex + 1) % state.order.length;
        const currentPlayer = state.players[state.order[state.currentIndex]];
        state.turn = currentPlayer.color;
        
        // 广播更新后的状态
        this.broadcastToRoom(currentRoom.id, {
          type: "flying_state",
          gameType: "flying",
          state: state
        });
      }, 2500);
    }
  }

  /**
   * 大富翁：权威动作处理
   * 客户端只上报意图（掷骰、买地、拍卖、增益、同格互动、资产操作），
   * 全部判定在服务端完成后广播整份权威状态
   */
  handleMonopolyAction(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client || !client.roomId) return;
    const room = this.rooms.get(client.roomId);
    if (!room || room.gameType !== "monopoly") return;

    // 若回合停在已离线玩家身上，先跳过，避免"两边都动不了"
    this.skipOfflineTurns(room);

    const opening = !room.gameState.rollSeq;
    const result = applyMonopolyAction(room, clientId, data || {});
    if (!result.ok) return this.sendError(clientId, result.error, { action: data?.action, gameType: "monopoly" });
    if (result.payload) this.broadcastToRoom(room.id, result.payload);
    if ((opening && room.gameState.rollSeq) || data.action === "fill_bots" || room.gameState.gameOver) this.broadcastRoomList();
  }

  restartMonopoly(room, message) {
    resetMonopolyState(room, message);
    for (const cid of room.clients) {
      const c = this.clients.get(cid);
      if (c) c.color = room.gameState.players[cid].color;
    }
    this.broadcastToRoom(room.id, {
      type: "game_restarted", gameType: "monopoly", message,
      gameState: this.outboundState(room), turn: room.gameState.turn,
    });
    this.armMonopolyDeadline(room);
    this.broadcastRoomList();
  }

  handleMahjongAction(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client || !client.roomId) return;
    const room = this.rooms.get(client.roomId);
    if (!room || room.gameType !== "mahjong") return;
    const result = applyMahjongAction(room, clientId, data || {});
    if (!result.ok) return this.sendError(clientId, result.error, { action: data?.action, gameType: "mahjong" });
    this.pushMahjong(room);
  }

  handleMahjongEmote(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client || !client.roomId) return;
    const room = this.rooms.get(client.roomId);
    if (!room || room.gameType !== "mahjong" || !room.gameState) return;
    const item = data && data.item;
    const target = Number(data && data.target);
    if (!["egg", "tomato", "coffee", "flower"].includes(item)) return;
    if (!Number.isInteger(target) || target < 0 || target > 3) return;
    const now = Date.now();
    if (client.emoteAt && now - client.emoteAt < 700) return;
    const from = room.gameState.seats.findIndex((seat) => seat.clientId === clientId);
    if (from < 0) return;
    client.emoteAt = now;
    this.broadcastToRoom(room.id, { type: "mahjong_emote", from, target, item });
  }

  handleChat(clientId, data) {
    const client = this.clients.get(clientId);
    if (!client || !client.roomId) return;
    this.broadcastToRoom(client.roomId, {
      type: "chat",
      clientId,
      message: data.message,
      timestamp: new Date().toLocaleTimeString(),
    });
  }

  handleRestart(clientId) {
    const client = this.clients.get(clientId);
    if (!client || !client.roomId) return;
    const room = this.rooms.get(client.roomId);
    if (!room) return;

    if (room.gameType === "monopoly") {
      if (!room.gameState.gameOver && room.clients.values().next().value !== clientId) {
        return this.sendError(clientId, "对局中仅房主可重新开局");
      }
      this.restartMonopoly(room, "重新开局");
      return;
    }

    if (room.gameType === "mahjong") {
      resetMahjongState(room);
      room.clients.forEach((cid) => {
        const c = this.clients.get(cid);
        if (!c || c.ws.readyState !== WebSocket.OPEN) return;
        c.ws.send(
          JSON.stringify({
            type: "game_restarted",
            gameState: presentMahjong(room.gameState, cid),
            message: "游戏已重新开始",
          }),
        );
      });
      this.pushMahjong(room);
      return;
    }

    room.gameState = this.initializeGameState(room.gameType || "chess", {
      maxPlayers: room.maxPlayers,
    });
    room.turn = "red";

    // 重新为坦克 / 飞行棋房间补充玩家状态
    if (room.gameType === "tank") {
      ensureTankPlayers(room);
    } else if (room.gameType === "flying") {
      Array.from(room.clients).forEach((cid) => ensureFlyingPlayer(room, cid));
    }

    this.broadcastToRoom(room.id, {
      type: "game_restarted",
      gameState: room.gameState,
      turn: room.turn,
      message: "游戏已重新开始",
    });
  }

  /**
   * 认输：当前玩家认输，对手直接获胜
   * 兼容象棋 / 坦克 / 飞行棋三种房间
   */
  handleSurrender(clientId) {
    const client = this.clients.get(clientId);
    if (!client || !client.roomId) return;
    const room = this.rooms.get(client.roomId);
    if (!room || !room.gameState) return;

    const state = room.gameState;
    if (state.gameOver) return;

    if (room.gameType === "monopoly") {
      if (!state.gameStarted || state.players[clientId]?.bankrupt) return this.sendError(clientId, "当前不能认输");
      cleanupMonopolyPlayer(room, clientId, true);
      this.broadcastToRoom(room.id, makeMonopolyBroadcastPayload(room));
      this.broadcastRoomList();
      return;
    }

    if (room.gameType === "mahjong") {
      surrenderMahjong(room, clientId);
      this.pushMahjong(room);
      this.broadcastToRoom(room.id, {
        type: "game_over",
        gameType: "mahjong",
        message: room.gameState.result?.title || "有人认输，对局结束",
      });
      return;
    }

    // 对手：房间内除自己以外的第一个玩家（单人练习时无对手）
    const opponentId = Array.from(room.clients).find((cid) => cid !== clientId);
    const opponent = opponentId ? this.clients.get(opponentId) : null;
    const winner = opponent ? opponent.color : null;

    state.gameOver = true;
    state.winner = winner;
    if (room.gameType === "flying") {
      state.phase = "GAME_OVER";
    }

    const colorText = {
      red: "红方",
      black: "黑方",
      blue: "蓝方",
      yellow: "黄方",
      green: "绿方",
    };
    const loserText = client.color ? `${colorText[client.color] || client.color}` : "玩家";

    this.broadcastToRoom(room.id, {
      type: "game_over",
      gameType: room.gameType,
      winner,
      reason: "surrender",
      clientId,
      message: winner
        ? `${loserText}认输，${colorText[winner] || winner}获胜！`
        : `${loserText}认输，本局结束。`,
    });
  }

  handleDisconnect(clientId) {
    const client = this.clients.get(clientId);
    if (!client) return;

    if (!client.roomId) {
      this.clients.delete(clientId);
      return;
    }

    // 断线宽限期：先保留房间归属，给"刷新页面 / 手机切后台回来"留出重连窗口。
    // 期间会通知同桌玩家对手掉线，超时未回来才真正退出房间。
    client.offline = true;
    console.log(`客户端离线（${RECONNECT_GRACE_MS}ms 内可重连）: ${clientId}`);

    this.broadcastToRoom(
      client.roomId,
      { type: "player_offline", clientId, message: "对手掉线了，正在等待重连…" },
      clientId,
    );

    const timer = setTimeout(() => {
      const cur = this.clients.get(clientId);
      if (!cur || !cur.offline) return;
      console.log(`宽限期结束，清理离线玩家: ${clientId}`);
      this.leaveRoom(clientId);
      this.clients.delete(clientId);
    }, RECONNECT_GRACE_MS);
    if (timer.unref) timer.unref();
    client.cleanupTimer = timer;
  }

  leaveRoom(clientId) {
    const client = this.clients.get(clientId);
    if (!client || !client.roomId) return;
    const room = this.rooms.get(client.roomId);
    if (room) {
      room.clients.delete(clientId);

      // 清理该玩家在权威对局状态中的残留，避免对局卡死（坦克永不结束 / 飞行棋轮空）
      this.cleanupPlayerState(room, clientId);

      this.broadcastToRoom(
        room.id,
        {
          type: "player_left",
          clientId,
          message: "玩家已离开房间",
        },
        clientId,
      );

      // 玩家退出会改变权威状态，主动同步一帧给其余玩家
      if (room.gameType === "tank") {
        this.broadcastToRoom(room.id, makeTankBroadcastPayload(room));
      } else if (room.gameType === "flying") {
        this.broadcastToRoom(room.id, {
          type: "flying_state",
          gameType: "flying",
          state: room.gameState,
        });
      } else if (room.gameType === "monopoly") {
        this.broadcastToRoom(room.id, makeMonopolyBroadcastPayload(room));
      } else if (room.gameType === "mahjong") {
        this.pushMahjong(room);
      }

      if (room.clients.size === 0) {
        this.clearMonopolyDeadline(room.id);
        this.rooms.delete(room.id);
      }
      this.broadcastRoomList();
    }

    client.roomId = null;
    client.color = null;
  }

  /**
   * 玩家离开后清理其在对局状态中的残留数据
   * - 坦克：置为阵亡，交由 tick 判胜结算
   * - 飞行棋：从 order / players 中移除，人数不足则回到等待状态
   * - 象棋：无需处理（服务端回合与阵营校验会自动拒绝其后续走子）
   */
  cleanupPlayerState(room, clientId) {
    const state = room.gameState;
    if (!state) return;

    if (room.gameType === "tank") {
      const player = state.players?.[clientId];
      if (player) {
        player.isAlive = false;
        player.health = 0;
        player.keys = { left: false, right: false, up: false, down: false, shoot: false };
      }
      return;
    }

    if (room.gameType === "flying") {
      if (state.players) delete state.players[clientId];

      if (Array.isArray(state.order)) {
        const idx = state.order.indexOf(clientId);
        if (idx !== -1) state.order.splice(idx, 1);
      }
      if (!Array.isArray(state.order) || state.order.length === 0) {
        state.currentIndex = 0;
      } else if (state.currentIndex >= state.order.length) {
        state.currentIndex = 0;
      }

      state.dice = null;
      state.canMovePlanes = [];
      state.consecutiveSixCount = 0;

      if (state.order.length < 2) {
        state.gameStarted = false;
        state.phase = "WAITING_DICE";
        state.turn = null;
        state.lastAction = "玩家不足 2 人，等待其他玩家加入…";
      } else if (state.gameStarted) {
        const currentPlayer = state.players[state.order[state.currentIndex]];
        state.phase = "WAITING_DICE";
        state.turn = currentPlayer ? currentPlayer.color : null;
        state.lastAction = "有玩家离开，继续游戏";
      }
      return;
    }

    if (room.gameType === "monopoly") {
      // 大富翁：名下地产回归银行并从名次中移除；不足 2 人则暂停牌局
      cleanupMonopolyPlayer(room, clientId);
      return;
    }

    if (room.gameType === "mahjong") {
      cleanupMahjongPlayer(room, clientId);
    }
  }

  clearMonopolyDeadline(roomId) {
    const timer = this._monoTimers?.get(roomId);
    if (timer) clearTimeout(timer);
    this._monoTimers?.delete(roomId);
  }

  /** 每个房间只保留一个唤醒点：下一位电脑或当前决策截止时间，取更早者。 */
  armMonopolyDeadline(room) {
    if (!room || room.gameType !== "monopoly") return;
    if (!this._monoTimers) this._monoTimers = new Map();
    this.clearMonopolyDeadline(room.id);
    const state = room.gameState;
    if (!room.clients.size || !state.gameStarted || state.gameOver) return;
    const bot = nextBot(state);
    const waitBot = bot ? (state.phase === "WAITING_ROLL" ? 1050 : 740) : Infinity;
    const waitTurn = state.deadlineAt ? Math.max(0, state.deadlineAt - Date.now()) + 30 : Infinity;
    const wait = Math.min(waitBot, waitTurn);
    if (!Number.isFinite(wait)) return;
    const timer = setTimeout(() => {
      this._monoTimers?.delete(room.id);
      if (this.rooms.get(room.id) !== room || room.gameState !== state) return;
      const opening = !state.rollSeq;
      const player = nextBot(state);
      const result = expireMonopolyDeadline(room) ||
        (player && applyMonopolyAction(room, player.id, botAction(state, player)));
      if (result?.payload) {
        this.broadcastToRoom(room.id, result.payload);
        if ((opening && state.rollSeq) || state.gameOver) this.broadcastRoomList();
      } else {
        this.armMonopolyDeadline(room);
      }
    }, wait);
    timer.unref?.();
    this._monoTimers.set(room.id, timer);
  }

  broadcastToRoom(roomId, message, excludeClientId = null) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (message?.type === "monopoly_state") this.armMonopolyDeadline(room);
    room.clients.forEach((cid) => {
      if (cid === excludeClientId) return;
      const c = this.clients.get(cid);
      if (c && c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(message));
    });
  }

  /** 房间列表数据（大厅用）：带上对局状态，便于标记「已结束 / 对局中」 */
  roomListPayload() {
    return Array.from(this.rooms.values()).map((room) => {
      const st = room.gameState;
      const mono = room.gameType === "monopoly";
      const bots = mono && !st.gameOver ? Object.values(st.players).filter((p) => p.bot).length : 0;
      return {
        id: room.id,
        playerCount: room.clients.size + bots,
        ...(mono ? { bots, roundLimit: st.roundLimit, locked: !!(st.gameStarted && st.rollSeq && !st.gameOver) } : {}),
        created: room.created,
        gameType: room.gameType || "chess",
        maxPlayers: room.maxPlayers || 2,
        gameOver: !!st?.gameOver,
        gameStarted: !!st?.gameStarted,
      };
    });
  }

  broadcastRoomList() {
    const roomList = this.roomListPayload();
    this.clients.forEach((client) => {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(
          JSON.stringify({
            type: "room_list",
            rooms: roomList,
          }),
        );
      }
    });
  }

  sendRoomList(clientId) {
    const client = this.clients.get(clientId);
    if (!client) return;
    client.ws.send(JSON.stringify({ type: "room_list", rooms: this.roomListPayload() }));
  }

  sendError(clientId, message, extra = {}) {
    const client = this.clients.get(clientId);
    if (!client) return;
    client.ws.send(JSON.stringify({ type: "error", message, ...extra }));
  }

  initializeGameState(gameType = "chess", options = {}) {
    if (gameType === "tank") return createTankState();
    if (gameType === "flying") return createFlyingState(options.maxPlayers || 4);
    if (gameType === "monopoly") return createMonopolyState(options.maxPlayers || 4, options.monopoly);
    if (gameType === "mahjong") return createMahjongState(options.mahjong || {});
    return createChessState();
  }

  updateTankRooms() {
    const now = Date.now();
    this.rooms.forEach((room) => {
      if (room.gameType !== "tank") return;
      tickTankRoom(room, now);
      // broadcast
      this.broadcastToRoom(room.id, makeTankBroadcastPayload(room));
    });
  }

  generateClientId() {
    return "client_" + Math.random().toString(36).slice(2, 11);
  }

  generateRoomId() {
    return "room_" + Math.random().toString(36).slice(2, 8).toUpperCase();
  }

  start() {
    this.server.listen(this.port, () => {
      console.log("========================================");
      console.log("局域网对战服务器已启动！");
      console.log(`本地访问: http://localhost:${this.port}`);
      console.log("========================================");
    });
  }
}

module.exports = { GameServer };

