/**
 * 厦门大富翁房间控制器。操作区和棋盘是权威状态的两个独立视图。
 * 先交付可操作的界面，移动、掷骰、金币等视觉反馈不参与任何决策。
 */
import { sfx } from "../../core/sfx.js";
import { showToast } from "../../core/toast.js";
import { HarborBoard } from "./HarborBoard.js";
import { icon } from "./islandArt.js";
import { actors, canBus, escape, focusIndex, fullName, modeName, yuan } from "./islandState.js";
import * as panels from "./islandPanels.js";
import { turnDock } from "./turnDock.js";

export class MonopolyGameClient {
  constructor({ app, root }) {
    this.app = app;
    this.root = root;
    this.el = (id) => root.querySelector(`#${id}`);
    this.grid = this.el("roomGrid");
    this.dock = this.el("monoDock");
    this.actionsEl = this.el("monopolyActions");
    this.clock = this.el("monoClock");
    this.sheet = this.el("monoSheet");
    this.chat = this.el("chatPanel");
    this.board = new HarborBoard(root);
    this.events = new AbortController();
    this.offline = new Set();
    this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.animate = true;
    try { this.animate = localStorage.getItem("lng_mono_motion") !== "off"; } catch { /* 隐私模式 */ }
    this.state = null;
    this.pending = null;
  }

  initWithState(state) {
    const options = { signal: this.events.signal };
    this.el("monoLogPanel").append(this.chat);
    this.root.addEventListener("click", (e) => this.onClick(e), options);
    this.actionsEl.addEventListener("input", (e) => {
      if (e.target.id === "monoStake") this.updateStake();
    }, options);
    document.addEventListener("keydown", (e) => this.shortcut(e), options);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.board.stop();
      else if (this.app.socket?.readyState === WebSocket.OPEN) this.app.send({ type: "monopoly_sync" });
      else this.reconnect();
      this.tick();
    }, options);
    this.reduced.addEventListener("change", () => this.syncMotion(), options);
    this.sheet.addEventListener("click", (e) => {
      if (e.target === this.sheet) this.sheet.close();
    }, options);
    this.syncMotion();
    this.interval = setInterval(() => this.tick(), 250);
    this.reset(state);
  }

  reset(state) {
    this.state = null;
    this.sheet.close();
    this.setTab("side", "table");
    this.setTab("news", "log");
    this.setTab("book", "deeds");
    this.el("monoTools").innerHTML = panels.tools(this.app);
    this.board.init(state);
    this.onMonopolyState(state);
  }

  destroy() {
    this.clearPending();
    this.events.abort();
    this.sheet.close();
    this.sheet.replaceChildren();
    delete this.grid.dataset.side;
    delete this.grid.dataset.phase;
    this.root.classList.remove("m-still");
    this.chat.hidden = false;
    this.el("historyPanel").before(this.chat);
    clearInterval(this.interval);
    this.board.destroy();
  }

  syncMotion() {
    this.motion = this.animate && !this.reduced.matches;
    this.root.classList.toggle("m-still", !this.motion);
    if (!this.motion) this.board.stop();
  }

  onGameRestarted({ gameState }) {
    this.reset(gameState);
    showToast("已重新开局", "success");
  }

  onGameOver() {
    this.onMonopolyState({ ...this.state, gameOver: true });
  }

  onServerError() {
    // 壳层统一提示错误，这里只撤销等待状态，保留正在编辑的输入框。
    this.clearPending();
  }

  onConnectionLost() {
    this.disconnected = true;
    this.buttons = null;
    this.clearPending();
    this.board.stop();
    this.sheet.close();
    this.deadline = null;
    this.tick();
    this.el("monopolyBar").textContent = "正在恢复连接";
    this.el("monoEvent").textContent = "恢复后会同步当前回合，不会自动重复上一步";
    this.actionsEl.innerHTML = '<button type="button" class="m-btn" data-ui="reconnect">立即重连</button>';
  }

  reconnect() {
    if (this.app.socket?.readyState >= WebSocket.CLOSING && !this.app.manualClose) {
      if (!this.disconnected) this.onConnectionLost();
      this.app.connect(this.app.serverUrl);
    }
  }

  onPresence(id, online) {
    if (online) this.offline.delete(id);
    else this.offline.add(id);
    this.el("monopolyPlayers").innerHTML = panels.ranking(this.state, this.me(), null, this.offline);
  }

  onChat() {
    if (this.chat.hidden) this.root.querySelector('[data-news="chat"]').classList.add("unread");
  }

  myId() { return this.app.clientId; }
  me() { return this.state.players[this.myId()]; }
  currentPlayer() { return this.state.players[this.state.order[this.state.currentIndex]]; }
  isMyTurn() { return actors(this.state).includes(this.myId()); }
  canRoll() { return this.isMyTurn() && this.state.phase === "WAITING_ROLL"; }
  hasRolled() { return this.isMyTurn() && this.state.phase === "DECIDING" && !this.state.pendingBuy && !this.state.pendingUpgrade; }

  onMonopolyState(s) {
    if (!s) return;
    const prev = this.state;
    const changed = !prev || prev.decision !== s.decision || prev.turn !== s.turn || prev.phase !== s.phase;
    this.clearPending();
    this.state = s;
    this.deadline = s.deadlineAt ? Date.now() + s.deadlineAt - s.serverTime : null;
    const me = this.me();
    if (!me) return;
    if (changed) {
      this.bus = false;
      // 别人连续操作时保留正在查阅的地契；轮到自己决策再回到相关地块。
      const reading = this.sheet.open && this.sheet.dataset.kind === "deed";
      if (!prev || (!reading && (!this.inspected || this.isMyTurn()))) {
        this.selected = focusIndex(s);
        this.inspected = false;
      }
      this.buttons = null;
      if (this.sheet.dataset.kind === "trade") this.sheet.close();
    }

    this.renderDock();
    this.app.updatePlayerInfo();
    this.el("monoCompact").innerHTML = panels.compact(s, me);
    this.el("monoVoyage").innerHTML = panels.voyage(s, me);
    this.el("monopolyPlayers").innerHTML = panels.ranking(s, me, prev, this.offline);
    this.el("monoSummary").innerHTML = panels.wallet(s, me, prev);
    this.el("monoDeed").innerHTML = panels.deed(s, me, this.selected);
    this.renderBook();
    if (s.logSeq !== prev?.logSeq) {
      const log = this.el("monopolyLog");
      const atStart = !prev || log.scrollTop < 12;
      const before = log.scrollHeight;
      log.innerHTML = panels.news(s);
      log.scrollTop = atStart ? 0 : log.scrollTop + log.scrollHeight - before;
    }
    if (s.gameOver && !prev?.gameOver) {
      this.showResult();
      if (prev) sfx.play(!s.winner || s.winner === me.color ? "win" : "lose");
    } else {
      if (this.sheet.open) this.refreshSheet();
      if (prev && this.isMyTurn() && !actors(prev).includes(me.id)) sfx.play("turn");
    }
    this.board.update(s, prev, this.selected, this.bus, this.motion && !document.hidden);
  }

  renderDock() {
    const s = this.state;
    const result = turnDock(s, this.me(), this.bus);
    this.el("monopolyBar").textContent = result.title;
    this.el("monoEvent").textContent = result.note || "";
    this.dock.classList.toggle("idle", !result.buttons);
    this.dock.classList.toggle("mine", this.isMyTurn());
    this.grid.dataset.phase = s.phase;
    const html = result.buttons || "";
    // 一家表态、另一家抵押、重复广播均不应重置我的下注或竞价。
    if (this.buttons !== html) {
      const bid = this.buttons && this.el("monoBid");
      const value = bid?.value;
      const focused = bid && document.activeElement === bid;
      this.actionsEl.innerHTML = html;
      this.buttons = html;
      if (value != null && this.el("monoBid")) {
        this.el("monoBid").value = value;
        if (focused) this.el("monoBid").focus();
      }
      this.updateStake();
    }
    this.tick();
  }

  tick() {
    this.clock.hidden = !this.deadline;
    if (!this.deadline || document.hidden) return;
    const left = Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000));
    const text = left ? `${left}s` : "结算中";
    if (this.clock.textContent !== text) this.clock.textContent = text;
    this.clock.classList.toggle("urgent", left <= 8);
    if (Date.now() > this.deadline + 2500 && this.syncedDeadline !== this.state.deadlineAt) {
      this.syncedDeadline = this.state.deadlineAt;
      this.app.send({ type: "monopoly_sync" });
    }
  }

  updateStake() {
    const input = this.el("monoStake");
    if (!input) return;
    const amount = Math.min(this.state.pendingInteract.cap, Math.floor(this.me().cash * input.value / 100));
    this.el("monoStakeLabel").textContent = `${input.value}% · ${yuan(amount)}`;
  }

  setTab(kind, value) {
    this.root.querySelectorAll(`button[data-${kind}]`).forEach((el) =>
      el.setAttribute("aria-pressed", String(el.dataset[kind] === value)));
    if (kind === "side") this.grid.dataset.side = value;
    if (kind === "news") {
      this.chat.hidden = value !== "chat";
      this.el("monopolyLog").hidden = !this.chat.hidden;
      if (!this.chat.hidden || !this.state) this.root.querySelector('[data-news="chat"]').classList.remove("unread");
      if (!this.chat.hidden) this.app.el.chatMessages.scrollTop = this.app.el.chatMessages.scrollHeight;
    }
    if (kind === "book") {
      this.book = value;
      this.el("monopolyOwn").scrollTop = 0;
      if (this.state) this.renderBook();
    }
  }

  renderBook() {
    const s = this.state;
    const p = this.me();
    this.el("monoDeedCount").textContent = s.standings.find((row) => row.id === p.id).deeds;
    this.el("monoBoostCount").textContent = p.effects.length;
    this.el("monopolyOwn").innerHTML = this.book === "deeds" ? panels.holdings(s, p) : panels.benefits(s, p);
  }

  inspect(index) {
    this.selected = index;
    this.board.highlight(this.state, index, this.bus);
    const html = panels.deed(this.state, this.me(), index);
    this.el("monoDeed").innerHTML = html;
    if (this.sheet.open || window.matchMedia("(max-width: 840px)").matches) {
      this.showSheet("deed", "地块情报", html);
    } else {
      this.inspected = true;
      this.setTab("side", "assets");
    }
  }

  showSheet(kind, title, html) {
    this.sheet.dataset.kind = kind;
    this.sheet.innerHTML = `<div class="m-sheet-body">
      <div class="m-between"><h2 id="monoSheetTitle">${escape(title)}</h2>
        <button type="button" class="m-x" data-ui="close" aria-label="关闭">${icon("close")}</button></div>
      <div id="monoSheetContent">${html}</div></div>`;
    if (!this.sheet.open) this.sheet.showModal();
    this.sheet.scrollTop = 0;
  }

  refreshSheet() {
    const s = this.state;
    const body = this.el("monoSheetContent");
    const kind = this.sheet.dataset.kind;
    if (kind === "deed") body.innerHTML = panels.deed(s, this.me(), this.selected);
    if (kind === "profile") {
      const player = s.players[this.profileId];
      if (player) body.innerHTML = panels.profile(s, player, player.id === this.myId());
      else this.sheet.close();
    }
  }

  showProfile(id) {
    this.profileId = id;
    const player = this.state.players[id];
    const own = id === this.myId();
    this.showSheet("profile", own ? "我的资产" : "玩家档案", panels.profile(this.state, player, own));
  }

  showResult() {
    this.showSheet("result", "环岛结算", panels.result(this.state, this.me()));
  }

  showSettings() {
    const s = this.state;
    const owner = s.hostId === this.myId();
    this.showSheet("settings", "牌桌设置", `
      <p class="m-explain">${modeName(s)} · ${s.turnSeconds ? "常规每步 " + s.turnSeconds + " 秒" : "回合不限时"} · 特殊阶段 25 秒</p>
      <button class="m-option" type="button" data-ui="sound">游戏音效<b>${this.app.soundEnabled ? "开" : "关"}</b></button>
      <button class="m-option" type="button" data-ui="animate" ${this.reduced.matches ? "disabled" : ""}>走棋与特效
        <b>${this.reduced.matches ? "系统已减少动态效果" : this.animate ? "开" : "关"}</b></button>
      <div class="m-sheet-actions">
        ${s.gameStarted && !s.gameOver && !this.me().bankrupt ? '<button class="m-btn m-loss" type="button" data-ui="surrender">认输</button>' : ""}
        ${owner || s.gameOver ? '<button class="m-btn" type="button" data-ui="restart">重新开始</button>' : ""}
        <button class="m-btn" type="button" data-ui="leave">离开房间</button>
      </div>`);
  }

  confirm(kind, title, detail, ok, run) {
    this.confirmed = run;
    this.showSheet(kind, title, `<p class="m-explain">${escape(detail)}</p>
      <div class="m-sheet-actions"><button class="m-btn" type="button" data-ui="close">取消</button>
        <button class="m-btn primary" type="button" data-ui="confirm">${escape(ok)}</button></div>`);
  }

  confirmLeave() {
    if (!this.state.gameStarted || this.state.gameOver || this.me().bankrupt) return this.app.leaveToLobby();
    this.confirm("leave", "离开房间？", "离开会放弃当前席位，名下的地契将回到银行。", "离开", () => this.app.leaveToLobby());
  }

  confirmTrade(action, cellIndex) {
    const c = this.state.board[cellIndex];
    const d = this.state.properties[cellIndex];
    const [label, detail] = {
      mortgage: ["抵押", `获得 ${yuan(d.mortgage)}，赎回需要 ${yuan(d.redeem)}。抵押期间不能收租或升级。`],
      unmortgage: ["赎回", `支付 ${yuan(d.redeem)}，恢复收租。`],
      sell_house: ["卖房", `降一级并收回 ${yuan(Math.floor(c.houseCost / 2))}，下次经过才能再次升级。`],
    }[action];
    this.confirm("trade", `${label} · ${fullName(c)}`, detail, label, () => this.sendAction({ action, cellIndex }));
  }

  async copyInvite() {
    const code = this.app.shortRoomId(this.app.roomId);
    const url = new URL(`${location.protocol}//${this.app.serverUrl}/`);
    // localhost 在好友设备上指向好友自己，不能当作可访问的邀请链接。
    const local = ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(url.hostname);
    const address = local ? `房主电脑的局域网地址（端口 ${url.port || (url.protocol === "https:" ? 443 : 80)}）` : url.href;
    const msg = `大富翁 · 厦门｜同一局域网内打开 ${address}，点「连接」加入房间 #${code}`;
    try {
      await navigator.clipboard.writeText(msg);
      showToast(local ? `已复制房间 #${code}，请一并告知好友本机内网地址` : `邀请已复制 · 房间 #${code}`, "success");
    } catch {
      // 局域网 HTTP 环境通常没有 Clipboard API，保留可选中复制的文本。
      if (this.events.signal.aborted) return;
      this.showSheet("invite", `邀请好友 · #${code}`, `<p class="m-explain">把下面的邀请发给同一局域网内的朋友。</p>
        <textarea readonly aria-label="邀请信息">${escape(msg)}</textarea>`);
      this.sheet.querySelector("textarea").select();
    }
  }

  shortcut(e) {
    if (this.disconnected || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.repeat || this.sheet.open) return;
    if (e.key === "Enter" && e.target.id === "monoBid") {
      this.actionsEl.querySelector('[data-action="auction_bid"]')?.click();
      return;
    }
    if (e.target.closest("input,textarea,select,[contenteditable]")) return;
    if (e.key === "Escape" && this.bus) this.ui("cancelBus");
    if (e.code !== "Space" || e.target.closest("button") || this.bus) return;
    const action = this.canRoll() ? "roll" : this.hasRolled() ? "end_turn" : null;
    if (action) {
      e.preventDefault();
      this.sendAction({ action });
    }
  }

  onClick(event) {
    const btn = event.target.closest("button");
    if (!btn || btn.disabled) return;
    const d = btn.dataset;
    if (this.disconnected && d.ui !== "leave" && d.ui !== "confirm" && d.ui !== "close") return this.reconnect();
    for (const key of ["side", "news", "book"]) if (d[key]) return this.setTab(key, d[key]);
    if (d.profile) return this.showProfile(d.profile);
    if (d.inspect != null) return this.inspect(Number(d.inspect));
    if (d.finance) return this.confirmTrade(d.finance, Number(d.cell));
    if (d.ui) return this.ui(d.ui);
    if (d.bid) {
      const input = this.el("monoBid");
      input.value = Math.min(Number(input.max), Math.max(Number(input.min), Number(input.value) + Number(d.bid)));
      return;
    }
    if (!d.action) return;
    const intent = { action: d.action };
    if (d.cell != null) intent.cellIndex = Number(d.cell);
    if (d.steps) intent.steps = Number(d.steps);
    if (d.hex) intent.hexId = d.hex;
    if (d.choice) intent.choice = d.choice;
    if (d.pick) intent.pick = d.pick;
    if (d.all != null) intent.all = true;
    if (d.action === "auction_bid") intent.amount = Number(this.el("monoBid").value);
    if (d.action === "interact_stake") intent.percent = Number(this.el("monoStake").value);
    this.sendAction(intent);
  }

  ui(key) {
    const s = this.state;
    switch (key) {
      case "copy": return this.copyInvite();
      case "settings": return this.showSettings();
      case "sound":
        this.app.toggleSound();
        this.el("monoTools").innerHTML = panels.tools(this.app);
        if (this.sheet.open) this.showSettings();
        return;
      case "animate":
        this.animate = !this.animate;
        try { localStorage.setItem("lng_mono_motion", this.animate ? "on" : "off"); } catch { /* 仅本局生效 */ }
        this.syncMotion();
        return this.showSettings();
      case "guide": return this.showSheet("guide", "环岛指南", panels.guide(s));
      case "finance": return this.showProfile(this.myId());
      case "bus":
      case "cancelBus":
        if (key === "bus" && !canBus(s, this.me())) {
          return showToast(!this.me().tickets ? "车票用完了，过起点或停在停车场可补票" : "轮到你首次掷骰前，可用车票走 1～3 格", "info");
        }
        this.bus = key === "bus" && !this.bus;
        this.renderDock();
        this.board.highlight(s, this.selected, this.bus);
        return;
      case "result": return this.showResult();
      case "close": return this.sheet.close();
      case "confirm":
        this.sheet.close();
        return this.confirmed();
      case "leave": return this.confirmLeave();
      case "back": return this.app.leaveToLobby();
      case "restart":
        if (s.gameOver) return this.app.send({ type: "restart" });
        return this.confirm("restart", "重新开始？", "所有人的资产和进度都会重置，保留当前座位与房规。", "重开",
          () => this.app.send({ type: "restart" }));
      case "surrender":
        return this.confirm("surrender", "确定认输？", "你将退出本局竞争。其余玩家可以继续，地契归还银行。", "认输",
          () => this.app.send({ type: "surrender" }));
    }
  }

  sendAction(payload) {
    if (this.pending || this.disconnected) return;
    if (!this.app.sendMonopolyAction({ ...payload, decision: this.state.decision })) {
      this.reconnect();
      showToast("连接中断，恢复后再试", "warn");
      return;
    }
    this.pending = payload.action;
    this.dock.setAttribute("aria-busy", "true");
    this.pendingTimer = setTimeout(() => {
      this.clearPending();
      this.app.send({ type: "monopoly_sync" });
      showToast("暂未收到回应，请检查连接或重试", "warn");
    }, 4000);
    sfx.play("click");
  }

  clearPending() {
    clearTimeout(this.pendingTimer);
    this.pending = null;
    this.dock.removeAttribute("aria-busy");
  }
}
