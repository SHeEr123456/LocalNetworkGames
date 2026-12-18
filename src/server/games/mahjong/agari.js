/**
 * 和牌拆解
 * sets = 还要凑的面子数（不含已经副露的）
 * 十三张：4 面子 + 将；十六张：5 面子 + 将
 */

const { NORM } = require("./tiles");
const { TERMS } = require("./tiles");

function splitJin(tiles, jin) {
  const counts = new Array(34).fill(0);
  let jokers = 0;
  for (const t of tiles) {
    const n = NORM(t);
    if (n < 0 || n > 33) continue;
    if (jin != null && n === jin) jokers++;
    else counts[n]++;
  }
  return { counts, jokers };
}

function chiitoiOk(counts, jokers) {
  let tiles = jokers;
  let singles = 0;
  let pairs = 0;
  for (let i = 0; i < 34; i++) {
    const c = counts[i];
    tiles += c;
    if (!c) continue;
    if (c > 4) return false;
    if (c === 4) pairs += 2;
    else if (c === 3) {
      pairs += 1;
      singles += 1;
    } else if (c === 2) pairs += 1;
    else singles += 1;
  }
  if (tiles !== 14) return false;
  if (singles > jokers) return false;
  const left = jokers - singles;
  if (left % 2 !== 0) return false;
  return pairs + singles + left / 2 === 7;
}

function kokushiOk(counts) {
  let sum = 0;
  let pair = 0;
  for (let i = 0; i < 34; i++) sum += counts[i];
  if (sum !== 14) return false;
  for (let i = 0; i < 34; i++) {
    if (!TERMS.includes(i) && counts[i]) return false;
  }
  for (const t of TERMS) {
    if (counts[t] < 1 || counts[t] > 2) return false;
    if (counts[t] === 2) pair++;
  }
  return pair === 1;
}

function standardDecomps(countsIn, jokers, sets) {
  const counts = countsIn.slice();
  const out = [];
  const LIMIT = 24;

  function rec(j, need, melds, pair) {
    if (out.length >= LIMIT) return;
    if (need === 0) {
      if (j !== 0) return;
      for (let i = 0; i < 34; i++) if (counts[i]) return;
      out.push({ kind: "standard", pair, melds: melds.map(cloneMeld) });
      return;
    }
    const i = counts.findIndex((c) => c > 0);
    if (i < 0) {
      if (j === need * 3) {
        const extra = melds.map(cloneMeld);
        for (let k = 0; k < need; k++) extra.push({ type: "pon", tiles: [-1, -1, -1], wilds: 3 });
        out.push({ kind: "standard", pair, melds: extra });
      }
      return;
    }
    if (counts[i] >= 3) {
      counts[i] -= 3;
      melds.push({ type: "pon", tiles: [i, i, i], wilds: 0 });
      rec(j, need - 1, melds, pair);
      melds.pop();
      counts[i] += 3;
    }
    if (counts[i] >= 2 && j >= 1) {
      counts[i] -= 2;
      melds.push({ type: "pon", tiles: [i, i, i], wilds: 1 });
      rec(j - 1, need - 1, melds, pair);
      melds.pop();
      counts[i] += 2;
    }
    if (counts[i] >= 1 && j >= 2) {
      counts[i] -= 1;
      melds.push({ type: "pon", tiles: [i, i, i], wilds: 2 });
      rec(j - 2, need - 1, melds, pair);
      melds.pop();
      counts[i] += 1;
    }
    if (i < 27 && i % 9 <= 6) {
      const seq = [i, i + 1, i + 2];
      let needJ = 0;
      const dec = [];
      for (const t of seq) {
        if (counts[t] > 0) {
          counts[t]--;
          dec.push(t);
        } else needJ++;
      }
      if (needJ <= j) {
        melds.push({ type: "chi", tiles: seq.slice(), wilds: needJ });
        rec(j - needJ, need - 1, melds, pair);
        melds.pop();
      }
      for (const t of dec) counts[t]++;
    }
  }

  for (let i = 0; i < 34; i++) {
    if (out.length >= LIMIT) break;
    if (counts[i] >= 2) {
      counts[i] -= 2;
      rec(jokers, sets, [], { tile: i, tiles: [i, i], wilds: 0 });
      counts[i] += 2;
    }
    if (counts[i] >= 1 && jokers >= 1) {
      counts[i] -= 1;
      rec(jokers - 1, sets, [], { tile: i, tiles: [i, i], wilds: 1 });
      counts[i] += 1;
    }
  }
  if (jokers >= 2) rec(jokers - 2, sets, [], { tile: -1, tiles: [-1, -1], wilds: 2 });
  return out;
}

function cloneMeld(m) {
  return { type: m.type, tiles: m.tiles.slice(), wilds: m.wilds || 0 };
}

function decompositions(tiles, jin, sets, flags = {}) {
  if (!tiles || tiles.length !== sets * 3 + 2) return [];
  const { counts, jokers } = splitJin(tiles, jin);
  const out = [];
  if (flags.kokushi && jokers === 0 && sets === 4 && kokushiOk(counts)) {
    let pair = 0;
    for (const t of TERMS) if (counts[t] === 2) pair = t;
    out.push({ kind: "kokushi", pair });
  }
  if (flags.seven && sets === 4 && chiitoiOk(counts, jokers)) {
    out.push({ kind: "chiitoi", counts: counts.slice(), jokers });
  }
  if (sets >= 0) out.push(...standardDecomps(counts, jokers, sets));
  return out;
}

function canAgari(tiles, jin, sets, flags = {}) {
  return decompositions(tiles, jin, sets, flags).length > 0;
}

function waitsOf(tiles, jin, sets, flags = {}) {
  if (!tiles || tiles.length !== sets * 3 + 1) return [];
  const waits = [];
  for (let i = 0; i < 34; i++) {
    if (canAgari(tiles.concat(i), jin, sets, flags)) waits.push(i);
  }
  return waits;
}

function isTenpai(tiles, jin, sets, flags = {}) {
  return waitsOf(tiles, jin, sets, flags).length > 0;
}

module.exports = {
  splitJin,
  chiitoiOk,
  kokushiOk,
  decompositions,
  canAgari,
  waitsOf,
  isTenpai,
};
