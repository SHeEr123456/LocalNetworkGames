/**
 * 麻将对局（服务端权威）
 * 一个入口、七套规则。手牌只在结算时公开。
 *
 * 泉州 / 厦门 / 安溪：十三张开金。单游 = 宣告后自己下一摸任意牌可胡，摸金可升双游、三游。
 * 安溪默认仅可游金、不可吃（公开牌谱少，开关可改）。
 * 莆田：十六张、白板、逆时针，游金是其余三家各摸一张、无人自摸则成功。
 * 雀魂：半庄 / 东风、赤宝牌、食断、一发、里宝、击飞。
 * 捉鸡：翻鸡、常鸡、冲锋鸡、豆、通行证。未做报听。
 * 血流：定缺、胡后留桌、查花猪、查大叫。
 */

const {
  NORM, WHITE, YAOJI, WUGU, tileName, isFlower, suitOf, isTerminalOrHonor,
  nextInSuit, buildWall, sortHand, removeOne, countNorm,
} = require("./tiles");
const { canAgari, waitsOf, isTenpai } = require("./agari");
const { resolveRules } = require("./rules");
const {
  bestRiichi, applyRiichiPayments, xueliuFan, xueliuPay, zhuojiPattern, chickenValue,
  roundWindTile, seatWindTile,
} = require("./pay");

const COLORS = ["red", "blue", "green", "yellow"];

function createMahjongState(options = {}) {
  const rules = resolveRules(options);
  const seats = COLORS.map((color) => emptySeat(color, rules));
  return {
    gameType: "mahjong",
    variant: rules.id,
    variantName: rules.name,
    note: rules.note,
    settingLines: rules.settingLines,
    rules,
    phase: "waiting",
    seats,
    dealer: 0,
    current: 0,
    turn: COLORS[0],
    dir: rules.dir || 1,
    kyoku: 0,
    honba: 0,
    sticks: 0,
    lian: 1,
    handNo: 0,
    handsDone: 0,
    handsPlayed: 0,
    jin: null,
    jinIndicator: null,
    doraShow: 1,
    rinshan: 0,
    _wall: [],
    _dead: [],
    log: [],
    result: null,
    plan: null,
    lastDiscard: null,
    pending: null,
    youjinRun: null,
    ronLock: false,
    openCall: false,
    firstDiscards: 0,
    chong: {},
    voidSeat: null,
    lastGain: null,
    gameStarted: false,
    gameOver: false,
    matchOver: false,
    exhaust: false,
  };
}

function emptySeat(color, rules) {
  return {
    clientId: null,
    color,
    score: rules && rules.engine === "riichi" ? 25000 : 0,
    hand: [],
    melds: [],
    discards: [],
    flowers: [],
    baiShown: 0,
    huTiles: [],
    dingque: null,
    riichi: false,
    doubleRiichi: false,
    ippatsu: false,
    riichiFuriten: false,
    tempFuriten: false,
    passFan: 0,
    youjin: 0,
    armDraw: false,
    anyWin: false,
    burned: false,
    locked: false,
    drawn: null,
    forbid: null,
    justKan: false,
    rinshan: false,
    stolen: false,
    turns: 0,
    huCount: 0,
  };
}

function log(state, text) {
  state.log.push(text);
  if (state.log.length > 40) state.log.shift();
}

function flagsOf(state) {
  return {
    seven: state.rules.engine !== "putian",
    kokushi: state.rules.engine === "riichi",
  };
}

function remain(state, seat) {
  return state.rules.sets - seat.melds.length;
}

function nextSeat(state, seat) {
  return (seat + state.dir + 4) % 4;
}

function windName(state, seat) {
  return ["东", "南", "西", "北"][(((seat - state.dealer) % 4) + 4) % 4];
}

function label(state, seat) {
  return `${windName(state, seat)}家`;
}

function jinCount(tiles, jin) {
  if (jin == null) return 0;
  return tiles.filter((t) => NORM(t) === jin).length;
}

function youjinOn(state) {
  return (state.rules.engine === "minnan" || state.rules.engine === "putian") && state.rules.opt.youjin !== false;
}

function pull(state, back) {
  if (state.rules.engine === "riichi") {
    if (back) {
      if (state.rinshan >= 4) return null;
      const tile = state._dead[state.rinshan];
      state.rinshan += 1;
      state.doraShow = Math.min(5, (state.doraShow || 1) + 1);
      return tile == null ? null : tile;
    }
    if (!state._wall.length) return null;
    return state._wall.shift();
  }
  if (state._wall.length <= (state.rules.reserve || 0)) return null;
  return back ? state._wall.pop() : state._wall.shift();
}

function needsReplace(state, tile) {
  if (isFlower(tile)) return true;
  if (state.rules.baiReplace && NORM(tile) === WHITE && state.jin !== WHITE) return true;
  return false;
}

function replaceExtras(state, seat) {
  let guard = 0;
  while (guard++ < 24) {
    const idx = seat.hand.findIndex((t) => needsReplace(state, t));
    if (idx < 0) return;
    const tile = seat.hand.splice(idx, 1)[0];
    if (isFlower(tile)) seat.flowers.push(tile);
    else seat.baiShown += 1;
    const next = pull(state, true);
    if (next == null) {
      state.exhaust = true;
      return;
    }
    seat.hand.push(next);
    if (seat.drawn === tile) seat.drawn = next;
  }
}

function openJin(state) {
  if (!state.rules.jin) return;
  let guard = 0;
  while (guard++ < 16) {
    const tile = state._wall.pop();
    if (tile == null) return;
    if (isFlower(tile)) continue;
    if (state.rules.baiJinFlip && NORM(tile) === WHITE) {
      state.jin = WHITE;
      state.jinIndicator = tile;
      state._wall.push(tile);
      log(state, "白板为金");
      return;
    }
    state.jin = NORM(tile);
    state.jinIndicator = tile;
    log(state, `金牌 ${tileName(state.jin)}`);
    return;
  }
}

function doraTiles(state, ura) {
  if (state.rules.engine !== "riichi") return [];
  const idx = ura ? [5, 7, 9, 11, 13] : [4, 6, 8, 10, 12];
  const out = [];
  for (let i = 0; i < (state.doraShow || 1); i++) {
    const ind = state._dead[idx[i]];
    if (ind != null) out.push(nextInSuit(ind));
  }
  return out;
}

function doraIndicators(state) {
  if (state.rules.engine !== "riichi") return [];
  const idx = [4, 6, 8, 10, 12];
  const out = [];
  for (let i = 0; i < (state.doraShow || 1); i++) {
    if (state._dead[idx[i]] != null) out.push(state._dead[idx[i]]);
  }
  return out;
}

function sortSeat(state, seat) {
  seat.hand = sortHand(seat.hand, state.jin);
}

function clearIppatsu(state) {
  for (const s of state.seats) s.ippatsu = false;
}

function kanTotal(state) {
  let n = 0;
  const owners = new Set();
  state.seats.forEach((s, i) => {
    for (const m of s.melds) {
      if (m.type === "ankan" || m.type === "minkan" || m.type === "kakan") {
        n += 1;
        owners.add(i);
      }
    }
  });
  return { n, owners };
}

function ensureMahjongPlayer(room, clientId) {
  const state = room.gameState;
  if (!state) return null;
  let seat = state.seats.find((s) => s.clientId === clientId);
  if (seat) return seat;
  seat = state.seats.find((s) => !s.clientId);
  if (!seat) return null;
  seat.clientId = clientId;
  const n = state.seats.filter((s) => s.clientId).length;
  if (n === 4 && state.phase === "waiting") startHand(state);
  return seat;
}

function cleanupMahjongPlayer(room, clientId) {
  const state = room.gameState;
  if (!state) return;
  const seat = state.seats.findIndex((s) => s.clientId === clientId);
  if (seat < 0) return;
  if (state.gameStarted && !state.matchOver && state.phase !== "waiting") {
    state.phase = "matchend";
    state.gameOver = true;
    state.matchOver = true;
    state.result = {
      title: "有人离开，对局结束",
      lines: state.seats.map((s, i) => `${label(state, i)} ${s.score} 分`),
      deltas: [0, 0, 0, 0],
    };
    log(state, "有玩家离开，整场结束");
  }
  state.seats[seat].clientId = null;
}

function resetMahjongState(room, options) {
  const prev = room.gameState;
  const next = createMahjongState(options || { variant: prev.rules.id, hands: prev.rules.hands, renchanCounts: prev.rules.renchanCounts, options: prev.rules.opt });
  prev.seats.forEach((s, i) => {
    next.seats[i].clientId = s.clientId;
  });
  room.gameState = next;
  if (next.seats.every((s) => s.clientId)) startHand(next);
  return next;
}

function surrenderMahjong(room, clientId) {
  const state = room.gameState;
  const seat = state.seats.findIndex((s) => s.clientId === clientId);
  state.phase = "matchend";
  state.gameOver = true;
  state.matchOver = true;
  const who = seat >= 0 ? label(state, seat) : "玩家";
  state.result = {
    title: `${who}认输，整场结束`,
    lines: state.seats.map((s, i) => `${label(state, i)} ${s.score} 分`),
    deltas: [0, 0, 0, 0],
  };
  log(state, state.result.title);
}

function startHand(state) {
  for (const s of state.seats) {
    const keep = { clientId: s.clientId, color: s.color, score: s.score };
    Object.assign(s, emptySeat(s.color, state.rules), keep);
  }
  state.handNo += 1;
  state.result = null;
  state.plan = null;
  state.pending = null;
  state.youjinRun = null;
  state.ronLock = false;
  state.openCall = false;
  state.firstDiscards = 0;
  state.chong = {};
  state.voidSeat = null;
  state.lastGain = null;
  state.lastDiscard = null;
  state.exhaust = false;
  state.jin = null;
  state.jinIndicator = null;
  state.gameStarted = true;
  state.gameOver = false;
  state._wall = buildWall(state.rules);
  state._dead = [];
  state.doraShow = 1;
  state.rinshan = 0;
  if (state.rules.engine === "riichi") {
    state._dead = state._wall.splice(-14);
  }
  const n = state.rules.hand;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 4; k++) {
      const tile = pull(state, false);
      if (tile == null) break;
      state.seats[k].hand.push(tile);
    }
  }
  const extra = pull(state, false);
  if (extra != null) state.seats[state.dealer].hand.push(extra);
  if (state.rules.engine === "putian") openJin(state);
  for (let round = 0; round < 4; round++) {
    for (let k = 0; k < 4; k++) replaceExtras(state, state.seats[(state.dealer + k) % 4]);
  }
  if (state.rules.engine !== "putian") openJin(state);
  for (const s of state.seats) sortSeat(state, s);
  log(state, state.rules.round === "riichi" ? roundTitle(state) : `第 ${state.handsDone + 1} 局`);
  if (state.exhaust) {
    endDraw(state, "牌不够，流局");
    return;
  }
  if (state.rules.dingque) {
    state.phase = "dingque";
    state.current = state.dealer;
    state.turn = state.seats[state.dealer].color;
    return;
  }
  if (shouldQiangjin(state)) {
    state.phase = "qiangjin";
    state.qiangResp = {};
    state.current = state.dealer;
    return;
  }
  beginTurn(state, state.dealer, false);
}

function roundTitle(state) {
  const wind = ["东", "南", "西", "北"][Math.floor(state.kyoku / 4)] || "东";
  const n = (state.kyoku % 4) + 1;
  return `${wind}${n}局${state.honba ? ` ${state.honba}本场` : ""}`;
}

function shouldQiangjin(state) {
  if (!state.rules.qiangjin || state.jin == null) return false;
  return qiangCandidates(state).length > 0;
}

function qiangCandidates(state) {
  const list = [];
  state.seats.forEach((s, i) => {
    if (i === state.dealer && canAgari(s.hand, state.jin, remain(state, s), flagsOf(state))) {
      list.push({ seat: i, kind: "tianhu" });
    }
    if (i !== state.dealer && waitsOf(s.hand, state.jin, remain(state, s), flagsOf(state)).includes(state.jin)) {
      list.push({ seat: i, kind: "qiangjin" });
    } else if (i === state.dealer && dealerQiangDiscards(state).length) {
      list.push({ seat: i, kind: "qiangjin" });
    }
  });
  return list;
}

function dealerQiangDiscards(state) {
  const s = state.seats[state.dealer];
  const out = [];
  const seen = new Set();
  for (const tile of s.hand) {
    const id = NORM(tile);
    if (seen.has(id)) continue;
    seen.add(id);
    const hand = s.hand.slice();
    removeOne(hand, tile);
    const w = waitsOf(hand, state.jin, remain(state, s), flagsOf(state));
    if (w.includes(state.jin)) out.push(tile);
  }
  return out;
}

function beginTurn(state, seat, draw) {
  state.phase = "play";
  state.pending = null;
  state.current = seat;
  state.turn = state.seats[seat].color;
  const s = state.seats[seat];
  // 吃碰之后的打牌还要受食替限制；摸牌才算新的一手
  if (draw) s.forbid = null;
  s.rinshan = false;
  if (s.armDraw) {
    s.anyWin = true;
    s.armDraw = false;
    state.ronLock = false;
  }
  if (draw) {
    const tile = pull(state, false);
    if (tile == null) {
      endDraw(state, "牌墙摸完");
      return;
    }
    s.hand.push(tile);
    s.drawn = tile;
    s.passFan = 0;
    s.tempFuriten = false;
    replaceExtras(state, s);
    if (state.exhaust) {
      endDraw(state, "牌墙摸完");
      return;
    }
    sortSeat(state, s);
  }
  if (state.rules.engine === "riichi" && state.seats.filter((x) => x.riichi).length >= 4) {
    endDraw(state, "四家立直");
    return;
  }
}

function applyMahjongAction(room, clientId, data) {
  const state = room.gameState;
  if (!state) return { ok: false, error: "房间还没准备好" };
  if (state.matchOver || state.phase === "matchend") return { ok: false, error: "对局已结束" };
  const seat = state.seats.findIndex((s) => s.clientId === clientId);
  if (seat < 0) return { ok: false, error: "你不在这桌" };
  const action = data && data.action;
  if (action === "next") return doNext(state);
  if (state.phase === "dingque") return doDingque(state, seat, data);
  if (state.phase === "qiangjin") return doQiangjin(state, seat, data);
  if (state.phase === "claim") return doClaim(state, seat, data);
  if (state.phase === "youjin") return doYoujinStep(state, seat, data);
  if (state.phase === "play") return doPlay(state, seat, data);
  if (state.phase === "handend") return { ok: false, error: "请点下一局" };
  return { ok: false, error: "现在不能操作" };
}

function doNext(state) {
  if (state.phase !== "handend") return { ok: false, error: "这一局还没结束" };
  const plan = state.plan || {};
  if (plan.matchOver) {
    state.phase = "matchend";
    state.gameOver = true;
    state.matchOver = true;
    return { ok: true };
  }
  state.dealer = plan.dealer;
  state.kyoku = plan.kyoku;
  state.honba = plan.honba;
  state.sticks = plan.sticks;
  state.lian = plan.lian;
  state.handsDone = plan.handsDone;
  state.handsPlayed = plan.handsPlayed;
  startHand(state);
  return { ok: true };
}

function doDingque(state, seat, data) {
  const suit = Number(data.suit);
  if (![0, 1, 2].includes(suit)) return { ok: false, error: "请选择一门要缺的花色" };
  const s = state.seats[seat];
  if (s.dingque != null) return { ok: false, error: "已经定过缺了" };
  s.dingque = suit;
  log(state, `${label(state, seat)}定缺${["万", "筒", "条"][suit]}`);
  if (state.seats.every((x) => x.dingque != null)) beginTurn(state, state.dealer, false);
  return { ok: true };
}

function doQiangjin(state, seat, data) {
  const action = data.action;
  if (action !== "tianhu" && action !== "qiangjin" && action !== "pass") {
    return { ok: false, error: "请选择抢金、天胡或过" };
  }
  const cand = qiangCandidates(state).filter((c) => c.seat === seat);
  if (!cand.length) return { ok: false, error: "你不能抢金" };
  if (action === "tianhu" && !cand.some((c) => c.kind === "tianhu")) return { ok: false, error: "现在不能天胡" };
  if (action === "qiangjin" && !cand.some((c) => c.kind === "qiangjin")) return { ok: false, error: "现在不能抢金" };
  if (action === "qiangjin" && seat === state.dealer) {
    const legal = dealerQiangDiscards(state);
    if (!legal.some((t) => NORM(t) === NORM(data.tile))) return { ok: false, error: "这张牌打出后听不到金" };
    state.qiangResp[seat] = { action, tile: data.tile };
  } else {
    state.qiangResp[seat] = { action };
  }
  const need = new Set(qiangCandidates(state).map((c) => c.seat));
  for (const id of need) if (!state.qiangResp[id]) return { ok: true };
  resolveQiangjin(state);
  return { ok: true };
}

function resolveQiangjin(state) {
  const dealer = state.dealer;
  const resp = state.qiangResp || {};
  if (resp[dealer] && resp[dealer].action === "tianhu") {
    settleWin(state, [dealer], null, null, "tianhu");
    return;
  }
  const qiang = [];
  for (let i = 0; i < 4; i++) if (resp[i] && resp[i].action === "qiangjin") qiang.push(i);
  if (!qiang.length) {
    beginTurn(state, dealer, false);
    return;
  }
  const winner = qiang.includes(dealer) && qiang.length === 1 ? dealer : closest(state, dealer, qiang.filter((i) => i !== dealer).length ? qiang.filter((i) => i !== dealer) : qiang);
  if (winner === dealer && resp[dealer].tile != null) {
    removeOne(state.seats[dealer].hand, resp[dealer].tile);
    state.seats[dealer].discards.push(resp[dealer].tile);
  }
  settleWin(state, [winner], state.jin, null, "qiangjin");
}

function doPlay(state, seat, data) {
  if (state.current !== seat) return { ok: false, error: "还没轮到你" };
  const action = data.action;
  const s = state.seats[seat];
  if (action === "hu" || action === "tianhu" || action === "sanjin" || action === "flower" || action === "upgrade") {
    return doSelfWin(state, seat, action);
  }
  if (action === "nine") return doNine(state, seat);
  if (action === "kan") return doSelfKan(state, seat, data);
  if (action === "discard" || action === "riichi" || action === "youjin") {
    return doDiscard(state, seat, data.tile, action);
  }
  return { ok: false, error: "不能这样操作" };
}

function doSelfWin(state, seat, action) {
  const s = state.seats[seat];
  if (action === "upgrade") {
    if (!s.anyWin || s.youjin >= 3 || state.jin == null || NORM(s.drawn) !== state.jin) {
      return { ok: false, error: "现在不能升级游金" };
    }
    removeOne(s.hand, s.drawn);
    s.discards.push(s.drawn);
    s.drawn = null;
    s.youjin += 1;
    s.anyWin = false;
    s.armDraw = true;
    state.ronLock = true;
    log(state, `${label(state, seat)}打出金牌，进入${["", "双游", "三游"][s.youjin - 1] || "游金"}`);
    beginTurn(state, nextSeat(state, seat), true);
    return { ok: true };
  }
  let kind = "tsumo";
  if (action === "sanjin") kind = "sanjin";
  else if (action === "flower") kind = "flower";
  else if (action === "tianhu") kind = "tianhu";
  else if (s.anyWin) kind = ["youjin", "shuang", "sanyou"][Math.max(0, s.youjin - 1)] || "youjin";
  if (!canHu(state, seat, s.drawn, kind === "tsumo" ? "tsumo" : kind)) {
    return { ok: false, error: "现在不能胡" };
  }
  const tile = s.drawn != null ? s.drawn : null;
  settleWin(state, [seat], tile, null, kind);
  return { ok: true };
}

function doNine(state, seat) {
  const s = state.seats[seat];
  if (state.openCall || s.turns > 0) return { ok: false, error: "已经开局，不能九种九牌" };
  if (!nineKinds(s.hand)) return { ok: false, error: "幺九种类不够" };
  endDraw(state, "九种九牌");
  return { ok: true };
}

function nineKinds(hand) {
  const set = new Set();
  for (const t of hand) if (isTerminalOrHonor(t)) set.add(NORM(t));
  return set.size >= 9;
}

function doSelfKan(state, seat, data) {
  const s = state.seats[seat];
  const tile = NORM(data.tile);
  const kind = data.kind;
  if (s.locked && kind !== "ankan" && kind !== "kakan") return { ok: false, error: "胡后只能杠" };
  if (s.riichi && !kanKeepsWaits(state, s, tile)) return { ok: false, error: "立直后这张杠会改听口" };
  if (kind === "ankan") {
    const got = takeCopies(s.hand, tile, 4);
    if (!got) return { ok: false, error: "暗杠牌不够" };
    s.melds.push({ type: "ankan", tiles: got, from: seat });
    return afterKan(state, seat, "ankan", null);
  }
  if (kind === "kakan") {
    const meld = s.melds.find((m) => m.type === "pon" && m.tiles.some((t) => NORM(t) === tile));
    const got = meld ? takeCopies(s.hand, tile, 1) : null;
    if (!got) return { ok: false, error: "没有可以补的碰" };
    state.pending = { tile: got[0], from: seat, qianggang: true, meld, options: {}, resp: {} };
    let any = false;
    for (let i = 0; i < 4; i++) {
      if (i === seat) continue;
      if (canHu(state, i, tile, "ron")) {
        state.pending.options[i] = { hu: true };
        any = true;
      }
    }
    if (!any) {
      finishKakan(state);
      return { ok: true };
    }
    state.phase = "claim";
    log(state, `${label(state, seat)}补杠 ${tileName(tile)}`);
    return { ok: true };
  }
  return { ok: false, error: "不能这样杠" };
}

function kanKeepsWaits(state, seat, tile) {
  const hand = seat.hand.slice();
  const drawn = seat.drawn;
  const base = hand.slice();
  if (drawn != null) removeOne(base, drawn);
  const before = waitsOf(base, null, remain(state, seat), flagsOf(state)).join(",");
  const after = hand.slice();
  let left = 4;
  for (let i = after.length - 1; i >= 0 && left; i--) {
    if (NORM(after[i]) === tile) {
      after.splice(i, 1);
      left--;
    }
  }
  if (left) return false;
  const w2 = waitsOf(after, null, remain(state, seat) - 1, flagsOf(state)).join(",");
  return before === w2;
}

function finishKakan(state) {
  const p = state.pending;
  const seat = p.from;
  const s = state.seats[seat];
  p.meld.type = "kakan";
  p.meld.tiles.push(p.tile);
  state.pending = null;
  afterKan(state, seat, "kakan", null);
  return s;
}

function afterKan(state, seat, type, from) {
  const info = kanTotal(state);
  if (info.n >= 4 && info.owners.size > 1 && state.rules.engine === "riichi") {
    endDraw(state, "四杠散了");
    return { ok: true };
  }
  clearIppatsu(state);
  state.openCall = true;
  payKong(state, seat, type, from);
  const s = state.seats[seat];
  s.justKan = true;
  const tile = pull(state, true);
  if (tile == null) {
    endDraw(state, "牌墙摸完");
    return { ok: true };
  }
  s.hand.push(tile);
  s.drawn = tile;
  s.rinshan = true;
  replaceExtras(state, s);
  sortSeat(state, s);
  state.phase = "play";
  state.current = seat;
  log(state, `${label(state, seat)}${type === "ankan" ? "暗杠" : type === "kakan" ? "补杠" : "明杠"}`);
  return { ok: true };
}

function payKong(state, seat, type, from) {
  if (state.rules.engine !== "xueliu") return;
  const entries = [];
  const add = (payer, amount) => {
    if (!amount) return;
    state.seats[payer].score -= amount;
    state.seats[seat].score += amount;
    entries.push({ from: payer, amount });
  };
  if (type === "minkan") add(from, 2);
  else if (type === "ankan") {
    for (let i = 0; i < 4; i++) if (i !== seat) add(i, 2);
  } else {
    for (let i = 0; i < 4; i++) if (i !== seat) add(i, 1);
  }
  state.lastGain = { seat, entries };
}

function doDiscard(state, seat, tile, action) {
  const s = state.seats[seat];
  if (tile == null || !s.hand.some((t) => NORM(t) === NORM(tile) || t === tile)) {
    return { ok: false, error: "没有这张牌" };
  }
  const legal = legalDiscards(state, seat);
  if (!legal.some((t) => t === tile)) return { ok: false, error: "这张牌现在不能打" };
  if (action === "riichi") {
    if (state.rules.engine !== "riichi") return { ok: false, error: "这副规则不能立直" };
    if (s.riichi || !isMenzenSeat(s) || s.score < 1000) return { ok: false, error: "不能立直" };
    const hand = s.hand.slice();
    removeOne(hand, tile);
    if (!isTenpai(hand, null, remain(state, s), flagsOf(state))) return { ok: false, error: "打出这张并没有听牌" };
  }
  if (action === "youjin") {
    if (!youjinOn(state) || !canDeclareYoujin(state, seat, tile)) return { ok: false, error: "这张牌不能游金" };
  }
  const exact = s.hand.find((t) => t === tile) || s.hand.find((t) => NORM(t) === NORM(tile));
  removeOne(s.hand, exact);
  s.discards.push(exact);
  s.drawn = null;
  s.turns += 1;
  s.justKan = action === "discard" ? s.justKan : false;
  const declaringRiichi = action === "riichi";
  if (!declaringRiichi && s.riichi) s.ippatsu = false;
  if (s.anyWin && action !== "youjin") {
    s.anyWin = false;
    s.youjin = 0;
  }
  if (state.rules.engine === "putian" && state.jin != null && NORM(exact) === state.jin) {
    s.burned = true;
    log(state, `${label(state, seat)}打出了金，本局不能再胡`);
  }
  state.lastDiscard = { tile: exact, seat, riichi: declaringRiichi, youjin: action === "youjin", hot: s.justKan };
  s.justKan = false;
  noteChong(state, seat, exact);
  log(state, `${label(state, seat)}打出 ${tileName(exact)}`);
  if (declaringRiichi) {
    s.score -= 1000;
    state.sticks += 1;
    if (!state.openCall && s.turns === 1 && state.seats.every((x) => x.melds.length === 0)) {
      s.doubleRiichi = true;
    }
    s.riichi = true;
    s.ippatsu = state.rules.opt.ippatsu !== false;
    log(state, `${label(state, seat)}${s.doubleRiichi ? "双立直" : "立直"}`);
    if (state.seats.filter((x) => x.riichi).length >= 4) {
      endDraw(state, "四家立直");
      return { ok: true };
    }
  }
  if (action === "youjin") {
    s.youjin = Math.max(1, s.youjin || 1);
    if (state.rules.engine === "putian") {
      startYoujinRun(state, seat);
      return { ok: true };
    }
    s.armDraw = true;
    log(state, `${label(state, seat)}宣告游金`);
  }
  if (state.rules.engine === "putian") checkGenDa(state);
  if (state.rules.engine === "riichi" && isFourWinds(state)) {
    endDraw(state, "四风连打");
    return { ok: true };
  }
  if (state.rules.engine === "putian" && state.jin != null && NORM(exact) === state.jin) {
    beginTurn(state, nextSeat(state, seat), true);
    return { ok: true };
  }
  openClaims(state, exact, seat);
  return { ok: true };
}

function isFourWinds(state) {
  if (state.openCall) return false;
  if (!state.seats.every((s) => s.discards.length === 1 && s.melds.length === 0)) return false;
  const t = NORM(state.seats[0].discards[0]);
  if (t < 27 || t > 30) return false;
  return state.seats.every((s) => NORM(s.discards[0]) === t);
}

function checkGenDa(state) {
  if (state.openCall) return;
  if (!state.seats.every((s) => s.discards.length === 1)) return;
  const t = NORM(state.seats[state.dealer].discards[0]);
  if (!state.seats.every((s) => NORM(s.discards[0]) === t)) return;
  for (let i = 0; i < 4; i++) {
    if (i === state.dealer) continue;
    state.seats[state.dealer].score -= 1;
    state.seats[i].score += 1;
  }
  log(state, "跟打，庄家付给每家 1 分");
}

function noteChong(state, seat, tile) {
  if (state.rules.engine !== "zhuoji") return;
  const n = NORM(tile);
  if (n !== YAOJI && n !== WUGU) return;
  if (n === WUGU && state.rules.opt.wugu === false) return;
  if (n === YAOJI && state.rules.opt.yaoji === false) return;
  if (!state.chong[n]) state.chong[n] = { owner: seat, movedTo: null };
}

function canDeclareYoujin(state, seat, tile) {
  if (!youjinOn(state) || state.jin == null) return false;
  const s = state.seats[seat];
  const hand = s.hand.slice();
  if (!removeOne(hand, tile)) return false;
  if (jinCount(hand, state.jin) < 1) return false;
  const wild = isTenpai(hand, state.jin, remain(state, s), flagsOf(state));
  const natural = isTenpai(hand, null, remain(state, s), flagsOf(state));
  return wild && !natural;
}

function legalDiscards(state, seat) {
  const s = state.seats[seat];
  let tiles = s.hand.slice();
  if ((s.riichi || s.locked) && s.drawn != null) tiles = s.hand.filter((t) => t === s.drawn).slice(0, 1);
  if (s.dingque != null) {
    const bad = tiles.filter((t) => suitOf(t) === s.dingque);
    if (bad.length) tiles = bad;
  }
  if (s.forbid) tiles = tiles.filter((t) => !s.forbid.has(NORM(t)));
  const seen = new Set();
  const out = [];
  for (const t of tiles) {
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

function openClaims(state, tile, from) {
  const options = {};
  let any = false;
  for (let i = 0; i < 4; i++) {
    if (i === from) continue;
    const o = {};
    if (canHu(state, i, tile, "ron")) o.hu = true;
    if (canPon(state, i, tile)) o.pon = true;
    if (canMinkan(state, i, tile)) o.minkan = true;
    if (i === nextSeat(state, from)) {
      const chi = chiOptions(state, i, tile);
      if (chi.length) o.chi = chi;
    }
    if (o.hu || o.pon || o.minkan || (o.chi && o.chi.length)) {
      options[i] = o;
      any = true;
    }
  }
  if (!any) {
    beginTurn(state, nextSeat(state, from), true);
    return;
  }
  state.phase = "claim";
  state.pending = { tile, from, options, resp: {}, qianggang: false };
}

function doClaim(state, seat, data) {
  const p = state.pending;
  if (!p || !p.options[seat]) return { ok: false, error: "你没有可抢的牌" };
  const action = data.action === "kan" ? "minkan" : data.action;
  if (action !== "pass" && action !== "hu" && action !== "pon" && action !== "minkan" && action !== "chi") {
    return { ok: false, error: "不能这样应牌" };
  }
  if (action !== "pass" && !p.options[seat][action] && !(action === "chi" && p.options[seat].chi)) {
    return { ok: false, error: "不能这样应牌" };
  }
  if (action === "chi") {
    const ok = (p.options[seat].chi || []).some((c) => sameTiles(c, data.tiles));
    if (!ok) return { ok: false, error: "不能这样吃" };
    p.resp[seat] = { action, tiles: data.tiles };
  } else p.resp[seat] = { action };
  if (action === "pass" && p.options[seat].hu) {
    const s = state.seats[seat];
    if (state.rules.engine === "xueliu" && state.rules.opt.guoshou !== false) {
      const preview = xueliuFan(s.hand.concat(p.tile), s.melds, ronCtx(state, seat, p.tile));
      s.passFan = preview ? preview.fan : 1;
    }
    if (s.riichi) s.riichiFuriten = true;
    else s.tempFuriten = true;
  }
  const seats = Object.keys(p.options).map(Number);
  if (seats.some((id) => !p.resp[id])) return { ok: true };
  resolveClaim(state);
  return { ok: true };
}

function sameTiles(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  const nb = b.map(NORM).sort();
  return a.map(NORM).sort().every((t, i) => t === nb[i]);
}

function resolveClaim(state) {
  const p = state.pending;
  const seats = Object.keys(p.options).map(Number);
  const hus = seats.filter((s) => p.resp[s] && p.resp[s].action === "hu");
  if (hus.length) {
    let winners = hus;
    if (!state.rules.multiRon) winners = [closest(state, p.from, hus)];
    const kind = p.qianggang ? "qianggang" : "ron";
    if (p.qianggang) state.voidSeat = p.from;
    if (!p.qianggang) state.seats[p.from].discards.pop();
    if (state.lastDiscard && state.lastDiscard.hot) state.voidSeat = p.from;
    settleWin(state, winners, p.tile, p.from, kind);
    return;
  }
  const callers = seats.filter((s) => p.resp[s] && (p.resp[s].action === "pon" || p.resp[s].action === "minkan"));
  const caller = callers.length ? closest(state, p.from, callers) : null;
  if (caller != null) {
    state.seats[p.from].discards.pop();
    state.seats[p.from].stolen = true;
    if (p.resp[caller].action === "minkan") applyMinkan(state, caller, p.tile, p.from);
    else applyPon(state, caller, p.tile, p.from);
    return;
  }
  const chiSeat = nextSeat(state, p.from);
  if (p.resp[chiSeat] && p.resp[chiSeat].action === "chi") {
    state.seats[p.from].discards.pop();
    state.seats[p.from].stolen = true;
    applyChi(state, chiSeat, p.tile, p.from, p.resp[chiSeat].tiles);
    return;
  }
  if (p.qianggang) {
    finishKakan(state);
    return;
  }
  for (const s of state.seats) {
    if (s.armDraw && p.from === state.seats.indexOf(s)) {
      /* 宣告游金的那张没被吃碰，保留 */
    }
  }
  beginTurn(state, nextSeat(state, p.from), true);
}

function takeCopies(hand, tile, n) {
  const got = [];
  for (let i = 0; i < n; i++) {
    const exact = hand.find((t) => NORM(t) === NORM(tile));
    if (exact == null) {
      hand.push(...got);
      return null;
    }
    removeOne(hand, exact);
    got.push(exact);
  }
  return got;
}

function takeTwo(hand, tile) {
  return takeCopies(hand, tile, 2);
}

function applyPon(state, seat, tile, from) {
  const s = state.seats[seat];
  const got = takeTwo(s.hand, tile);
  if (!got) return;
  if (got.some((t) => state.jin != null && NORM(t) === state.jin)) s.burned = true;
  s.melds.push({ type: "pon", tiles: [got[0], got[1], tile], from });
  s.forbid = new Set([NORM(tile)]);
  moveChong(state, tile, from, seat);
  clearIppatsu(state);
  state.openCall = true;
  cancelYoujin(state, from);
  state.lastGain = null;
  state.pending = null;
  log(state, `${label(state, seat)}碰 ${tileName(tile)}`);
  beginTurn(state, seat, false);
}

function applyMinkan(state, seat, tile, from) {
  const s = state.seats[seat];
  const got = takeCopies(s.hand, tile, 3);
  if (!got) return;
  s.melds.push({ type: "minkan", tiles: got.concat([tile]), from });
  moveChong(state, tile, from, seat);
  cancelYoujin(state, from);
  state.pending = null;
  afterKan(state, seat, "minkan", from);
}

function applyChi(state, seat, tile, from, tiles) {
  const s = state.seats[seat];
  const used = [];
  for (const t of tiles) {
    const exact = s.hand.find((x) => x === t) || s.hand.find((x) => NORM(x) === NORM(t));
    removeOne(s.hand, exact);
    used.push(exact);
    if (state.jin != null && NORM(exact) === state.jin) s.burned = true;
  }
  s.melds.push({ type: "chi", tiles: used.concat([tile]), from });
  s.forbid = kuikae(used, tile);
  clearIppatsu(state);
  state.openCall = true;
  cancelYoujin(state, from);
  state.lastGain = null;
  state.pending = null;
  log(state, `${label(state, seat)}吃 ${tileName(tile)}`);
  beginTurn(state, seat, false);
}

function kuikae(handTiles, called) {
  const seq = handTiles.map(NORM).concat(NORM(called)).sort((a, b) => a - b);
  const forbid = new Set([NORM(called)]);
  const [a, , c] = seq;
  if (NORM(called) === a && c % 9 < 8) forbid.add(c + 1);
  if (NORM(called) === c && a % 9 > 0) forbid.add(a - 1);
  return forbid;
}

function moveChong(state, tile, from, to) {
  const n = NORM(tile);
  const rec = state.chong[n];
  if (rec && rec.owner === from && rec.movedTo == null) rec.movedTo = to;
}

function cancelYoujin(state, seat) {
  const s = state.seats[seat];
  if (s.armDraw || s.youjin) {
    s.armDraw = false;
    s.anyWin = false;
    s.youjin = 0;
    log(state, `${label(state, seat)}的游金被打断`);
  }
}

function startYoujinRun(state, seat) {
  const level = jinCount(state.seats[seat].hand, state.jin) >= 3 ? "sanyou" : "youjin";
  state.youjinRun = { seat, level, at: nextSeat(state, seat), left: 3 };
  state.phase = "youjin";
  log(state, `${label(state, seat)}宣告${level === "sanyou" ? "三金游" : "游金"}`);
  stepYoujinDraw(state);
}

function stepYoujinDraw(state) {
  const run = state.youjinRun;
  if (!run || run.left <= 0) {
    settleWin(state, [run.seat], state.jin, null, run.level || "youjin");
    return;
  }
  const s = state.seats[run.at];
  const tile = pull(state, false);
  if (tile == null) {
    settleWin(state, [run.seat], state.jin, null, run.level || "youjin");
    return;
  }
  s.hand.push(tile);
  s.drawn = tile;
  replaceExtras(state, s);
  sortSeat(state, s);
  if (canHu(state, run.at, s.drawn, "tsumo")) {
    state.phase = "youjin";
    return;
  }
  removeOne(s.hand, s.drawn);
  s.discards.push(s.drawn);
  s.drawn = null;
  advanceYoujin(state);
}

function advanceYoujin(state) {
  const run = state.youjinRun;
  run.left -= 1;
  if (run.left <= 0) {
    settleWin(state, [run.seat], state.jin, null, run.level || "youjin");
    return;
  }
  run.at = nextSeat(state, run.at);
  stepYoujinDraw(state);
}

function doYoujinStep(state, seat, data) {
  const run = state.youjinRun;
  if (!run || run.at !== seat) return { ok: false, error: "还没轮到你摸牌" };
  if (data.action === "hu") {
    const tile = state.seats[seat].drawn;
    removeOne(state.seats[seat].hand, tile);
    log(state, `${label(state, seat)}自摸，游金被截下`);
    state.seats[run.seat].youjin = 0;
    settleWin(state, [seat], tile, null, "tsumo");
    return { ok: true };
  }
  if (data.action !== "pass") return { ok: false, error: "请选择胡或过" };
  const s = state.seats[seat];
  removeOne(s.hand, s.drawn);
  s.discards.push(s.drawn);
  s.drawn = null;
  advanceYoujin(state);
  return { ok: true };
}

function canPon(state, seat, tile) {
  const s = state.seats[seat];
  if (s.riichi || s.locked || s.burned) return false;
  if (state.jin != null && NORM(tile) === state.jin) return false;
  if (s.dingque != null && suitOf(tile) === s.dingque) return false;
  return countNorm(s.hand, NORM(tile)) >= 2;
}

function canMinkan(state, seat, tile) {
  const s = state.seats[seat];
  if (s.riichi || s.locked) return false;
  if (state.jin != null && NORM(tile) === state.jin) return false;
  if (s.dingque != null && suitOf(tile) === s.dingque) return false;
  return countNorm(s.hand, NORM(tile)) >= 3;
}

function chiOptions(state, seat, tile) {
  if (!state.rules.canChow) return [];
  const s = state.seats[seat];
  if (s.riichi || s.locked || s.burned) return [];
  const n = NORM(tile);
  if (n >= 27) return [];
  if (state.jin != null && n === state.jin) return [];
  if (s.dingque != null && suitOf(tile) === s.dingque) return [];
  const rank = n % 9;
  const base = n - rank;
  const out = [];
  const have = (r) => r >= 0 && r <= 8 && countNorm(s.hand, base + r) > 0;
  const take = (a, b) => {
    if (!have(a) || !have(b)) return;
    if (s.dingque != null && (suitOf(base + a) === s.dingque || suitOf(base + b) === s.dingque)) return;
    const ta = s.hand.find((t) => NORM(t) === base + a);
    const tb = s.hand.find((t) => NORM(t) === base + b && t !== ta);
    if (ta == null || tb == null) return;
    out.push([ta, tb]);
  };
  if (rank >= 2) take(rank - 2, rank - 1);
  if (rank >= 1 && rank <= 7) take(rank - 1, rank + 1);
  if (rank <= 6) take(rank + 1, rank + 2);
  return out;
}

function isMenzenSeat(seat) {
  return !seat.melds.some((m) => m.type === "chi" || m.type === "pon" || m.type === "minkan" || m.type === "kakan");
}

function handHasDingque(state, seat, extra) {
  const s = state.seats[seat];
  if (s.dingque == null) return false;
  const tiles = s.hand.slice();
  if (extra != null) tiles.push(extra);
  for (const m of s.melds) tiles.push(...m.tiles);
  return tiles.some((t) => suitOf(t) === s.dingque);
}

function ronCtx(state, seat, tile) {
  return {
    tsumo: false,
    gangkai: false,
    qianggang: !!(state.pending && state.pending.qianggang),
    haidi: state._wall.length <= (state.rules.reserve || 0),
    zimoFan: state.rules.opt.zimoFan === true,
    winTile: tile,
  };
}

function canHu(state, seat, tile, how) {
  const s = state.seats[seat];
  if (s.burned && how !== "qiangjin" && how !== "tianhu") return false;
  if (how === "ron" && state.ronLock) return false;
  if (how === "ron" && (s.tempFuriten || s.riichiFuriten)) return false;
  if (how === "ron" && furiten(state, seat)) return false;
  if (s.dingque != null && (suitOf(tile) === s.dingque || handHasDingque(state, seat, how === "tsumo" ? null : tile))) return false;
  if ((how === "ron" || how === "tsumo") && state.rules.opt.onlyYoujin) return false;
  const tiles = s.hand.slice();
  if (how === "ron" && tile != null) tiles.push(tile);
  const hasJin = state.jin != null && jinCount(tiles, state.jin) > 0;
  if ((how === "ron") && state.rules.opt.allowPinghu === false && hasJin) return false;
  if (how === "sanjin") return (state.rules.engine === "minnan" || state.rules.engine === "putian") && state.rules.opt.sanjindao !== false && state.jin != null && jinCount(s.hand, state.jin) >= 3;
  if (how === "flower") return state.rules.engine === "minnan" && state.rules.opt.flowerHu !== false && s.flowers.length >= 8;
  if (how === "qiangjin") return true;
  if ((how === "youjin" || how === "shuang" || how === "sanyou") && s.anyWin) return true;
  if (how === "tianhu") return canAgari(s.hand, state.rules.jin ? state.jin : null, remain(state, s), flagsOf(state));
  if (s.anyWin && how === "tsumo") return true;
  const jin = state.rules.jin ? state.jin : null;
  const ok = canAgari(tiles, jin, remain(state, s), flagsOf(state));
  if (!ok) return false;
  if (state.rules.engine === "riichi") {
    const ctx = riichiCtx(state, seat, tile, how === "tsumo");
    if (!bestRiichi(tiles, s.melds, ctx)) return false;
  }
  if (state.rules.engine === "zhuoji" && how === "ron" && state.rules.opt.pass !== false) {
    const pat = zhuojiPattern(tiles, s.melds, { tsumo: false });
    const kong = s.melds.some((m) => m.type === "ankan" || m.type === "minkan" || m.type === "kakan");
    if (pat && pat.name === "平胡" && !kong) return false;
  }
  if (state.rules.engine === "xueliu" && how === "ron" && state.rules.opt.guoshou !== false && s.passFan) {
    const preview = xueliuFan(tiles, s.melds, ronCtx(state, seat, tile));
    if (!preview || preview.fan <= s.passFan) return false;
  }
  return true;
}

function furiten(state, seat) {
  const s = state.seats[seat];
  const w = waitsOf(s.hand, state.rules.jin ? state.jin : null, remain(state, s), flagsOf(state));
  if (!w.length) return false;
  return w.some((t) => s.discards.some((d) => NORM(d) === t));
}

function riichiCtx(state, seat, tile, tsumo) {
  const s = state.seats[seat];
  return {
    winTile: tile,
    tsumo,
    riichi: s.riichi && !s.doubleRiichi,
    doubleRiichi: s.doubleRiichi,
    ippatsu: s.ippatsu,
    rinshan: !!s.rinshan,
    chankan: !!(state.pending && state.pending.qianggang),
    haitei: tsumo && state._wall.length === 0,
    houtei: !tsumo && state._wall.length === 0,
    tenhou: tsumo && seat === state.dealer && s.turns === 0 && !state.openCall && state.handNo > 0 && state.seats.every((x) => x.discards.length === 0),
    chiihou: tsumo && seat !== state.dealer && s.turns === 0 && !state.openCall,
    dealer: seat === state.dealer,
    dealerSeat: state.dealer,
    seatWind: seatWindTile(state.dealer, seat),
    roundWind: roundWindTile(state.kyoku),
    kuitan: state.rules.opt.kuitan !== false,
    dora: doraTiles(state, false),
    ura: state.rules.opt.ura === false ? [] : doraTiles(state, true),
    honba: state.honba,
  };
}

function closest(state, from, list) {
  let s = from;
  for (let i = 0; i < 4; i++) {
    s = nextSeat(state, s);
    if (list.includes(s)) return s;
  }
  return list[0];
}

function settleWin(state, winners, tile, pao, kind) {
  const names = [];
  const deltas = [0, 0, 0, 0];
  if (state.rules.engine === "xueliu" && state.rules.opt.transfer !== false && state.lastGain && pao === state.lastGain.seat && kind === "ron") {
    for (const e of state.lastGain.entries) {
      state.seats[state.lastGain.seat].score -= e.amount;
      state.seats[winners[0]].score += e.amount;
    }
    log(state, "呼叫转移");
    state.lastGain = null;
  }
  for (const w of winners) {
    const piece = scoreOne(state, w, tile, pao, kind, winners.length);
    names.push(piece.name);
    piece.deltas.forEach((n, i) => {
      deltas[i] += n;
    });
    const s = state.seats[w];
    s.huCount += 1;
    if (tile != null) s.huTiles.push(tile);
    if (state.rules.engine === "xueliu") {
      s.locked = true;
      s.drawn = null;
    }
  }
  if (state.rules.engine === "riichi" && state.sticks) {
    const who = pao == null ? winners[0] : closest(state, pao, winners);
    deltas[who] += state.sticks * 1000;
    state.sticks = 0;
  }
  if (state.rules.engine === "xueliu") {
    deltas.forEach((n, i) => {
      state.seats[i].score += n;
    });
    for (const w of winners) {
      const s = state.seats[w];
      if ((kind === "tsumo" || kind === "tianhu") && tile != null) removeOne(s.hand, tile);
    }
    log(state, names.join("，"));
    state.result = {
      title: names.join("，"),
      lines: deltas.map((n, i) => `${label(state, i)} ${n > 0 ? "+" : ""}${n}`),
      deltas,
    };
    state.pending = null;
    state.phase = "play";
    const from = pao == null ? winners[winners.length - 1] : pao;
    beginTurn(state, nextSeat(state, from), true);
    return;
  }
  if (state.rules.engine !== "xueliu") {
    finishHand(state, {
      title: names.join("，"),
      lines: deltas.map((n, i) => `${label(state, i)} ${n > 0 ? "+" : ""}${n}`),
      deltas,
      winners,
      draw: false,
    });
    return;
  }
  log(state, names.join("，"));
  state.result = {
    title: names.join("，"),
    lines: deltas.map((n, i) => `${label(state, i)} ${n > 0 ? "+" : ""}${n}`),
    deltas,
  };
  state.pending = null;
  state.phase = "play";
  const from = pao == null ? winners[winners.length - 1] : pao;
  beginTurn(state, nextSeat(state, from), true);
}

function scoreOne(state, winner, tile, pao, kind) {
  const engine = state.rules.engine;
  if (engine === "riichi") return scoreRiichi(state, winner, tile, pao, kind);
  if (engine === "xueliu") return scoreXueliu(state, winner, tile, pao, kind);
  if (engine === "zhuoji") return scoreZhuoji(state, winner, tile, pao, kind);
  if (engine === "putian") return scorePutian(state, winner, tile, pao, kind);
  return scoreMinnan(state, winner, tile, pao, kind);
}

function scoreMinnan(state, winner, tile, pao, kind) {
  const multMap = { ping: 1, ron: 1, tsumo: 2, youjin: 4, shuang: 8, sanyou: 16, sanjin: 8, flower: 4, qiangjin: 4, tianhu: 8, qianggang: 2 };
  const key = kind === "ron" ? "ping" : kind;
  const mult = multMap[key] || 2;
  const base = (winner === state.dealer ? 2 : 1) * (state.lian || 1);
  const deltas = [0, 0, 0, 0];
  const flowers = state.seats[winner].flowers.length;
  if (key === "ping") {
    const pay = base * mult + flowers;
    deltas[winner] += pay;
    if (pao != null) deltas[pao] -= pay;
  } else {
    for (let i = 0; i < 4; i++) {
      if (i === winner) continue;
      const pay = base * mult + flowers;
      deltas[i] -= pay;
      deltas[winner] += pay;
    }
  }
  const title = `${label(state, winner)} ${kindName(key)}`;
  return { name: title, deltas };
}

function kindName(kind) {
  return {
    ping: "平胡",
    tsumo: "自摸",
    youjin: "游金",
    shuang: "双游",
    sanyou: "三游",
    sanjin: "三金倒",
    flower: "八张花",
    qiangjin: "抢金",
    tianhu: "天胡",
    qianggang: "抢杠",
  }[kind] || "胡牌";
}

function putianFen(state, seat) {
  const s = state.seats[seat];
  let jinN = 0;
  const tiles = s.hand.concat(s.huTiles);
  for (const m of s.melds) tiles.push(...m.tiles);
  if (state.jin != null) jinN = tiles.filter((t) => NORM(t) === state.jin).length;
  let fen = 0;
  if (state.jin === WHITE) fen += jinN === 4 ? 9 : jinN * 2;
  else {
    fen += s.baiShown >= 4 ? 5 : s.baiShown;
    fen += jinN;
  }
  for (const m of s.melds) {
    if (m.type === "ankan") fen += 2;
    else if (m.type === "minkan" || m.type === "kakan") fen += 1;
  }
  return fen;
}

function scorePutian(state, winner, tile, pao, kind) {
  const key = kind === "ron" ? "ping" : kind;
  const per = { ping: 1, tsumo: 2, qianggang: 6, sanjin: 3, qiangjin: 3, tianhu: 3, youjin: 3, sanyou: 4 }[key] || 2;
  const base = (winner === state.dealer ? 2 : 1) + putianFen(state, winner);
  const deltas = [0, 0, 0, 0];
  if (key === "ping") {
    deltas[winner] += base * per;
    if (pao != null) deltas[pao] -= base * per;
  } else if (key === "qianggang") {
    deltas[winner] += base * 6;
    if (pao != null) deltas[pao] -= base * 6;
  } else {
    for (let i = 0; i < 4; i++) {
      if (i === winner) continue;
      deltas[i] -= base * per;
      deltas[winner] += base * per;
    }
  }
  const losers = [0, 1, 2, 3].filter((i) => i !== winner);
  for (let i = 0; i < losers.length; i++) {
    for (let j = i + 1; j < losers.length; j++) {
      const a = losers[i];
      const b = losers[j];
      const d = putianFen(state, a) - putianFen(state, b);
      if (d > 0) {
        deltas[b] -= d;
        deltas[a] += d;
      } else if (d < 0) {
        deltas[a] -= -d;
        deltas[b] += -d;
      }
    }
  }
  return { name: `${label(state, winner)} ${kindName(key)}`, deltas };
}

function tilesForScore(hand, tile, kind) {
  const inHand = kind === "tsumo" || kind === "tianhu" || kind === "youjin" || kind === "shuang" || kind === "sanyou" || kind === "sanjin" || kind === "flower";
  if (inHand || tile == null) return hand.slice();
  return hand.concat(tile);
}

function scoreRiichi(state, winner, tile, pao, kind) {
  const s = state.seats[winner];
  const tiles = tilesForScore(s.hand, tile, kind);
  const tsumo = kind !== "ron" && kind !== "qianggang";
  const ctx = riichiCtx(state, winner, tile, tsumo);
  if (kind === "qianggang") ctx.chankan = true;
  const best = bestRiichi(tiles, s.melds, ctx) || { han: 1, fu: 30, names: ["和牌"], pay: { pay: 1000, total: 1000, each: 500 }, yakuman: 0 };
  const deltas = applyRiichiPayments([0, 0, 0, 0], winner, pao, best, { ...ctx, tsumo, dealerSeat: state.dealer });
  const hanText = best.yakuman ? best.names.join(" ") : `${best.names.join(" ")} ${best.han}番${best.fu}符`;
  return { name: `${label(state, winner)} ${hanText}`, deltas };
}

function scoreXueliu(state, winner, tile, pao, kind) {
  const s = state.seats[winner];
  const tiles = tilesForScore(s.hand, tile, kind);
  const tsumo = kind === "tsumo";
  const info = xueliuFan(tiles, s.melds, {
    tsumo,
    gangkai: !!s.rinshan,
    qianggang: kind === "qianggang",
    haidi: state._wall.length === 0,
    zimoFan: state.rules.opt.zimoFan === true,
  }) || { fan: 1, name: "平胡" };
  const paid = xueliuPay(info.fan, Number(state.rules.opt.cap) || 0);
  const deltas = [0, 0, 0, 0];
  if (tsumo || kind === "qianggang") {
    const payer = kind === "qianggang" ? pao : null;
    if (payer != null) {
      deltas[payer] -= paid.pay;
      deltas[winner] += paid.pay;
    } else {
      for (let i = 0; i < 4; i++) if (i !== winner) {
        deltas[i] -= paid.pay;
        deltas[winner] += paid.pay;
      }
    }
  } else if (pao != null) {
    deltas[pao] -= paid.pay;
    deltas[winner] += paid.pay;
  }
  return { name: `${label(state, winner)} ${info.name} ${paid.fan}番`, deltas };
}

function scoreZhuoji(state, winner, tile, pao, kind) {
  const s = state.seats[winner];
  const tiles = tilesForScore(s.hand, tile, kind);
  const tsumo = kind === "tsumo" || kind === "tianhu";
  const pat = zhuojiPattern(tiles, s.melds, {
    tsumo,
    gangkai: !!s.rinshan,
    tianhu: kind === "tianhu",
    dihu: tsumo && winner !== state.dealer && s.turns === 0 && !state.openCall,
  }) || { score: 1, name: "平胡" };
  let score = pat.score;
  const hot = state.lastDiscard && state.lastDiscard.hot && kind === "ron";
  if (hot) score *= 2;
  const deltas = [0, 0, 0, 0];
  if (kind === "qianggang" && pao != null) {
    deltas[pao] -= score * 3;
    deltas[winner] += score * 3;
    state.voidSeat = pao;
  } else if (!tsumo && pao != null) {
    deltas[pao] -= score;
    deltas[winner] += score;
    if (hot) state.voidSeat = pao;
  } else {
    for (let i = 0; i < 4; i++) if (i !== winner) {
      deltas[i] -= score;
      deltas[winner] += score;
    }
  }
  const indicator = state._wall.length ? state._wall[state._wall.length - 1] : null;
  state.chickenIndicator = indicator;
  const chick = settleChickens(state, indicator, [winner].concat(tenpaiSeats(state, [winner])));
  chick.forEach((n, i) => {
    deltas[i] += n;
  });
  const dou = settleDou(state, [winner].concat(tenpaiSeats(state, [winner])));
  dou.forEach((n, i) => {
    deltas[i] += n;
  });
  return { name: `${label(state, winner)} ${pat.name}${hot ? " 热炮" : ""} ${score}分`, deltas };
}

function tenpaiSeats(state, extra) {
  const set = new Set(extra || []);
  state.seats.forEach((s, i) => {
    if (isTenpai(s.hand, null, remain(state, s), flagsOf(state))) set.add(i);
  });
  return [...set];
}

function zoneTiles(seat, river) {
  const tiles = seat.hand.slice().concat(seat.huTiles);
  for (const m of seat.melds) tiles.push(...m.tiles);
  if (river) tiles.push(...seat.discards);
  return tiles;
}

function settleChickens(state, indicator, ting) {
  const deltas = [0, 0, 0, 0];
  const tingSet = new Set(ting);
  const opt = state.rules.opt;
  const face = (tiles) => tiles.reduce((sum, t) => sum + chickenValue(t, indicator, opt), 0);
  for (const i of ting) {
    if (i === state.voidSeat) continue;
    const pts = face(zoneTiles(state.seats[i], true));
    for (let j = 0; j < 4; j++) if (j !== i) {
      deltas[j] -= pts;
      deltas[i] += pts;
    }
    for (const key of [YAOJI, WUGU]) {
      const rec = state.chong[key];
      if (!rec) continue;
      const holder = rec.movedTo == null ? rec.owner : rec.movedTo;
      if (holder !== i) continue;
      const sample = key;
      const bonus = chickenValue(sample, indicator, opt) || 1;
      for (let j = 0; j < 4; j++) if (j !== i) {
        deltas[j] -= bonus;
        deltas[i] += bonus;
      }
    }
  }
  state.seats.forEach((s, i) => {
    if (tingSet.has(i) || i === state.voidSeat) return;
    for (const t of s.discards) {
      const n = NORM(t);
      if (n !== YAOJI && n !== WUGU) continue;
      let pts = chickenValue(t, indicator, opt);
      const rec = state.chong[n];
      if (rec && rec.owner === i && rec.movedTo == null) pts *= 2;
      for (const w of ting) {
        deltas[i] -= pts;
        deltas[w] += pts;
      }
    }
  });
  for (const key of [YAOJI]) {
    const rec = state.chong[key];
    if (!rec || rec.movedTo == null) continue;
    if (!tingSet.has(rec.movedTo) || tingSet.has(rec.owner)) continue;
    deltas[rec.owner] -= 1;
    deltas[rec.movedTo] += 1;
  }
  return deltas;
}

function settleDou(state, ting) {
  const deltas = [0, 0, 0, 0];
  const tingSet = new Set(ting);
  state.seats.forEach((s, i) => {
    if (i === state.voidSeat) return;
    for (const m of s.melds) {
      if (m.type !== "ankan" && m.type !== "kakan" && m.type !== "minkan") continue;
      if (tingSet.has(i)) {
        if (m.type === "minkan") {
          deltas[m.from] -= 3;
          deltas[i] += 3;
        } else {
          for (let j = 0; j < 4; j++) if (j !== i) {
            deltas[j] -= 3;
            deltas[i] += 3;
          }
        }
      } else if (m.type === "minkan") {
        if (tingSet.has(m.from)) {
          deltas[i] -= 3;
          deltas[m.from] += 3;
        }
      } else {
        for (const w of ting) {
          deltas[i] -= 3;
          deltas[w] += 3;
        }
      }
    }
  });
  return deltas;
}

function finishHand(state, info) {
  info.deltas.forEach((n, i) => {
    state.seats[i].score += n;
  });
  const plan = makePlan(state, info);
  state.plan = plan;
  state.handsPlayed = plan.handsPlayed;
  state.result = { title: info.title, lines: info.lines, deltas: info.deltas };
  state.pending = null;
  state.phase = plan.matchOver ? "matchend" : "handend";
  state.gameOver = !!plan.matchOver;
  state.matchOver = !!plan.matchOver;
  log(state, info.title);
  if (plan.matchOver) log(state, "整场结束");
}

function makePlan(state, info) {
  const rules = state.rules;
  let dealer = state.dealer;
  let kyoku = state.kyoku;
  let honba = state.honba;
  let sticks = state.sticks;
  let lian = state.lian;
  let handsDone = state.handsDone;
  const played = state.handsPlayed + 1;
  const winners = info.winners || [];
  const draw = !!info.draw;
  let stay = false;
  if (rules.dealer === "riichi") {
    const dealerTenpai = (info.tenpai || []).includes(state.dealer);
    const dealerWin = winners.includes(state.dealer);
    if (draw) {
      honba += 1;
      if (info.reason === "abort" || dealerTenpai) stay = true;
      else {
        kyoku += 1;
        dealer = nextSeat(state, state.dealer);
      }
    } else if (dealerWin) {
      honba += 1;
      stay = true;
    } else {
      kyoku += 1;
      honba = 0;
      dealer = nextSeat(state, state.dealer);
    }
  } else if (rules.dealer === "winner") {
    if (draw || !winners.length) stay = true;
    else dealer = winners[0];
  } else if (rules.dealer === "rotate") {
    dealer = nextSeat(state, state.dealer);
  } else if (rules.dealer === "zhuoji") {
    if (!draw && winners.length === 1) dealer = winners[0];
    else if (draw) {
      const ting = info.tenpai || [];
      if (ting.includes(state.dealer) || ting.length === 0 || ting.length === 4) stay = true;
      else if (ting.length === 3) dealer = [0, 1, 2, 3].find((i) => !ting.includes(i));
      else dealer = closest(state, state.dealer, ting);
    }
  } else if (draw || winners.includes(state.dealer)) stay = true;
  else dealer = nextSeat(state, state.dealer);

  if (stay) dealer = state.dealer;
  if (rules.engine === "minnan") lian = stay ? Math.min(8, (state.lian || 1) * 2) : 1;
  if (rules.round !== "riichi") {
    if (!(stay && !rules.renchanCounts)) handsDone += 1;
  }
  let matchOver = false;
  if (rules.round === "riichi") {
    const limit = rules.opt.match === "east" ? 4 : 8;
    if (kyoku >= limit) matchOver = true;
    if (rules.opt.tobi !== false && state.seats.some((s) => s.score < 0)) matchOver = true;
  } else if (handsDone >= rules.hands || played >= rules.hands * 4) matchOver = true;
  return { dealer, kyoku, honba, sticks, lian, handsDone, handsPlayed: played, matchOver };
}

function endDraw(state, reason) {
  const abort = ["九种九牌", "四风连打", "四杠散了", "四家立直"].includes(reason);
  const deltas = [0, 0, 0, 0];
  const tenpai = [];
  if (!abort && state.rules.engine === "riichi") {
    state.seats.forEach((s, i) => {
      if (isTenpai(s.hand, null, remain(state, s), flagsOf(state))) tenpai.push(i);
    });
    const noten = [0, 1, 2, 3].filter((i) => !tenpai.includes(i));
    if (tenpai.length > 0 && noten.length > 0) {
      if (tenpai.length === 1) noten.forEach((i) => {
        deltas[i] -= 1000;
        deltas[tenpai[0]] += 1000;
      });
      else if (tenpai.length === 2) noten.forEach((i, idx) => {
        deltas[i] -= 1500;
        deltas[tenpai[idx]] += 1500;
      });
      else noten.forEach((i) => {
        tenpai.forEach((t) => {
          deltas[i] -= 1000;
          deltas[t] += 1000;
        });
      });
    }
    nagashi(state, deltas);
  }
  if (!abort && state.rules.engine === "xueliu") chaJiao(state, deltas);
  if (!abort && state.rules.engine === "zhuoji") {
    const ting = tenpaiSeats(state, []);
    ting.forEach((i) => tenpai.push(i));
    const lines = zhuojiDraw(state, ting, deltas);
    finishHand(state, { title: reason || "流局", lines, deltas, winners: [], draw: true, tenpai: ting, reason: "draw" });
    return;
  }
  const lines = deltas.map((n, i) => `${label(state, i)} ${n > 0 ? "+" : ""}${n}`);
  finishHand(state, {
    title: reason || "流局",
    lines,
    deltas,
    winners: [],
    draw: true,
    tenpai,
    reason: abort ? "abort" : "draw",
  });
}

function nagashi(state, deltas) {
  state.seats.forEach((s, i) => {
    if (!s.discards.length || s.stolen) return;
    if (!s.discards.every((t) => isTerminalOrHonor(t))) return;
    const ctx = { tsumo: true, dealer: i === state.dealer, dealerSeat: state.dealer, honba: 0 };
    const pay = i === state.dealer ? { each: 4000 } : { dealerPay: 4000, otherPay: 2000 };
    for (let j = 0; j < 4; j++) if (j !== i) {
      const loss = i === state.dealer ? pay.each : j === state.dealer ? pay.dealerPay : pay.otherPay;
      deltas[j] -= loss;
      deltas[i] += loss;
    }
    log(state, `${label(state, i)}流局满贯`);
  });
}

function chaJiao(state, deltas) {
  const cap = Number(state.rules.opt.cap) || 16 || 16;
  const maxPay = xueliuPay(cap || 16, cap || 16).pay;
  const huazhu = [];
  const ting = [];
  state.seats.forEach((s, i) => {
    if (s.huCount > 0) return;
    const suits = new Set();
    zoneTiles(s, false).forEach((t) => {
      const u = suitOf(t);
      if (u >= 0) suits.add(u);
    });
    if (suits.size >= 3) huazhu.push(i);
    else if (isTenpai(s.hand, null, remain(state, s), flagsOf(state))) ting.push(i);
  });
  const others = [0, 1, 2, 3].filter((i) => !huazhu.includes(i));
  for (const h of huazhu) {
    for (const o of others) {
      deltas[h] -= maxPay;
      deltas[o] += maxPay;
    }
  }
  for (const i of [0, 1, 2, 3]) {
    if (huazhu.includes(i) || ting.includes(i) || state.seats[i].huCount > 0) continue;
    for (const t of ting) {
      const w = waitsOf(state.seats[t].hand, null, remain(state, state.seats[t]), flagsOf(state));
      let best = 1;
      for (const tile of w) {
        const info = xueliuFan(state.seats[t].hand.concat(tile), state.seats[t].melds, { tsumo: false });
        if (info && info.fan > best) best = info.fan;
      }
      const pay = xueliuPay(best, Number(state.rules.opt.cap) || 0).pay;
      deltas[i] -= pay;
      deltas[t] += pay;
    }
  }
}

function zhuojiDraw(state, ting, deltas) {
  const noten = [0, 1, 2, 3].filter((i) => !ting.includes(i));
  for (const t of ting) {
    const w = waitsOf(state.seats[t].hand, null, remain(state, state.seats[t]), flagsOf(state));
    let best = 1;
    for (const tile of w) {
      const pat = zhuojiPattern(state.seats[t].hand.concat(tile), state.seats[t].melds, { tsumo: false });
      if (pat && pat.score > best) best = pat.score;
    }
    for (const n of noten) {
      deltas[n] -= best;
      deltas[t] += best;
    }
  }
  return deltas.map((n, i) => `${label(state, i)} ${n > 0 ? "+" : ""}${n}`);
}

function presentMahjong(state, clientId) {
  if (!state) return null;
  const you = state.seats.findIndex((s) => s.clientId === clientId);
  const reveal = state.phase === "handend" || state.phase === "matchend";
  return {
    gameType: "mahjong",
    variant: state.variant,
    variantName: state.variantName,
    note: state.note,
    settingLines: state.settingLines,
    phase: state.phase,
    dir: state.dir,
    dealer: state.dealer,
    current: state.current,
    turn: state.turn,
    wallCount: (state._wall || []).length,
    jin: state.jin,
    jinIndicator: state.jinIndicator,
    dora: doraTiles(state, false),
    doraIndicators: doraIndicators(state),
    chickenIndicator: reveal ? state.chickenIndicator || null : null,
    kyoku: state.kyoku,
    honba: state.honba,
    sticks: state.sticks,
    lian: state.lian,
    handNo: state.handNo,
    handsTarget: state.rules.hands,
    round: state.rules.round,
    roundText: state.rules.round === "riichi" ? roundTitle(state) : `第 ${Math.max(state.handNo, 1)} / ${state.rules.hands} 局`,
    log: state.log.slice(-16),
    result: state.result,
    gameStarted: state.gameStarted,
    gameOver: state.gameOver,
    matchOver: state.matchOver,
    you,
    lastDiscard: state.lastDiscard,
    pendingFrom: state.pending ? state.pending.from : null,
    seats: state.seats.map((s, i) => ({
      color: s.color,
      score: s.score,
      wind: windName(state, i),
      dealer: i === state.dealer,
      hand: reveal || i === you ? s.hand.slice() : null,
      handCount: s.hand.length,
      drawn: i === you ? s.drawn : null,
      melds: s.melds,
      discards: s.discards.slice(),
      flowers: s.flowers.slice(),
      baiShown: s.baiShown,
      huTiles: s.huTiles.slice(),
      dingque: state.phase === "dingque" && i !== you ? null : s.dingque,
      riichi: s.riichi,
      youjin: s.youjin,
      huCount: s.huCount,
      locked: s.locked,
      online: !!s.clientId,
    })),
    actions: you >= 0 ? actionsFor(state, you) : { buttons: [], legal: [], riichiTiles: [], youjinTiles: [] },
  };
}

function actionsFor(state, seat) {
  const buttons = [];
  const s = state.seats[seat];
  if (!s) return { buttons, legal: [], riichiTiles: [], youjinTiles: [] };
  if (state.phase === "handend") {
    buttons.push({ action: "next", label: "下一局" });
    return { buttons, legal: [], riichiTiles: [], youjinTiles: [] };
  }
  if (state.phase === "dingque" && s.dingque == null) {
    ["万", "筒", "条"].forEach((name, suit) => buttons.push({ action: "dingque", label: `缺${name}`, suit }));
    return { buttons, legal: [], riichiTiles: [], youjinTiles: [] };
  }
  if (state.phase === "qiangjin") {
    for (const c of qiangCandidates(state)) {
      if (c.seat !== seat) continue;
      if (c.kind === "tianhu") buttons.push({ action: "tianhu", label: "天胡" });
      if (c.kind === "qiangjin") buttons.push({ action: "qiangjin", label: "抢金", pick: seat === state.dealer });
    }
    if (buttons.length) buttons.push({ action: "pass", label: "过" });
    return {
      buttons,
      legal: seat === state.dealer ? dealerQiangDiscards(state) : [],
      riichiTiles: [],
      youjinTiles: [],
    };
  }
  if (state.phase === "youjin" && state.youjinRun && state.youjinRun.at === seat && s.drawn != null) {
    if (canHu(state, seat, s.drawn, "tsumo")) buttons.push({ action: "hu", label: "胡" });
    buttons.push({ action: "pass", label: "过" });
    return { buttons, legal: [], riichiTiles: [], youjinTiles: [] };
  }
  if (state.phase === "claim" && state.pending && state.pending.options[seat] && !state.pending.resp[seat]) {
    const o = state.pending.options[seat];
    if (o.hu) buttons.push({ action: "hu", label: state.pending.qianggang ? "抢杠" : "胡" });
    if (o.pon) buttons.push({ action: "pon", label: "碰" });
    if (o.minkan) buttons.push({ action: "kan", label: "杠", kind: "minkan", tile: state.pending.tile });
    (o.chi || []).forEach((tiles) => {
      buttons.push({ action: "chi", label: `吃 ${tiles.map(tileName).join("")}`, tiles });
    });
    buttons.push({ action: "pass", label: "过" });
    return { buttons, legal: [], riichiTiles: [], youjinTiles: [] };
  }
  if (state.phase === "play" && state.current === seat) {
    const drawn = s.drawn;
    if (canHu(state, seat, drawn, "tianhu") && s.turns === 0 && seat === state.dealer && !state.openCall) {
      buttons.push({ action: "tianhu", label: "天胡" });
    }
    if (s.anyWin) buttons.push({ action: "hu", label: ["游金", "双游", "三游"][Math.max(0, s.youjin - 1)] || "游金" });
    else if (canHu(state, seat, drawn, "tsumo")) buttons.push({ action: "hu", label: "自摸" });
    if ((state.rules.engine === "minnan" || state.rules.engine === "putian") && state.rules.opt.sanjindao !== false && state.jin != null && jinCount(s.hand, state.jin) >= 3) {
      buttons.push({ action: "sanjin", label: "三金倒" });
    }
    if (s.anyWin && s.youjin < 3 && drawn != null && state.jin != null && NORM(drawn) === state.jin) {
      buttons.push({ action: "upgrade", label: s.youjin <= 1 ? "升级双游" : "升级三游" });
    }
    if ((state.rules.engine === "minnan") && state.rules.opt.flowerHu !== false && s.flowers.length >= 8) {
      buttons.push({ action: "flower", label: "八张花" });
    }
    if (state.rules.engine === "riichi" && !state.openCall && s.turns === 0 && nineKinds(s.hand)) {
      buttons.push({ action: "nine", label: "九种九牌" });
    }
    for (const tile of ankanTiles(s)) buttons.push({ action: "kan", label: `暗杠 ${tileName(tile)}`, kind: "ankan", tile });
    for (const tile of kakanTiles(s)) buttons.push({ action: "kan", label: `补杠 ${tileName(tile)}`, kind: "kakan", tile });
    const legal = legalDiscards(state, seat);
    const riichiTiles = [];
    if (state.rules.engine === "riichi" && !s.riichi && isMenzenSeat(s) && s.score >= 1000) {
      for (const t of legal) {
        const hand = s.hand.slice();
        removeOne(hand, t);
        if (isTenpai(hand, null, remain(state, s), flagsOf(state))) riichiTiles.push(t);
      }
    }
    const youjinTiles = [];
    if (youjinOn(state)) {
      for (const t of legal) if (canDeclareYoujin(state, seat, t)) youjinTiles.push(t);
    }
    if (riichiTiles.length) buttons.push({ action: "riichi", label: "立直", pick: true });
    if (youjinTiles.length) buttons.push({ action: "youjin", label: "游金", pick: true });
    return { buttons, legal, riichiTiles, youjinTiles, canDiscard: true };
  }
  return { buttons, legal: [], riichiTiles: [], youjinTiles: [] };
}

function ankanTiles(seat) {
  const seen = new Set();
  const out = [];
  for (const t of seat.hand) {
    const n = NORM(t);
    if (seen.has(n)) continue;
    if (countNorm(seat.hand, n) >= 4) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

function kakanTiles(seat) {
  const out = [];
  for (const m of seat.melds) {
    if (m.type !== "pon") continue;
    const n = NORM(m.tiles[0]);
    if (countNorm(seat.hand, n) >= 1) out.push(n);
  }
  return out;
}

function setupScenario(state, spec) {
  spec.hands.forEach((hand, i) => {
    state.seats[i].hand = hand.slice();
    if (spec.ids) state.seats[i].clientId = spec.ids[i];
  });
  state._wall = (spec.wall || []).slice();
  state._dead = spec.dead || state._dead || [];
  if (spec.jin != null) state.jin = spec.jin;
  state.phase = "play";
  state.current = spec.current || 0;
  state.turn = state.seats[state.current].color;
  state.gameStarted = true;
  state.dealer = spec.dealer || 0;
}

module.exports = {
  createMahjongState,
  ensureMahjongPlayer,
  cleanupMahjongPlayer,
  resetMahjongState,
  surrenderMahjong,
  applyMahjongAction,
  presentMahjong,
  setupScenario,
};
