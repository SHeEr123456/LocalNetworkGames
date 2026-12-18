/**
 * 各规则计分。日麻按雀魂点数表；血流按 2^(番-1)；
 * 捉鸡牌型取最高；泉厦按底分倍数；莆田按百科倍数。
 */

const { NORM, isTerminalOrHonor, isSimple, suitOf, YAOJI, WUGU, GREEN, nextInSuit } = require("./tiles");
const { decompositions } = require("./agari");

function ceil100(n) {
  return Math.ceil(n / 100) * 100;
}

function roundWindTile(kyoku) {
  return 27 + Math.floor((kyoku || 0) / 4);
}

function seatWindTile(dealer, seat) {
  return 27 + (((seat - dealer) % 4) + 4) % 4;
}

function isMenzen(melds) {
  return !(melds || []).some((m) => m.type === "chi" || m.type === "pon" || m.type === "minkan" || m.type === "kakan");
}

function waitShape(meld, win) {
  if (!meld || meld.type !== "chi" || !meld.tookWin) return null;
  const t = NORM(win);
  const [a, b, c] = meld.tiles;
  if (a < 0) return null;
  if (a % 9 === 0 && t === c) return "penchan";
  if (a % 9 === 6 && t === a) return "penchan";
  if (t === b) return "kanchan";
  if (t === a || t === c) return "ryanmen";
  return null;
}

function markVariants(decomp, win) {
  if (decomp.kind !== "standard") return [decomp];
  const t = NORM(win);
  const baseMelds = decomp.melds.map((m) => ({ ...m, tiles: m.tiles.slice(), tookWin: false }));
  const basePair = { ...decomp.pair, tookWin: false };
  const options = [];
  if (basePair.tile === t) {
    options.push({ kind: "standard", pair: { ...basePair, tookWin: true }, melds: baseMelds });
  }
  baseMelds.forEach((m, idx) => {
    if (m.tiles.includes(t)) {
      options.push({
        kind: "standard",
        pair: { ...basePair, tookWin: false },
        melds: baseMelds.map((x, i) => (i === idx ? { ...x, tookWin: true } : { ...x, tookWin: false })),
      });
    }
  });
  if (!options.length) options.push({ kind: "standard", pair: basePair, melds: baseMelds });
  return options;
}

function meldFu(m, tsumo) {
  const tile = (m.tiles || []).find((t) => t >= 0);
  if (tile == null || tile < 0) return 0;
  const term = isTerminalOrHonor(tile);
  if (m.type === "chi") return 0;
  if (m.type === "ankan") return term ? 32 : 16;
  if (m.type === "minkan" || m.type === "kakan") return term ? 16 : 8;
  const opened = m.type === "pon" && m.fromOpen;
  const closed = m.type === "ankan" || (m.type === "pon" && !m.fromOpen && (tsumo || !m.tookWin));
  if (m.type === "pon" && (opened || !closed)) return term ? 4 : 2;
  if (m.type === "pon" && closed) return term ? 8 : 4;
  return 0;
}

function pairFu(tile, ctx) {
  if (tile == null || tile < 0) return 0;
  let n = 0;
  if (tile >= 31 && tile <= 33) n++;
  if (tile === ctx.seatWind) n++;
  if (tile === ctx.roundWind) n++;
  return n * 2;
}

function fuOf(decomp, openMelds, ctx) {
  if (decomp.kind === "chiitoi") return { fu: 25, pinfu: false };
  if (decomp.kind === "kokushi") return { fu: 0, pinfu: false, yakuman: true };
  const menzen = isMenzen(openMelds);
  const pairExtra = pairFu(decomp.pair.tile, ctx);
  const allChi = decomp.melds.every((m) => m.type === "chi") && openMelds.length === 0;
  const ryanmen = decomp.melds.some((m) => waitShape(m, ctx.winTile) === "ryanmen");
  const pinfu = menzen && allChi && pairExtra === 0 && ryanmen && !decomp.pair.tookWin;
  if (pinfu) return { fu: ctx.tsumo ? 20 : 30, pinfu: true };

  let fu = 20;
  if (menzen && !ctx.tsumo) fu += 10;
  if (ctx.tsumo) fu += 2;
  fu += pairExtra;
  if (decomp.pair.tookWin) fu += 2;
  for (const m of decomp.melds) {
    const shape = waitShape(m, ctx.winTile);
    if (shape === "kanchan" || shape === "penchan") fu += 2;
    fu += meldFu(m, ctx.tsumo);
  }
  for (const m of openMelds) fu += meldFu(m, ctx.tsumo);
  fu = Math.ceil(fu / 10) * 10;
  return { fu, pinfu: false };
}

function countMap(tiles) {
  const counts = new Array(34).fill(0);
  for (const t of tiles) {
    const n = NORM(t);
    if (n >= 0 && n < 34) counts[n]++;
  }
  return counts;
}

function allTileNorms(concealed, openMelds) {
  const list = concealed.map(NORM);
  for (const m of openMelds || []) for (const t of m.tiles || []) list.push(NORM(t));
  return list;
}

function yakuOf(decomp, openMelds, ctx, counts) {
  const names = [];
  let han = 0;
  let yakuman = 0;
  const menzen = isMenzen(openMelds);
  const push = (n, name) => {
    if (n > 0) {
      han += n;
      names.push(name);
    }
  };
  const pushY = (n, name) => {
    if (n > 0) {
      yakuman += n;
      names.push(name);
    }
  };

  if (ctx.tenhou) pushY(1, "天和");
  if (ctx.chiihou) pushY(1, "地和");
  if (decomp.kind === "kokushi") {
    const pure = ctx.kokushi13;
    pushY(pure ? 2 : 1, pure ? "国士无双十三面" : "国士无双");
    return { han: 0, yakuman, names };
  }

  const melds = decomp.kind === "standard" ? decomp.melds.concat(openMelds.map(asOpen)) : [];
  const groups = melds.filter((m) => m.type !== "pair");

  if (decomp.kind === "chiitoi") push(2, "七对子");

  if (ctx.doubleRiichi) push(2, "双立直");
  else if (ctx.riichi) push(1, "立直");
  if (ctx.ippatsu && (ctx.riichi || ctx.doubleRiichi)) push(1, "一发");
  if (menzen && ctx.tsumo) push(1, "门前清自摸和");
  if (ctx.rinshan) push(1, "岭上开花");
  if (ctx.chankan) push(1, "抢杠");
  if (ctx.haitei) push(1, "海底摸月");
  if (ctx.houtei) push(1, "河底捞鱼");

  if (decomp.kind === "standard") {
    const fuInfo = fuOf(decomp, openMelds, ctx);
    if (fuInfo.pinfu) push(1, "平和");
    if (menzen) {
      const chiKeys = decomp.melds.filter((m) => m.type === "chi").map((m) => m.tiles.join(","));
      const bag = {};
      for (const k of chiKeys) bag[k] = (bag[k] || 0) + 1;
      const pairs = Object.values(bag).reduce((s, n) => s + Math.floor(n / 2), 0);
      if (pairs >= 2) push(3, "二杯口");
      else if (pairs === 1) push(1, "一杯口");
    }
    const pungs = groups.filter((m) => m.type === "pon" || m.type === "minkan" || m.type === "ankan" || m.type === "kakan");
    if (pungs.length === 4 && decomp.kind === "standard") push(2, "对对和");
    for (const m of pungs) {
      const tile = m.tiles.find((t) => t >= 0);
      if (tile == null) continue;
      if (tile === 31) push(1, "役牌中");
      else if (tile === 32) push(1, "役牌发");
      else if (tile === 33) push(1, "役牌白");
      if (tile === ctx.seatWind) push(1, "役牌自风");
      if (tile === ctx.roundWind && tile !== ctx.seatWind) push(1, "役牌场风");
      if (tile === ctx.roundWind && tile === ctx.seatWind) push(1, "役牌场风");
    }
    const dragonPungs = pungs.filter((m) => {
      const t = m.tiles.find((x) => x >= 0);
      return t >= 31 && t <= 33;
    });
    const dragonPair = decomp.pair.tile >= 31 && decomp.pair.tile <= 33;
    if (dragonPungs.length === 3) pushY(1, "大三元");
    else if (dragonPungs.length === 2 && dragonPair) push(2, "小三元");

    const windPungs = pungs.filter((m) => {
      const t = m.tiles.find((x) => x >= 0);
      return t >= 27 && t <= 30;
    });
    const windPair = decomp.pair.tile >= 27 && decomp.pair.tile <= 30;
    if (windPungs.length === 4) pushY(2, "大四喜");
    else if (windPungs.length === 3 && windPair) pushY(1, "小四喜");

    const closedPungs = [];
    for (const m of decomp.melds) {
      if (m.type === "pon" && (ctx.tsumo || !m.tookWin)) closedPungs.push(m);
    }
    for (const m of openMelds) if (m.type === "ankan") closedPungs.push(m);
    if (closedPungs.length === 4) pushY(decomp.pair.tookWin ? 2 : 1, decomp.pair.tookWin ? "四暗刻单骑" : "四暗刻");
    else if (closedPungs.length === 3) push(2, "三暗刻");

    const kans = openMelds.filter((m) => m.type === "ankan" || m.type === "minkan" || m.type === "kakan");
    if (kans.length === 4) pushY(1, "四杠子");
    else if (kans.length === 3) push(2, "三杠子");

    const chows = groups.filter((m) => m.type === "chi" && m.tiles[0] >= 0 && m.tiles[0] < 27);
    const byRank = {};
    for (const m of chows) {
      const rank = m.tiles[0] % 9;
      const suit = Math.floor(m.tiles[0] / 9);
      const key = String(rank);
      byRank[key] = byRank[key] || new Set();
      byRank[key].add(suit);
    }
    if (Object.values(byRank).some((set) => set.size >= 3)) push(menzen ? 2 : 1, "三色同顺");
    const pungRank = {};
    for (const m of pungs) {
      const tile = m.tiles.find((t) => t >= 0);
      if (tile == null || tile >= 27) continue;
      const rank = tile % 9;
      const suit = Math.floor(tile / 9);
      pungRank[rank] = pungRank[rank] || new Set();
      pungRank[rank].add(suit);
    }
    if (Object.values(pungRank).some((set) => set.size >= 3)) push(2, "三色同刻");

    for (let suit = 0; suit < 3; suit++) {
      const ranks = new Set(chows.filter((m) => Math.floor(m.tiles[0] / 9) === suit).map((m) => m.tiles[0] % 9));
      if (ranks.has(0) && ranks.has(3) && ranks.has(6)) {
        push(menzen ? 2 : 1, "一气通贯");
        break;
      }
    }
  }

  const norms = [];
  counts.forEach((c, i) => {
    for (let k = 0; k < c; k++) norms.push(i);
  });
  const allSimple = norms.length > 0 && norms.every((t) => isSimple(t));
  const allTermHonor = norms.length > 0 && norms.every((t) => isTerminalOrHonor(t));
  const suits = new Set(norms.map(suitOf).filter((s) => s >= 0));
  const honors = norms.some((t) => t >= 27);
  if (allSimple && (menzen || ctx.kuitan)) push(1, "断幺九");
  if (allTermHonor && decomp.kind !== "chiitoi") {
    const allTerm = norms.every((t) => t < 27);
    if (allTerm) pushY(1, "清老头");
    else if (norms.every((t) => t >= 27)) pushY(1, "字一色");
    else push(2, "混老头");
  }
  if (decomp.kind === "chiitoi" && allTermHonor && !norms.every((t) => t >= 27) && !norms.every((t) => t < 27)) {
    push(2, "混老头");
  }
  if (norms.every((t) => t >= 27) && decomp.kind === "chiitoi") pushY(1, "字一色");
  const greenSet = new Set([19, 20, 21, 23, 25, GREEN]);
  if (norms.length && norms.every((t) => greenSet.has(t))) pushY(1, "绿一色");

  if (suits.size === 1 && !honors) push(menzen ? 6 : 5, "清一色");
  else if (suits.size === 1 && honors) push(menzen ? 3 : 2, "混一色");

  if (decomp.kind === "standard" && groups.length) {
    const sets = groups.concat([{ type: "pair", tiles: [decomp.pair.tile, decomp.pair.tile] }]);
    const chanta = sets.every((m) => (m.tiles || []).some((t) => t >= 0 && isTerminalOrHonor(t)));
    const junchan = chanta && sets.every((m) => (m.tiles || []).some((t) => t >= 0 && t < 27 && isTerminalOrHonor(t))) && !honors;
    if (junchan) push(menzen ? 3 : 2, "纯全带幺九");
    else if (chanta && !allTermHonor) push(menzen ? 2 : 1, "混全带幺九");
  }

  if (menzen && suits.size === 1 && !honors && decomp.kind !== "chiitoi") {
    const suit = [...suits][0];
    const base = [3, 1, 1, 1, 1, 1, 1, 1, 3];
    let extra = -1;
    let ok = true;
    for (let r = 0; r < 9; r++) {
      const c = counts[suit * 9 + r] || 0;
      const d = c - base[r];
      if (d < 0) ok = false;
      else if (d > 0) {
        if (extra >= 0) ok = false;
        extra = r;
      }
    }
    for (let i = 0; i < 34; i++) if (Math.floor(i / 9) !== suit && counts[i]) ok = false;
    if (ok && extra >= 0) {
      const winRank = NORM(ctx.winTile) % 9;
      const pure = Math.floor(NORM(ctx.winTile) / 9) === suit && winRank === extra;
      pushY(pure ? 2 : 1, pure ? "纯正九莲宝灯" : "九莲宝灯");
    }
  }

  return { han, yakuman, names };
}

function asOpen(m) {
  if (m.type === "chi") return { type: "chi", tiles: m.tiles.map(NORM), wilds: 0 };
  if (m.type === "ankan") return { type: "ankan", tiles: m.tiles.map(NORM), wilds: 0 };
  if (m.type === "minkan" || m.type === "kakan") return { type: m.type, tiles: m.tiles.map(NORM), wilds: 0, fromOpen: true };
  return { type: "pon", tiles: m.tiles.map(NORM), wilds: 0, fromOpen: true };
}

function pointsOf(han, fu, yakuman, dealer, tsumo) {
  if (yakuman > 0) {
    const n = yakuman;
    if (tsumo && dealer) return { each: 16000 * n, total: 48000 * n, name: n > 1 ? `${n}倍役满` : "役满" };
    if (tsumo) return { dealerPay: 16000 * n, otherPay: 8000 * n, total: 32000 * n, name: n > 1 ? `${n}倍役满` : "役满" };
    if (dealer) return { pay: 48000 * n, total: 48000 * n, name: n > 1 ? `${n}倍役满` : "役满" };
    return { pay: 32000 * n, total: 32000 * n, name: n > 1 ? `${n}倍役满` : "役满" };
  }
  let level = "";
  let base;
  if (han >= 26) return pointsOf(0, 0, 2, dealer, tsumo);
  if (han >= 13) return pointsOf(0, 0, 1, dealer, tsumo);
  if (han >= 11) {
    base = 6000;
    level = "三倍满";
  } else if (han >= 8) {
    base = 4000;
    level = "倍满";
  } else if (han >= 6) {
    base = 3000;
    level = "跳满";
  } else if (han >= 5) {
    base = 2000;
    level = "满贯";
  } else {
    base = fu * 2 ** (2 + han);
    if (base > 2000) {
      base = 2000;
      level = "满贯";
    }
  }
  if (tsumo && dealer) {
    const each = ceil100(base * 2);
    return { each, total: each * 3, name: level };
  }
  if (tsumo) {
    const dealerPay = ceil100(base * 2);
    const otherPay = ceil100(base);
    return { dealerPay, otherPay, total: dealerPay + otherPay * 2, name: level };
  }
  if (dealer) return { pay: ceil100(base * 6), total: ceil100(base * 6), name: level };
  return { pay: ceil100(base * 4), total: ceil100(base * 4), name: level };
}

function countDora(tiles, doraList) {
  let n = 0;
  for (const t of tiles) {
    if (t >= 100) n++;
    const id = NORM(t);
    for (const d of doraList || []) if (id === d) n++;
  }
  return n;
}

/**
 * @returns {null|{han:number, fu:number, names:string[], pay:object, yakuman:number}}
 */
function bestRiichi(concealed, openMelds, ctx) {
  const flags = { seven: true, kokushi: !(openMelds || []).length };
  const decomps = decompositions(concealed, null, 4 - (openMelds || []).length, flags);
  if (!decomps.length && flags.kokushi) {
    /* decompositions already included kokushi when length matches */
  }
  const counts = countMap(concealed);
  for (const m of openMelds || []) for (const t of m.tiles || []) {
    const n = NORM(t);
    if (n < 34) counts[n]++;
  }
  let kokushi13 = false;
  if (!(openMelds || []).length) {
    const before = countMap(concealed.filter((t, i) => !(i === concealed.lastIndexOf(ctx.winTile) && NORM(t) === NORM(ctx.winTile)) || concealed.indexOf(t) !== i));
    // 十三面：去掉和张后正好是十三种幺九各一张
    const without = [];
    let removed = false;
    for (const t of concealed) {
      if (!removed && NORM(t) === NORM(ctx.winTile)) {
        removed = true;
        continue;
      }
      without.push(t);
    }
    const c2 = countMap(without);
    kokushi13 = TERMS_OK(c2);
  }
  ctx = { ...ctx, kokushi13, kuitan: ctx.kuitan !== false };

  let best = null;
  const consider = (decomp) => {
    const marked = decomp.kind === "standard" ? markVariants(decomp, ctx.winTile) : [decomp];
    for (const one of marked) {
      const y = yakuOf(one, openMelds || [], ctx, counts);
      if (!y.yakuman && y.han <= 0) continue;
      let han = y.han;
      const names = y.names.slice();
      if (!y.yakuman) {
        const doraTiles = allTilesOf(concealed, openMelds);
        const doraN = countDora(doraTiles, ctx.dora);
        const uraN = ctx.riichi || ctx.doubleRiichi ? countDora(doraTiles, ctx.ura) : 0;
        if (doraN) {
          han += doraN;
          names.push(doraN > 1 ? `宝牌${doraN}` : "宝牌");
        }
        if (uraN) {
          han += uraN;
          names.push(uraN > 1 ? `里宝${uraN}` : "里宝");
        }
      }
      const fuInfo = y.yakuman ? { fu: 0 } : fuOf(one, openMelds || [], ctx);
      const pay = pointsOf(y.yakuman ? 0 : han, fuInfo.fu, y.yakuman, ctx.dealer, ctx.tsumo);
      const total = pay.total;
      if (!best || total > best.pay.total || (total === best.pay.total && han > best.han)) {
        best = { han: y.yakuman ? 13 * y.yakuman : han, fu: fuInfo.fu, names, pay, yakuman: y.yakuman };
      }
    }
  };
  for (const d of decomps) consider(d);
  return best;
}

const TERM_LIST = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
function TERMS_OK(counts) {
  if (TERM_LIST.some((t) => counts[t] !== 1)) return false;
  return counts.reduce((s, n) => s + n, 0) === 13;
}

function allTilesOf(concealed, openMelds) {
  const list = concealed.slice();
  for (const m of openMelds || []) list.push(...(m.tiles || []));
  return list;
}

function applyRiichiPayments(scores, winner, pao, best, ctx) {
  const deltas = [0, 0, 0, 0];
  const pay = best.pay;
  if (ctx.tsumo) {
    if (ctx.dealerSeat === winner) {
      for (let i = 0; i < 4; i++) if (i !== winner) deltas[i] -= pay.each;
      deltas[winner] += pay.each * 3;
    } else {
      for (let i = 0; i < 4; i++) {
        if (i === winner) continue;
        const loss = i === ctx.dealerSeat ? pay.dealerPay : pay.otherPay;
        deltas[i] -= loss;
        deltas[winner] += loss;
      }
    }
  } else {
    deltas[pao] -= pay.pay;
    deltas[winner] += pay.pay;
  }
  const honba = ctx.honba || 0;
  if (honba) {
    if (ctx.tsumo) {
      for (let i = 0; i < 4; i++) if (i !== winner) {
        deltas[i] -= 100 * honba;
        deltas[winner] += 100 * honba;
      }
    } else {
      deltas[pao] -= 300 * honba;
      deltas[winner] += 300 * honba;
    }
  }
  return deltas;
}

function xueliuFan(concealed, openMelds, ctx) {
  const all = allTilesOf(concealed, openMelds).map(NORM).filter((t) => t < 34);
  const counts = countMap(all);
  const suits = new Set(all.map(suitOf).filter((s) => s >= 0));
  const qing = suits.size === 1;
  const gens = counts.filter((c) => c === 4).length;
  const flags = { seven: !(openMelds || []).length, kokushi: false };
  const remaining = 4 - (openMelds || []).length;
  const decomps = decompositions(concealed, null, remaining, flags);
  let fan = 0;
  let name = "";
  const seven = decomps.some((d) => d.kind === "chiitoi");
  const pungs = decompositions(concealed, null, remaining, { seven: false, kokushi: false }).some(
    (d) => d.kind === "standard" && d.melds.every((m) => m.type === "pon"),
  );
  const calledChow = (openMelds || []).some((m) => m.type === "chi");
  const jingou = (openMelds || []).length === 4 && concealed.length === 2 && !calledChow;
  const pungHand = !calledChow && pungs;
  if (seven && qing && gens >= 1) {
    fan = 32;
    name = "清龙七对";
  } else if (seven && qing) {
    fan = 16;
    name = "清七对";
  } else if (jingou && qing) {
    fan = 16;
    name = "清金钩钓";
  } else if (pungHand && qing) {
    fan = 8;
    name = "清对";
  } else if (seven && gens >= 1) {
    fan = 8;
    name = "龙七对";
  } else if (seven) {
    fan = 4;
    name = "七对";
  } else if (jingou) {
    fan = 4;
    name = "金钩钓";
  } else if (qing) {
    fan = 4;
    name = "清一色";
  } else if (pungHand || jingou) {
    fan = 2;
    name = "对对胡";
  } else if (decomps.length) {
    fan = 1;
    name = "平胡";
  } else return null;
  const included = name.indexOf("龙七对") >= 0 ? 1 : 0;
  fan += Math.max(0, gens - included);
  if (ctx.gangkai) {
    fan += 1;
    name += " 杠上花";
  }
  if (ctx.qianggang) {
    fan += 1;
    name += " 抢杠";
  }
  if (ctx.haidi) {
    fan += 1;
    name += " 海底";
  }
  if (ctx.zimoFan && ctx.tsumo) {
    fan += 1;
    name += " 自摸";
  }
  return { fan, name };
}

function xueliuPay(fan, cap) {
  const used = cap > 0 ? Math.min(fan, cap) : fan;
  return { fan: used, pay: 2 ** (Math.max(used, 1) - 1) };
}

function zhuojiPattern(concealed, openMelds, ctx) {
  const all = allTilesOf(concealed, openMelds).map(NORM);
  const counts = countMap(all);
  const suits = new Set(all.map(suitOf).filter((s) => s >= 0));
  const qing = suits.size === 1;
  const gens = counts.filter((c) => c === 4).length;
  const remaining = 4 - (openMelds || []).length;
  const decomps = decompositions(concealed, null, remaining, { seven: !(openMelds || []).length, kokushi: false });
  if (!decomps.length) return null;
  const seven = decomps.some((d) => d.kind === "chiitoi");
  const calledChow = (openMelds || []).some((m) => m.type === "chi");
  const pungs = !calledChow && decomps.some((d) => d.kind === "standard" && d.melds.every((m) => m.type === "pon"));
  const dadiao = (openMelds || []).length === 4 && !calledChow;
  let score = 1;
  let name = "平胡";
  const take = (s, n) => {
    if (s > score) {
      score = s;
      name = n;
    }
  };
  if (seven && qing && gens >= 1) take(20, "清龙七对");
  if (seven && qing) take(17, "清七对");
  if (dadiao) take(17, "大吊车");
  if (pungs && qing) take(15, "清大对");
  if (seven && gens >= 1) take(10, "龙七对");
  if (qing && !pungs && !seven) take(10, "清一色");
  if (seven) take(7, "七对");
  if (pungs) take(5, "大对子");
  if (ctx.tianhu) take(33, "天胡");
  if (ctx.dihu) take(23, "地胡");
  if (ctx.tsumo) score += 1;
  if (ctx.gangkai) score += 1;
  return { score, name, ping: name === "平胡" || (name === "天胡" && score === 33) };
}

function chickenValue(tile, indicator, opt) {
  const n = NORM(tile);
  const chicken = indicator == null ? null : nextInSuit(indicator);
  let point = 0;
  const goldYao = indicator != null && NORM(indicator) === 26;
  const goldWu = indicator != null && NORM(indicator) === 15;
  if (opt.yaoji !== false && n === YAOJI) point = Math.max(point, goldYao ? 2 : 1);
  if (opt.wugu !== false && n === WUGU) point = Math.max(point, goldWu ? 2 : 1);
  if (chicken != null && n === chicken && point === 0) point = 1;
  if (opt.benji && indicator != null && n === NORM(indicator)) point = Math.max(point, 1);
  return point;
}

module.exports = {
  bestRiichi,
  applyRiichiPayments,
  xueliuFan,
  xueliuPay,
  zhuojiPattern,
  chickenValue,
  roundWindTile,
  seatWindTile,
  ceil100,
  isMenzen,
};
