/**
 * sfx.js：极简 WebAudio 合成音效
 *
 * 为什么不用音频文件：整个项目零构建、零外链资源，纯合成音可避免加载延迟，
 * 也能按动作"演奏"出不同情绪（买地向上、付租金向下、抽卡琶音）。
 *
 * 用法：
 *   import { sfx } from "../../core/sfx.js";
 *   sfx.play("dice");
 *   sfx.setEnabled(false);
 *
 * 注意：浏览器要求音频上下文在用户手势后才能出声。第一次点击/触摸时
 * 会自动 unlock，未解锁前 play() 静默失败，不会报错。
 */

const NOTE = { C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392, A4: 440, B4: 493.88 };

class Sfx {
  constructor() {
    this.enabled = true;
    this.ac = null;
    this.master = null;
    this._noiseBuf = null;
    this._unlocked = false;
  }

  /** 创建/恢复音频上下文（必须在用户手势内调用才可靠出声） */
  unlock() {
    const ac = this._ensure();
    if (ac && ac.state === "suspended") ac.resume().catch(() => {});
    this._unlocked = !!(ac && ac.state === "running");
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!on) return;
    this.unlock();
  }

  _ensure() {
    if (this.ac) return this.ac;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      this.ac = new AC();
      this.master = this.ac.createGain();
      this.master.gain.value = 0.3;
      this.master.connect(this.ac.destination);
    } catch {
      this.ac = null;
    }
    return this.ac;
  }

  _noise() {
    const ac = this.ac;
    if (!ac) return null;
    if (!this._noiseBuf) {
      const len = Math.floor(ac.sampleRate * 0.4);
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this._noiseBuf = buf;
    }
    return this._noiseBuf;
  }

  /**
   * 一个音
   * @param {number} freq 频率 Hz
   * @param {object} o dur/type/gain/at/slide(滑到该频率)
   */
  tone(freq, { dur = 0.12, type = "sine", gain = 0.5, at = 0, slide = null } = {}) {
    const ac = this.ac;
    if (!ac) return;
    const t = ac.currentTime + at;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** 噪声（骰子、锤子、纸张） */
  noise({ dur = 0.08, gain = 0.3, at = 0, hp = 500 } = {}) {
    const ac = this.ac;
    const buf = this._noise();
    if (!ac || !buf) return;
    const t = ac.currentTime + at;
    const src = ac.createBufferSource();
    src.buffer = buf;
    const filter = ac.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = hp;
    filter.Q.value = 1.2;
    const g = ac.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur);
  }

  play(name) {
    if (!this.enabled) return;
    const ac = this._ensure();
    if (!ac) return;
    if (ac.state === "suspended") ac.resume().catch(() => {});

    switch (name) {
      /* ---- 基础交互 ---- */
      case "click":
        this.tone(760, { dur: 0.05, type: "triangle", gain: 0.28 });
        break;
      case "select":
        this.tone(660, { dur: 0.07, type: "triangle", gain: 0.32 });
        this.tone(990, { dur: 0.06, type: "triangle", gain: 0.14, at: 0.045 });
        break;
      case "invalid":
      case "error":
        this.tone(190, { dur: 0.1, type: "square", gain: 0.22 });
        this.tone(150, { dur: 0.12, type: "square", gain: 0.16, at: 0.09 });
        break;

      /* ---- 骰子与走格 ---- */
      case "dice":
        this.noise({ dur: 0.05, gain: 0.22, hp: 2200, at: 0 });
        this.noise({ dur: 0.05, gain: 0.2, hp: 1800, at: 0.07 });
        this.noise({ dur: 0.07, gain: 0.18, hp: 1400, at: 0.15 });
        this.tone(520, { dur: 0.05, type: "triangle", gain: 0.15, at: 0.15 });
        break;
      case "step":
        this.tone(1150, { dur: 0.028, type: "square", gain: 0.09 });
        break;

      /* ---- 金钱 ---- */
      case "coin":
        this.tone(1046, { dur: 0.07, type: "triangle", gain: 0.3 });
        this.tone(1568, { dur: 0.1, type: "triangle", gain: 0.18, at: 0.055 });
        break;
      case "gain":
        this.tone(NOTE.E4, { dur: 0.1, type: "triangle", gain: 0.32 });
        this.tone(NOTE.G4, { dur: 0.1, type: "triangle", gain: 0.3, at: 0.07 });
        this.tone(NOTE.B4, { dur: 0.18, type: "triangle", gain: 0.26, at: 0.14 });
        break;
      case "pay":
        this.tone(NOTE.G4, { dur: 0.11, type: "sawtooth", gain: 0.16 });
        this.tone(NOTE.E4, { dur: 0.12, type: "sawtooth", gain: 0.16, at: 0.09 });
        this.tone(NOTE.C4, { dur: 0.2, type: "sawtooth", gain: 0.14, at: 0.18 });
        break;

      /* ---- 买地 / 盖房 / 卖房 / 抵押 ---- */
      case "buy":
        this.tone(NOTE.C4, { dur: 0.1, type: "triangle", gain: 0.3 });
        this.tone(NOTE.E4, { dur: 0.1, type: "triangle", gain: 0.3, at: 0.09 });
        this.tone(NOTE.G4, { dur: 0.22, type: "triangle", gain: 0.28, at: 0.18 });
        this.noise({ dur: 0.05, gain: 0.1, hp: 3200, at: 0.02 });
        break;
      case "build":
        this.noise({ dur: 0.06, gain: 0.26, hp: 900 });
        this.tone(180, { dur: 0.09, type: "square", gain: 0.2, slide: 120 });
        this.tone(392, { dur: 0.1, type: "triangle", gain: 0.22, at: 0.08 });
        this.noise({ dur: 0.05, gain: 0.2, hp: 1100, at: 0.16 });
        break;
      case "sell":
        this.tone(NOTE.G4, { dur: 0.09, type: "triangle", gain: 0.26 });
        this.tone(NOTE.D4, { dur: 0.14, type: "triangle", gain: 0.22, at: 0.08 });
        break;
      case "mortgage":
        this.noise({ dur: 0.1, gain: 0.16, hp: 700 });
        this.tone(300, { dur: 0.16, type: "sawtooth", gain: 0.14, slide: 200 });
        break;

      /* ---- 卡牌 / 事件 ---- */
      case "card":
        this.tone(NOTE.C4, { dur: 0.09, type: "triangle", gain: 0.24 });
        this.tone(NOTE.E4, { dur: 0.09, type: "triangle", gain: 0.24, at: 0.07 });
        this.tone(NOTE.G4, { dur: 0.09, type: "triangle", gain: 0.24, at: 0.14 });
        this.tone(NOTE.C4 * 2, { dur: 0.2, type: "triangle", gain: 0.22, at: 0.21 });
        break;
      case "jail":
        this.tone(220, { dur: 0.24, type: "sawtooth", gain: 0.2, slide: 160 });
        this.tone(164, { dur: 0.3, type: "sawtooth", gain: 0.16, at: 0.2 });
        this.noise({ dur: 0.12, gain: 0.12, hp: 400, at: 0.2 });
        break;
      case "bankrupt":
        this.tone(NOTE.E4, { dur: 0.18, type: "sawtooth", gain: 0.2 });
        this.tone(NOTE.C4, { dur: 0.18, type: "sawtooth", gain: 0.2, at: 0.16 });
        this.tone(NOTE.G4 / 2, { dur: 0.22, type: "sawtooth", gain: 0.18, at: 0.32 });
        this.tone(NOTE.C4 / 2, { dur: 0.5, type: "sawtooth", gain: 0.16, at: 0.5 });
        break;

      /* ---- 回合 / 胜负 ---- */
      case "turn":
        this.tone(880, { dur: 0.07, type: "triangle", gain: 0.3 });
        this.tone(1174, { dur: 0.09, type: "triangle", gain: 0.26, at: 0.08 });
        break;
      case "turnOpp":
        this.tone(587, { dur: 0.07, type: "sine", gain: 0.18 });
        break;
      case "win":
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
          this.tone(f, { dur: 0.22, type: "triangle", gain: 0.28, at: i * 0.11 }),
        );
        this.tone(1046.5, { dur: 0.6, type: "sine", gain: 0.18, at: 0.56 });
        break;
      case "lose":
        [392, 329.63, 261.63, 196].forEach((f, i) =>
          this.tone(f, { dur: 0.24, type: "sine", gain: 0.22, at: i * 0.14 }),
        );
        break;
      default:
        this.tone(660, { dur: 0.06, type: "triangle", gain: 0.2 });
    }
  }
}

export const sfx = new Sfx();

/* 第一次用户手势时解锁音频（浏览器自动播放策略） */
if (typeof window !== "undefined") {
  const unlock = () => sfx.unlock();
  window.addEventListener("pointerdown", unlock, { once: true, passive: true });
  window.addEventListener("keydown", unlock, { once: true });
}
