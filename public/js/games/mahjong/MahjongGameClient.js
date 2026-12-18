/**
 * 麻将牌桌。服务端下发可执行的按钮和可打的牌，这里只负责摆牌和上报。
 * 动效只对比前后两手权威状态：横幅、短滑动、分数涨跌，不改变规则。
 */

import { sfx } from "../../core/sfx.js";
import { emoteIcon, tileBack, tileFace } from "./tileArt.js";

const HONOR = ["东", "南", "西", "北", "中", "发", "白"];
const SUIT = ["万", "筒", "条"];
const EMOTE = [
  ["egg", "扔鸡蛋"],
  ["tomato", "扔番茄"],
  ["coffee", "递咖啡"],
  ["flower", "递鲜花"],
];

function norm(tile) {
  return tile >= 100 ? tile - 100 : tile;
}

function tileLabel(tile) {
  const aka = tile >= 100;
  const n = norm(tile);
  if (n >= 34) return ["春", "夏", "秋", "冬", "梅", "兰", "竹", "菊"][n - 34] || "";
  if (n >= 27) return HONOR[n - 27] || "";
  return (aka ? "赤" : "") + (n % 9 + 1) + SUIT[Math.floor(n / 9)];
}

export class MahjongGameClient {
  constructor({ app, root }) {
    this.app = app;
    this.root = root;
    this.state = null;
    this.prev = null;
    this.fx = emptyFx();
    this.selected = null;
    this.pick = null;
    this.emoteAt = 0;
    this.onClick = (e) => this.handleClick(e);
    this.root.addEventListener("click", this.onClick);
  }

  destroy() {
    this.root.removeEventListener("click", this.onClick);
    this.root.innerHTML = "";
  }

  initWithState(state) {
    this.render(state);
  }

  onMahjongState(state) {
    this.render(state);
  }

  onGameRestarted(data) {
    if (data && data.gameState) this.render(data.gameState);
  }

  onGameOver() {
    if (this.state) this.render({ ...this.state, gameOver: true, matchOver: true });
  }

  render(state) {
    if (!state) return;
    if (this.prev && this.prev !== state) {
      const before = this.prev.you >= 0 ? this.prev.seats[this.prev.you]?.hand : null;
      const after = state.you >= 0 ? state.seats[state.you]?.hand : null;
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        this.selected = null;
        this.pick = null;
      }
    }
    this.fx = effects(this.prev, state);
    this.prev = state;
    this.state = state;
    if (this.fx.sound) sfx.play(this.fx.sound);
    const me = state.you >= 0 ? state.you : 0;
    const dir = state.dir || 1;
    const at = (step) => state.seats[(me + ((step * dir) % 4) + 4) % 4];
    this.root.querySelector(".mj-table")?.remove();
    this.root.querySelector(".mj-actions")?.remove();
    const table = el("div", "mj-table");
    table.append(this.seatView(at(2), "top", state));
    const mid = el("div", "mj-mid");
    mid.append(this.seatView(at(3), "left", state));
    mid.append(this.centerView(state));
    mid.append(this.seatView(at(1), "right", state));
    table.append(mid);
    table.append(this.seatView(at(0), "me", state, true));
    if (this.fx.banner) {
      const banner = el("div", "mj-banner");
      banner.textContent = this.fx.banner;
      table.append(banner);
    }
    const fx = this.ensureFx();
    this.root.insertBefore(table, fx);
    this.root.insertBefore(this.actionBar(state), fx);
  }

  ensureFx() {
    let fx = this.root.querySelector(".mj-fx");
    if (!fx) {
      fx = el("div", "mj-fx");
      this.root.append(fx);
    }
    return fx;
  }

  seatView(seat, place, state, mine) {
    const index = state.seats.indexOf(seat);
    const mineTurn = mine && state.phase === "play" && state.current === index;
    const box = el("section", `mj-seat is-${place}${state.current === index ? " is-turn" : ""}${mineTurn ? " is-me-turn" : ""}`);
    box.dataset.seat = String(index);
    const head = el("div", "mj-seat-head");
    const name = el("b", "mj-name");
    name.textContent = `${seat.wind}${seat.dealer ? " 庄" : ""} · ${seat.score}分`;
    head.append(name);
    const delta = this.fx.scores[index] || 0;
    if (delta) {
      const mark = el("em", `mj-delta ${delta > 0 ? "is-up" : "is-down"}`);
      mark.textContent = `${delta > 0 ? "+" : ""}${delta}`;
      head.append(mark);
    }
    const tags = el("span", "mj-tags");
    if (seat.riichi) tags.textContent += " 立直";
    if (seat.youjin) tags.textContent += ` 游${seat.youjin}`;
    if (seat.dingque != null) tags.textContent += ` 缺${SUIT[seat.dingque]}`;
    if (seat.huCount) tags.textContent += ` 胡${seat.huCount}`;
    head.append(tags);
    box.append(head);
    box.append(this.emoteRow(index));

    const melds = el("div", "mj-melds");
    const meldList = seat.melds || [];
    meldList.forEach((meld, meldIndex) => {
      const group = el("div", `mj-meld${this.fx.meld.has(index) && meldIndex === meldList.length - 1 ? " is-new" : ""}`);
      const closed = meld.type === "ankan";
      for (const tile of meld.tiles || []) group.append(this.tileNode(tile, state, { tiny: true, back: closed }));
      if (meld.type === "ankan") group.classList.add("is-an");
      melds.append(group);
    });
    for (const tile of seat.flowers || []) melds.append(this.tileNode(tile, state, { tiny: true, flower: true }));
    if (seat.baiShown) {
      const bai = el("span", "mj-bai");
      bai.textContent = `白×${seat.baiShown}`;
      melds.append(bai);
    }
    if (melds.childNodes.length) box.append(melds);

    const hand = el("div", "mj-hand");
    if (mine && seat.hand) {
      const drawnAt = seat.drawn == null ? -1 : seat.hand.lastIndexOf(seat.drawn);
      seat.hand.forEach((tile, tileIndex) => {
        if (tileIndex === drawnAt) return;
        hand.append(this.handTile(tile, tileIndex, state));
      });
      if (drawnAt >= 0) {
        const gap = el("span", `mj-drawn${this.fx.freshDraw ? " is-fresh" : ""}`);
        gap.append(this.handTile(seat.hand[drawnAt], drawnAt, state));
        hand.append(gap);
      }
    } else {
      const count = seat.hand ? seat.hand.length : seat.handCount || 0;
      if (seat.hand) {
        seat.hand.forEach((tile) => hand.append(this.tileNode(tile, state, { tiny: place !== "me" })));
      } else {
        for (let i = 0; i < count; i++) hand.append(this.tileNode(0, state, { tiny: place !== "me", back: true }));
      }
    }
    for (const tile of seat.huTiles || []) hand.append(this.tileNode(tile, state, { win: true }));
    box.append(hand);

    const river = el("div", "mj-river");
    const discards = seat.discards || [];
    discards.forEach((tile, tileIndex) => {
      const fresh = this.fx.river.has(index) && tileIndex === discards.length - 1;
      const node = this.tileNode(tile, state, { tiny: true, river: true });
      if (fresh) node.classList.add("is-slide", `is-from-${place}`);
      river.append(node);
    });
    if (river.childNodes.length) box.append(river);
    return box;
  }

  handTile(tile, index, state) {
    const legal = !state.actions?.canDiscard || (state.actions.legal || []).some((t) => t === tile);
    return this.tileNode(tile, state, {
      play: true,
      index,
      legal,
      selected: this.selected === index && this.pick == null,
    });
  }

  tileNode(tile, state, opts) {
    const node = el(opts.play ? "button" : "i", "mj-tile");
    if (opts.play) node.type = "button";
    const n = norm(tile);
    node.classList.toggle("is-aka", tile >= 100);
    node.classList.toggle("is-jin", !opts.back && state.jin != null && n === state.jin);
    node.classList.toggle("is-tiny", !!opts.tiny);
    node.classList.toggle("is-win", !!opts.win);
    node.classList.toggle("is-up", !!opts.selected);
    node.classList.toggle("is-dim", opts.play && opts.legal === false);
    if (opts.play) node.dataset.tile = String(tile);
    if (opts.index != null) node.dataset.index = String(opts.index);
    node.title = opts.back ? "牌背" : tileLabel(tile);
    node.append(opts.back ? tileBack() : tileFace(tile));
    return node;
  }

  emoteRow(index) {
    const row = el("div", "mj-emotes");
    for (const [item, label] of EMOTE) {
      const button = el("button", "mj-emote");
      button.type = "button";
      button.dataset.emote = item;
      button.dataset.target = String(index);
      button.title = label;
      button.append(emoteIcon(item));
      row.append(button);
    }
    return row;
  }

  onEmote(data) {
    this.playEmote(data);
  }

  sendEmote(item, target) {
    const now = Date.now();
    if (now - this.emoteAt < 700) return;
    this.emoteAt = now;
    this.app.send({ type: "mahjong_emote", item, target });
  }

  playEmote(data) {
    const item = data && data.item;
    const table = this.root.querySelector(".mj-table");
    const fx = this.ensureFx();
    const from = table?.querySelector(`[data-seat="${data.from}"]`);
    const to = table?.querySelector(`[data-seat="${data.target}"]`);
    if (!table || !from || !to || !EMOTE.some(([id]) => id === item)) return;
    const rootBox = this.root.getBoundingClientRect();
    const start = from.getBoundingClientRect();
    const end = to.getBoundingClientRect();
    const x1 = start.left + start.width / 2 - rootBox.left;
    const y1 = start.top + start.height / 2 - rootBox.top;
    const x2 = end.left + end.width / 2 - rootBox.left;
    const y2 = end.top + 36 - rootBox.top;
    const node = emoteIcon(item);
    node.classList.add("mj-flight");
    node.style.left = `${x1}px`;
    node.style.top = `${y1}px`;
    fx.append(node);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const arc = item === "egg" || item === "tomato" ? -48 : -28;
    const thrown = item === "egg" || item === "tomato";
    sfx.play(thrown ? "step" : "coin");
    const anim = node.animate(
      [
        { transform: "translate(-50%, -50%) scale(.55) rotate(-12deg)" },
        { transform: `translate(calc(-50% + ${dx / 2}px), calc(-50% + ${dy / 2 + arc}px)) scale(1.2) rotate(8deg)`, offset: 0.55 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1) rotate(${thrown ? 20 : 0}deg)` },
      ],
      { duration: 560, easing: "cubic-bezier(.2,.65,.2,1)", fill: "forwards" },
    );
    anim.finished.then(() => {
      node.style.left = `${x2}px`;
      node.style.top = `${y2}px`;
      const hit = emoteIcon(item);
      hit.classList.add("mj-hit");
      to.append(hit);
      window.setTimeout(() => hit.remove(), 1400);
      return node.animate(
        thrown
          ? [{ transform: "translate(-50%, -50%) scale(1)", opacity: 1 }, { transform: "translate(-50%, -50%) scale(1.8)", opacity: 0 }]
          : [{ transform: "translate(-50%, -50%) scale(1)", opacity: 1 }, { transform: "translate(-50%, -90%) scale(1.1)", opacity: 0 }],
        { duration: 380, easing: "ease-out", fill: "forwards" },
      ).finished;
    }).then(() => node.remove()).catch(() => node.remove());
  }

  centerView(state) {
    const box = el("div", "mj-center");
    const title = el("div", "mj-variant");
    title.textContent = state.variantName || "麻将";
    const round = el("div", "mj-round");
    round.textContent = state.roundText || "";
    const info = el("div", "mj-info");
    const bits = [];
    if (state.gameStarted) bits.push(`余 ${state.wallCount} 张`);
    if (state.jin != null) bits.push(`金 ${tileLabel(state.jin)}`);
    if (state.lian > 1) bits.push(`连庄 ×${state.lian}`);
    if (state.sticks) bits.push(`立直棒 ${state.sticks}`);
    if ((state.doraIndicators || []).length) {
      bits.push(`宝牌 ${state.doraIndicators.map(tileLabel).join(" ")}`);
    }
    info.textContent = bits.join("  ·  ");
    box.append(title, round, info);
    if (state.phase === "waiting") {
      const wait = el("p", "mj-wait");
      const n = (state.seats || []).filter((s) => s.online).length;
      wait.textContent = `等待玩家入座（${n}/4）`;
      box.append(wait);
    }
    if (state.result) {
      const settled = state.phase === "handend" || state.phase === "matchend" || state.matchOver;
      const result = el("div", `mj-result${settled ? " is-settle" : ""}`);
      const h = el("strong");
      h.textContent = state.result.title || "";
      result.append(h);
      for (const line of state.result.lines || []) result.append(scoreLine(line));
      if (state.matchOver) {
        const ranked = state.seats
          .map((seat) => seat)
          .sort((a, b) => b.score - a.score);
        ranked.forEach((seat, rank) => {
          const p = el("p");
          p.textContent = `${rank + 1}. ${seat.wind} ${seat.score}分`;
          result.append(p);
        });
      }
      box.append(result);
    }
    const log = el("div", "mj-log");
    for (const line of state.log || []) {
      const p = el("p");
      p.textContent = line;
      log.append(p);
    }
    box.append(log);
    if (state.settingLines) {
      const detail = el("details", "mj-rules");
      const sum = el("summary");
      sum.textContent = "本桌规则";
      detail.append(sum);
      const note = el("p");
      note.textContent = state.note || "";
      detail.append(note);
      for (const line of state.settingLines) {
        const p = el("p");
        p.textContent = line;
        detail.append(p);
      }
      box.append(detail);
    }
    return box;
  }

  actionBar(state) {
    const bar = el("div", "mj-actions");
    const actions = state.actions || {};
    for (const btn of actions.buttons || []) {
      const node = el("button", `${actClass(btn)}${this.fx.pop ? " is-pop" : ""}`);
      node.type = "button";
      node.textContent = btn.label;
      node.dataset.act = JSON.stringify(btn);
      bar.append(node);
    }
    if (this.pick) {
      const tip = el("span", "mj-tip");
      tip.textContent = this.pick === "riichi" ? "选一张听牌打出，立直" : this.pick === "youjin" ? "选一张打出并游金" : "选一张打出后听金";
      bar.append(tip);
    } else if (actions.canDiscard) {
      const tip = el("span", "mj-tip");
      tip.textContent = "轮到你出牌 · 点牌弹起，再点一次打出";
      bar.append(tip);
    }
    if (!bar.childNodes.length) {
      const tip = el("span", "mj-tip");
      tip.textContent = state.phase === "play" ? "等待其他玩家" : "";
      if (tip.textContent) bar.append(tip);
    }
    return bar;
  }

  handleClick(e) {
    const emote = e.target.closest("[data-emote]");
    if (emote) {
      this.sendEmote(emote.dataset.emote, Number(emote.dataset.target));
      return;
    }
    const act = e.target.closest("[data-act]");
    if (act) {
      const btn = JSON.parse(act.dataset.act);
      if (btn.pick) {
        this.pick = btn.action;
        this.selected = null;
        this.render(this.state);
        return;
      }
      if (btn.action === "dingque") this.send({ action: "dingque", suit: btn.suit });
      else if (btn.action === "chi") this.send({ action: "chi", tiles: btn.tiles });
      else if (btn.action === "kan") this.send({ action: "kan", kind: btn.kind, tile: btn.tile });
      else this.send({ action: btn.action });
      this.pick = null;
      this.selected = null;
      return;
    }
    const tile = e.target.closest("[data-tile]");
    if (!tile || !this.state) return;
    const id = Number(tile.dataset.tile);
    const index = Number(tile.dataset.index);
    if (this.pick) {
      const allow = this.pick === "riichi" ? this.state.actions.riichiTiles : this.pick === "youjin" ? this.state.actions.youjinTiles : this.state.actions.legal;
      if ((allow || []).some((t) => t === id)) {
        this.send({ action: this.pick, tile: id });
        this.pick = null;
        this.selected = null;
      }
      return;
    }
    if (!this.state.actions?.canDiscard) return;
    const allow = this.state.actions.legal || [];
    if (!allow.some((t) => t === id)) return;
    if (this.selected === index) {
      this.send({ action: "discard", tile: id });
      this.selected = null;
      return;
    }
    this.selected = index;
    sfx.play("click");
    this.render(this.state);
  }

  send(payload) {
    this.app.sendMahjongAction(payload);
  }
}

function el(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function emptyFx() {
  return { river: new Set(), meld: new Set(), scores: [0, 0, 0, 0], freshDraw: false, pop: false, banner: "", sound: "" };
}

function effects(prev, next) {
  const fx = emptyFx();
  if (!prev || prev === next || !next.seats) return fx;
  const lines = freshLines(prev.log, next.log);
  next.seats.forEach((seat, index) => {
    const before = prev.seats[index];
    if (!before) return;
    fx.scores[index] = seat.score - before.score;
    if ((seat.discards || []).length > (before.discards || []).length) fx.river.add(index);
    const melds = seat.melds || [];
    const old = before.melds || [];
    if (melds.length > old.length) fx.meld.add(index);
    else if (melds.length && old.length === melds.length) {
      const grown = (melds[melds.length - 1].tiles || []).length > (old[old.length - 1].tiles || []).length;
      if (grown) fx.meld.add(index);
    }
  });
  if (next.you >= 0) {
    const drawn = next.seats[next.you]?.drawn;
    const prevDrawn = prev.seats[next.you]?.drawn;
    fx.freshDraw = drawn != null && drawn !== prevDrawn;
  }
  const prevButtons = (prev.actions?.buttons || []).map((btn) => btn.label).join("|");
  const nextButtons = (next.actions?.buttons || []).map((btn) => btn.label).join("|");
  fx.pop = !!nextButtons && nextButtons !== prevButtons;
  fx.banner = bannerOf(lines, prev, next);
  fx.sound = soundOf(lines, prev, next, fx.banner);
  return fx;
}

function freshLines(prevLog, nextLog) {
  const older = prevLog || [];
  const newer = nextLog || [];
  let overlap = 0;
  const max = Math.min(older.length, newer.length);
  for (let count = max; count >= 0; count--) {
    let same = true;
    for (let i = 0; i < count; i++) {
      if (older[older.length - count + i] !== newer[i]) {
        same = false;
        break;
      }
    }
    if (same) {
      overlap = count;
      break;
    }
  }
  return newer.slice(overlap);
}

function bannerOf(lines, prev, next) {
  const title = next.result?.title || "";
  const winNew = title && title !== prev.result?.title;
  const settled = next.phase === "handend" || next.phase === "matchend";
  if (winNew && (settled || /胡|自摸|游金|双游|三游|三金|八张|抢|番|满贯|流局/.test(title))) {
    const selfWin = /自摸|天胡|游金|双游|三游|三金|八张|抢金/.test(title);
    if (!selfWin && next.lastDiscard && /平胡|抢杠|荣/.test(title)) {
      return `${title} ${tileLabel(next.lastDiscard.tile)}`;
    }
    return title;
  }
  let tile = "";
  let call = "";
  for (const line of lines) {
    let matched = line.match(/^(东|南|西|北)家打出 (.+)$/);
    if (matched) tile = matched[2];
    matched = line.match(/^(东|南|西|北)家(双立直|立直)$/);
    if (matched) call = `${matched[1]}家 ${matched[2]}${tile ? ` ${tile}` : ""}`;
    matched = line.match(/^(东|南|西|北)家碰 (.+)$/);
    if (matched) call = `${matched[1]}家 碰 ${matched[2]}`;
    matched = line.match(/^(东|南|西|北)家(暗杠|明杠|补杠)(?:\s*(.*))?$/);
    if (matched) call = `${matched[1]}家 ${matched[2]}${matched[3] ? ` ${matched[3]}` : ""}`;
    matched = line.match(/^(东|南|西|北)家宣告(游金|三金游)$/);
    if (matched) call = `${matched[1]}家 ${matched[2]}`;
    matched = line.match(/^(东|南|西|北)家打出金牌，进入(双游|三游|游金)$/);
    if (matched) call = `${matched[1]}家 ${matched[2]}`;
  }
  return call;
}

function soundOf(lines, prev, next, banner) {
  const you = next.you;
  const delta = you >= 0 && prev.seats?.[you] ? next.seats[you].score - prev.seats[you].score : 0;
  const title = next.result?.title || "";
  const settled = next.phase === "handend" || next.phase === "matchend";
  const winNew = title && title !== prev.result?.title && (settled || /胡|自摸|游金|双游|三游|三金|八张|抢|番|满贯/.test(title));
  if (winNew) {
    if (delta > 0) return "win";
    if (delta < 0) return "lose";
    return "card";
  }
  if (/立直|游金|双游|三游/.test(banner)) return "card";
  if (/碰|杠/.test(banner) || lines.some((line) => /家(碰 |吃 |暗杠|明杠|补杠)/.test(line))) return "build";
  const claim = (buttons) => (buttons || []).some((btn) => ["hu", "pon", "chi", "kan"].includes(btn.action));
  if (claim(next.actions?.buttons) && !claim(prev.actions?.buttons)) return "turn";
  const myTurn = next.phase === "play" && next.current === you && next.actions?.canDiscard;
  const wasTurn = prev.phase === "play" && prev.current === you && prev.actions?.canDiscard;
  if (myTurn && !wasTurn) return "turn";
  if (lines.some((line) => /家打出 /.test(line))) return "step";
  if (delta > 0) return "gain";
  if (delta < 0) return "pay";
  return "";
}

function actClass(btn) {
  if (["hu", "tianhu", "qiangjin", "sanjin", "flower"].includes(btn.action)) return "mj-act is-hu";
  if (btn.action === "pass") return "mj-act is-ghost";
  if (btn.action === "riichi" || btn.action === "youjin") return "mj-act is-call";
  return "mj-act";
}

function scoreLine(line) {
  const p = el("p");
  const matched = String(line).match(/([+-]\d+)\s*$/);
  if (!matched) {
    p.textContent = line;
    return p;
  }
  p.textContent = String(line).slice(0, matched.index);
  const mark = el("b", matched[1].startsWith("-") ? "is-down" : "is-up");
  mark.textContent = matched[1];
  p.append(mark);
  return p;
}
