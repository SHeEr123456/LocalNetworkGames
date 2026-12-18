/**
 * monopolyFx.js：大富翁的"动作 → 动画"反馈层
 *
 * 分两层：
 *  1) Canvas 层（棋盘坐标 880×880）：飘字、扩散光环、金币飞行
 *  2) DOM 层（覆盖在棋盘上的 .mono-fx）：事件横幅、翻牌卡、全屏闪光、震屏
 *
 * 设计原则：
 *  - 每个游戏事件都有"看得见"的对应动作，且一眼能分辨是收入还是支出
 *  - 动画之间用 120~200ms 的错峰播放，不糊成一团
 *  - 仅有画布特效时请求动画帧；棋子、地块由 HarborBoard 单独驱动
 */

const KIND_COLOR = {
  gain: "#4ADE80",
  loss: "#F87171",
  gold: "#D9A441",
  info: "#E7EAEF",
  muted: "#99A1AD",
};

const now = () => performance.now();
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export class MonopolyFx {
  constructor({ layerEl, pointOf, cellSize = 80 }) {
    this.layer = layerEl;
    this.pointOf = pointOf; // (cellIndex) => { x, y } 逻辑坐标
    this.cell = cellSize;
    this.items = [];
    this._banner = null;
    this._card = null;
    this._timers = new Set();
    this.stageEl = layerEl?.parentElement || null;
  }

  get busy() {
    return this.items.length > 0;
  }

  clear() {
    this.items = [];
    this._timers.forEach((t) => clearTimeout(t));
    this._timers.clear();
    if (this.layer) this.layer.innerHTML = "";
    this._banner = null;
    this._card = null;
    this.stageEl?.classList.remove("fx-shake");
  }

  _later(fn, ms) {
    const id = setTimeout(() => {
      this._timers.delete(id);
      fn();
    }, ms);
    this._timers.add(id);
    return id;
  }

  /* ==================== Canvas 元素创建 ==================== */

  /** 飘字：格子中心上方浮起的 "+¥200" / "−¥120" / "买入" */
  float(cellIndex, { text, sub = "", kind = "info", delay = 0, lift = 12 } = {}) {
    const p = this.pointOf(cellIndex);
    if (!p) return;
    const start = now() + delay;
    this.items.push({
      type: "float",
      x: Math.min(this.cell * 10.3, Math.max(this.cell * .7, p.x)),
      y: p.y < this.cell ? p.y + this.cell : p.y - lift,
      sub,
      text,
      color: KIND_COLOR[kind] || KIND_COLOR.info,
      start,
      life: 1150,
    });
  }

  /** 扩散光环：落到格子 / 买地 / 盖房时的一圈扩散 */
  ring(cellIndex, { kind = "gold", delay = 0, size = 1 } = {}) {
    const p = this.pointOf(cellIndex);
    if (!p) return;
    this.items.push({
      type: "ring",
      x: p.x,
      y: p.y,
      color: KIND_COLOR[kind] || KIND_COLOR.gold,
      start: now() + delay,
      life: 760,
      size,
    });
  }

  /** 金币飞行：付租金时从付款方格子飞到收款方格子 */
  coins(fromCell, toCell, opts = {}) {
    const b = this.pointOf(toCell);
    if (!b) return;
    this._coins(fromCell, b, opts);
  }

  /** 金币飞向棋盘中央（银行） */
  coinsToCenter(fromCell, opts = {}) {
    this._coins(fromCell, { x: this.cell * 5.5, y: this.cell * 5.5 }, opts);
  }

  _coins(fromCell, target, { delay = 0, count = 9 } = {}) {
    const a = this.pointOf(fromCell);
    if (!a || !target) return;
    const start = now() + delay;
    for (let i = 0; i < count; i++) {
      const t = (i / count) * 260;
      this.items.push({
        type: "coin",
        ax: a.x,
        ay: a.y,
        bx: target.x,
        by: target.y,
        cx: (a.x + target.x) / 2 + (Math.random() - 0.5) * 60,
        cy: (a.y + target.y) / 2 - 90 - Math.random() * 50,
        start: start + t,
        life: 620,
        r: 3 + Math.random() * 2.2,
      });
    }
  }

  /* ==================== Canvas 绘制 ==================== */

  draw(ctx) {
    const t = now();
    if (!this.items.length) return;
    const alive = [];
    for (const it of this.items) {
      const k = (t - it.start) / it.life;
      if (k < 0) {
        alive.push(it); // 还没到出场时间
        continue;
      }
      if (k >= 1) continue;
      if (it.type === "float") this._drawFloat(ctx, it, k);
      else if (it.type === "ring") this._drawRing(ctx, it, k);
      else if (it.type === "coin") this._drawCoin(ctx, it, k);
      alive.push(it);
    }
    this.items = alive;
  }

  _drawFloat(ctx, it, k) {
    const e = easeOutCubic(k);
    const y = it.y - 46 * e;
    // 前 15% 弹性放大，最后 25% 淡出
    const pop = k < 0.15 ? 0.7 + 0.45 * easeOutBack(k / 0.15) : 1;
    const alpha = k > 0.72 ? 1 - (k - 0.72) / 0.28 : 1;

    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.translate(it.x, y);
    ctx.scale(pop, pop);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 18px system-ui, -apple-system, sans-serif";
    ctx.shadowColor = "rgba(0,0,0,.75)";
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = it.color;
    ctx.fillText(it.text, 0, 0);

    if (it.sub) {
      ctx.font = "600 11px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = "rgba(231,234,239,.82)";
      ctx.fillText(it.sub, 0, 16);
    }
    ctx.restore();
  }

  _drawRing(ctx, it, k) {
    const e = easeOutCubic(k);
    const { cell } = this;
    const base = (cell / 2) * 0.55;
    const r = base + (cell / 2) * 1.15 * e;
    const alpha = (1 - e) * 0.75;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = it.color;
    ctx.lineWidth = 3 * (1 - e) + 1;
    ctx.beginPath();
    ctx.arc(it.x, it.y, r * it.size, 0, Math.PI * 2);
    ctx.stroke();

    // 内圈实心微光，让落点"亮一下"
    ctx.globalAlpha = alpha * 0.35;
    ctx.fillStyle = it.color;
    ctx.beginPath();
    ctx.arc(it.x, it.y, base * 0.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawCoin(ctx, it, k) {
    const e = easeOutCubic(k);
    // 二次贝塞尔：起点 → 控制点 → 终点
    const x = (1 - e) * (1 - e) * it.ax + 2 * (1 - e) * e * it.cx + e * e * it.bx;
    const y = (1 - e) * (1 - e) * it.ay + 2 * (1 - e) * e * it.cy + e * e * it.by;

    ctx.save();
    ctx.globalAlpha = k > 0.8 ? 1 - (k - 0.8) / 0.2 : 0.95;
    const g = ctx.createRadialGradient(x, y - 1, 0, x, y, it.r * 2.4);
    g.addColorStop(0, "#FFE9B0");
    g.addColorStop(0.45, "#E7B94F");
    g.addColorStop(1, "rgba(217,164,65,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, it.r * 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#F2CB72";
    ctx.beginPath();
    ctx.arc(x, y, it.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /* ==================== DOM 层：横幅 / 卡牌 / 闪光 ==================== */

  /** 事件横幅：棋盘顶部滑入的一条，用于"发生了什么" */
  banner({ title, detail = "", kind = "info", icon = "", ms = 1900 } = {}) {
    const layer = this.layer;
    if (!layer) return;
    this._banner?.remove();

    const el = document.createElement("div");
    el.className = `fx-banner ${kind}`;
    el.innerHTML = `
      ${icon ? `<span class="fx-banner-icon">${icon}</span>` : ""}
      <span class="fx-banner-text"><b>${this._esc(title)}</b>${detail ? `<small>${this._esc(detail)}</small>` : ""}</span>
    `;
    layer.appendChild(el);
    this._banner = el;
    this._later(() => {
      el.classList.add("out");
      this._later(() => el.remove(), 260);
      if (this._banner === el) this._banner = null;
    }, ms);
  }

  /** 抽卡：中央翻牌，3D 入场后停留再翻回去 */
  card({ kind = "chance", kindName = "机会", text = "", playerName = "", ms = 2600 } = {}) {
    const layer = this.layer;
    if (!layer) return;
    this._card?.remove();

    const el = document.createElement("div");
    el.className = `fx-card-wrap ${kind}`;
    el.innerHTML = `
      <div class="fx-card">
        <div class="fx-card-inner">
          <span class="fx-card-kicker">${this._esc(kindName)}卡</span>
          <span class="fx-card-body">${this._esc(text)}</span>
          ${playerName ? `<span class="fx-card-who">${this._esc(playerName)} 抽取</span>` : ""}
        </div>
      </div>
    `;
    layer.appendChild(el);
    this._card = el;
    this._later(() => {
      el.classList.add("out");
      this._later(() => el.remove(), 320);
      if (this._card === el) this._card = null;
    }, ms);
  }

  /** 全屏一瞬闪光：买地成功金色、付钱红色、破产红色更重 */
  flash(kind = "gold", ms = 420) {
    const layer = this.layer;
    if (!layer) return;
    const el = document.createElement("div");
    el.className = `fx-flash ${kind}`;
    layer.appendChild(el);
    this._later(() => el.remove(), ms);
  }

  /** 震屏：大额支出 / 破产时让画面"顿"一下 */
  shake(ms = 320) {
    const stage = this.stageEl;
    if (!stage) return;
    stage.classList.remove("fx-shake");
    // 强制回流以便重复触发动画
    void stage.offsetWidth;
    stage.classList.add("fx-shake");
    this._later(() => stage.classList.remove("fx-shake"), ms);
  }

  _esc(text) {
    return String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  }
}
