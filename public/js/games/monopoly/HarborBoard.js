import { fitCanvas, onCanvasResize } from "../../core/canvasFit.js";
import { sfx } from "../../core/sfx.js";
import { MonopolyFx } from "./monopolyFx.js";
import { die, icon, ink, landmark, mascot } from "./islandArt.js";
import { actors, escape, fullName, rent, stopName, tax, tint, yuan } from "./islandState.js";

const SIDE = 11;
const CELL = 80;
const SIZE = SIDE * CELL;
const offset = (x) => `${x * 100 / SIDE}cqw`;

// 起点在右下。格子、特效、棋子、经过的拐角共用同一套坐标。
function grid(i) {
  if (i < 10) return [10 - i, 10];
  if (i < 20) return [0, 20 - i];
  if (i < 30) return [i - 20, 0];
  return [10, i - 30];
}

function tileLabel(s, cell) {
  const info = s.properties[cell.index];
  if (info) {
    if (info.mortgaged) return "已抵押";
    return cell.type === "utility" ? `×${info.rent}` : `租 ${info.rent}`;
  }
  if (cell.price) return `¥${cell.price}`;
  if (cell.type === "tax") return `−${tax(s, cell)}`;
  return "";
}

function tileContent(s, c) {
  const info = s.properties[c.index];
  const owner = s.players[info?.ownerId];
  const holding = owner ? `<span class="m-flag">${owner.name[0]}</span>` : "";
  const level = info?.houses ? `<span class="m-level">${info.houses === 5 ? "旅" : info.houses}</span>` : "";
  const label = tileLabel(s, c);
  return `${holding}${level}${landmark(c)}<b>${escape(stopName(c))}</b>${label ? `<small>${label}</small>` : ""}`;
}

// 靠棋盘内缘落子，把站名、租金和产权标记留在外圈。多人同格时排成两行。
function anchor(index, slot = 0, count = 1) {
  const [x, y] = grid(index);
  const spread = count < 2 ? 0 : count === 3 && slot === 2 ? 0 : (slot % 2 ? .22 : -.22);
  const depth = count < 3 ? 0 : (slot < 2 ? -.19 : .19);
  // 四角直接用棋子替代地标图标。避免四人出发时盖住鼓浪屿、双子塔。
  if (index % 10 === 0) {
    return { x: x + .5 + spread, y: y + .39 + depth, size: count === 1 ? .83 : count === 2 ? .69 : .57 };
  }
  const nudge = (n) => n === 0 ? 1.21 : n === 10 ? 9.79 : n === 1 ? 1.74 : n === 9 ? 9.26 : n + .5;
  const vertical = x === 0 || x === 10;
  return {
    x: nudge(x) + (vertical ? depth : spread),
    y: nudge(y) + (vertical ? spread : depth),
    size: count === 1 ? 1 : count === 2 ? .76 : .65,
  };
}

// 棋盘是正方形，两轴都用棋盘宽度定位。逐帧只改变合成属性，避免每一跳重新布局。
const pose = ({ x, y, size }, rotation = 0, opacity = 1) => ({
  opacity,
  transform: `translate(${offset(x)}, ${offset(y)}) translate(-50%, -50%) rotate(${rotation}deg) scale(${size})`,
});

function seat(s, p) {
  const group = s.order.filter((id) => s.players[id]?.position === p.position);
  return anchor(p.position, group.indexOf(p.id), group.length);
}

function travel(from, to, trail) {
  const frames = [pose(from)];
  let last = from;
  for (const part of trail) {
    const dir = part.kind === "back" ? -1 : 1;
    const fly = part.kind === "car" || part.steps > 14;
    for (let step = fly ? part.steps : 1; step <= part.steps; step++) {
      const index = (part.from + dir * step + 40) % 40;
      const dest = anchor(index);
      if (fly) {
        frames.push(pose({ ...last, size: .42 }, -15, .2), pose({ ...dest, size: .42 }, 15, .2));
      } else {
        frames.push(pose({
          x: (last.x + dest.x) / 2, y: (last.y + dest.y) / 2 - .19, size: 1.08,
        }, (step % 2 ? 9 : -9) * dir));
      }
      frames.push(pose(dest));
      last = dest;
    }
  }
  frames.push(pose(to));
  return frames;
}

export class HarborBoard {
  constructor(root) {
    this.tiles = root.querySelector("#monoTiles");
    this.pawns = root.querySelector("#monoPawns");
    this.dice = root.querySelector("#monoDice");
    this.canvas = root.querySelector("#monopolyCanvas");
    this.ctx = this.canvas.getContext("2d");
    this.fx = new MonopolyFx({
      layerEl: root.querySelector("#monoFx"),
      cellSize: CELL,
      pointOf: (index) => {
        const [x, y] = grid(index);
        return { x: (x + .5) * CELL, y: (y + .5) * CELL };
      },
    });
    this.resize = onCanvasResize(() => this.fit(), this.canvas);
    this.pieces = new Map();
    this.frame = 0;
  }

  fit() {
    if (this.ctx) fitCanvas(this.canvas, this.ctx, SIZE, SIZE);
  }

  init(s) {
    this.stop();
    this.pieces.clear();
    this.pawns.replaceChildren();
    this.tiles.replaceChildren(...s.board.map((c) => {
      const el = document.createElement("button");
      const [x, y] = grid(c.index);
      el.type = "button";
      el.className = `m-stop ${c.type}${c.index % 10 === 0 ? " corner" : ""}`;
      el.dataset.inspect = c.index;
      el.style.gridArea = `${y + 1} / ${x + 1}`;
      el.style.setProperty("--line", tint(c));
      return el;
    }));
    this.fit();
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.fx.clear();
    this.ctx?.clearRect(0, 0, SIZE, SIZE);
    for (const piece of this.pieces.values()) piece.getAnimations?.().forEach((a) => a.cancel());
    this.dice.classList.remove("rolled");
  }

  destroy() {
    this.stop();
    this.resize();
    this.pieces.clear();
    this.tiles.replaceChildren();
    this.pawns.replaceChildren();
    this.dice.replaceChildren();
  }

  highlight(s, selected, bus) {
    const current = s.players[s.order[s.currentIndex]];
    for (const el of this.tiles.children) {
      const index = Number(el.dataset.inspect);
      el.setAttribute("aria-pressed", String(index === selected));
      const distance = current && (index - current.position + 40) % 40;
      if (bus && distance > 0 && distance <= 3) el.dataset.steps = distance;
      else delete el.dataset.steps;
    }
  }

  update(s, prev, selected, bus, motion) {
    const rolled = prev && s.rollSeq !== prev.rollSeq;
    const active = actors(s);
    for (const c of s.board) {
      const el = this.tiles.children[c.index];
      const info = s.properties[c.index];
      const owner = s.players[info?.ownerId];
      const mark = [owner?.color, info?.houses, info?.mortgaged, tileLabel(s, c)].join("/");
      if (el.dataset.mark !== mark) {
        el.dataset.mark = mark;
        el.innerHTML = tileContent(s, c);
        el.classList.toggle("owned", !!owner);
        el.classList.toggle("pledged", !!info?.mortgaged);
        el.style.setProperty("--owner", ink[owner?.color] || "transparent");
      }
      const here = s.order.map((id) => s.players[id]).filter((p) => p.position === c.index);
      const turn = here.find((p) => active.includes(p.id));
      el.classList.toggle("occupied", !!here.length);
      el.style.setProperty("--visitor", ink[(turn || here[0])?.color] || "transparent");
      const detail = owner
        ? `${owner.name} · ${info.mortgaged ? "已抵押" : "租金 " + rent(c, info.rent)}`
        : c.price ? `地价 ${yuan(c.price)}` : "";
      const label = [fullName(c), detail, here.map((p) => p.name).join("、")].filter(Boolean).join(" · ");
      el.title = label;
      el.setAttribute("aria-label", label);
    }
    this.highlight(s, selected, bus);
    if (!prev || rolled) {
      const r = s.lastRoll;
      const dice = r?.dice || [3, 4];
      const who = s.players[r?.id]?.name || "";
      const result = r ? `${who} · ${r.bus ? "巴士 " : ""}${r.steps} 步` : "";
      this.dice.innerHTML = r?.bus
        ? `<div class="m-bus-ride">${icon("bus")}<b>+${r.steps}</b></div>`
        : `<div class="m-dice-pair">${die(dice[0])}${die(dice[1])}</div>`;
      if (result) this.dice.insertAdjacentHTML("beforeend", `<span class="m-roll-note">${escape(result)}</span>`);
      this.dice.setAttribute("aria-label", r ? result : "等待出发");
      this.dice.classList.toggle("rolled", !!rolled && motion);
    }

    for (const [id, el] of this.pieces) {
      if (s.order.includes(id)) continue;
      el.remove();
      this.pieces.delete(id);
    }
    for (const id of s.order) {
      const p = s.players[id];
      let el = this.pieces.get(id);
      if (!el) {
        el = document.createElement("div");
        el.className = "m-pawn";
        el.style.setProperty("--player", ink[p.color]);
        el.innerHTML = mascot(p.color);
        this.pawns.append(el);
        this.pieces.set(id, el);
      }
      const target = seat(s, p);
      el.dataset.position = p.position;
      el.classList.toggle("at-corner", p.position % 10 === 0);
      el.classList.toggle("at-edge", p.position < 10 || p.position > 20 && p.position < 30);
      el.classList.toggle("current", active.includes(id));
      // 底层样式永远是服务器落点。动画只是短暂覆盖；被取消、掉帧、切后台都不需要回调解锁。
      Object.assign(el.style, pose(target));
      if (rolled && s.lastRoll?.id === id && prev.players[id]) {
        el.getAnimations?.().forEach((a) => a.cancel());
        if (motion && el.animate) {
          const path = travel(seat(prev, prev.players[id]), target, p.trail || []);
          const duration = Math.min(820, Math.max(240, path.length * 53));
          el.animate(path, { duration, easing: "ease-in-out" });
          this.fx.ring(p.position, { delay: duration - 100 });
        }
      }
    }
    if (prev) this.feedback(s, prev, motion);
  }

  feedback(s, prev, motion) {
    const rolled = prev.rollSeq !== s.rollSeq;
    const card = s.lastCard && s.lastCard.seq !== prev.lastCard?.seq;
    const changed = Object.values(s.properties).find((info) => {
      const old = prev.properties[info.cellIndex];
      return !old || info.houses !== old.houses || info.mortgaged !== old.mortgaged;
    });
    const people = Object.values(s.players).filter((p) => prev.players[p.id]);
    const payer = people.find((p) => p.rentPaid > prev.players[p.id].rentPaid);
    const receiver = people.find((p) => p.rentEarned > prev.players[p.id].rentEarned);
    const out = people.find((p) => p.bankrupt && !prev.players[p.id].bankrupt);
    const lines = s.log.slice(Math.max(0, s.log.length - (s.logSeq - prev.logSeq)));
    const event = lines.find((t) => /赢下互动|这一轮不能出门|超时，|平局，再出一次|再平，/.test(t));
    const reveal = lines.find((t) => /出(石头|剪刀|布)|点。.*更大/.test(t));
    const worker = people.find((p) => p.inCompany && !prev.players[p.id].inCompany);
    const tax = rolled && lines.find((t) => t.startsWith("缴纳"));
    if (rolled) sfx.play(s.lastRoll.bus ? "select" : "dice");
    if (card) sfx.play("card");
    if (worker) sfx.play("jail");
    if (payer || tax) sfx.play("pay");
    if (out) sfx.play("bankrupt");
    if (changed && !out) {
      const prevDeed = prev.properties[changed.cellIndex];
      const build = prevDeed && changed.houses > prevDeed.houses;
      const sell = prevDeed && changed.houses < prevDeed.houses;
      const sound = !prevDeed ? "buy" : build ? "build" : sell ? "sell" : changed.mortgaged ? "mortgage" : "coin";
      sfx.play(sound);
      if (motion) {
        const who = s.players[changed.ownerId];
        const action = !prevDeed ? "购入" : build ? "升级" : sell ? "卖房" : changed.mortgaged ? "抵押" : "赎回";
        const index = changed.cellIndex;
        this.fx.banner({ title: `${who.name}${action} · ${fullName(s.board[index])}`, kind: "gold", icon: icon("house"), ms: 1150 });
        this.fx.ring(index, { size: 1.2 });
        this.tiles.children[index].animate?.(
          [{ transform: "scale(.92)" }, { transform: "scale(1.1)" }, { transform: "scale(1)" }], 400,
        );
      }
    }
    if (!motion || s.gameOver) return;
    if (card) this.fx.card({ ...s.lastCard, ms: 2100 });
    else if (out) this.fx.banner({ title: `${out.name}已出局`, kind: "error", ms: 1700 });
    else if (worker) this.fx.banner({ title: `${worker.name}去公司加班 · 下轮休息`, kind: "warn", ms: 1700 });
    else if (tax) this.fx.banner({ title: tax, kind: "warn", icon: icon("coin"), ms: 1400 });
    else if (event) this.fx.banner({ title: event, detail: reveal, kind: reveal ? "gold" : "info", ms: reveal ? 2400 : 1700 });
    else if (payer && receiver) {
      this.fx.banner({
        title: `${payer.name}支付 ${yuan(payer.rentPaid - prev.players[payer.id].rentPaid)} 租金给${receiver.name}`,
        kind: "gold", icon: icon("coin"), ms: 1500,
      });
    }
    if (payer && receiver) this.fx.coins(payer.position, receiver.position, { delay: 280 });
    if (tax) this.fx.coinsToCenter(s.players[s.lastRoll.id].position, { delay: 320, count: 6 });
    for (const p of people) {
      // 被超价时解冻不是收入；成交时才将冻结款算作实际支出。
      const escrow = prev.pendingAuction?.highBidderId === p.id ? prev.pendingAuction.highBid : 0;
      const delta = p.cash - prev.players[p.id].cash - escrow;
      if (!delta || p.bankrupt || s.pendingAuction) continue;
      this.fx.float(p.position, {
        text: (delta > 0 ? "+" : "−") + yuan(Math.abs(delta)), kind: delta > 0 ? "gain" : "loss",
        delay: rolled ? 450 : 50,
      });
    }
    if (this.fx.busy && !this.frame) this.draw();
  }

  draw() {
    this.frame = 0;
    if (!this.ctx) return;
    this.ctx.clearRect(0, 0, SIZE, SIZE);
    if (!this.fx.busy) return;
    this.fx.draw(this.ctx);
    this.frame = requestAnimationFrame(() => this.draw());
  }
}
