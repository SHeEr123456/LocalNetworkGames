/**
 * 麻将牌编码
 * 0-8 万，9-17 筒，18-26 条，27-33 东南西北中发白，34-41 春夏秋冬梅兰竹菊
 * 赤宝牌 = 原编码 + 100（赤五万 / 赤五筒 / 赤五条）
 */

const NORM = (t) => (t >= 100 ? t - 100 : t);
const WHITE = 33;
const YAOJI = 18;
const WUGU = 16;
const GREEN = 32;
const HONOR_NAMES = ["东", "南", "西", "北", "中", "发", "白"];
const FLOWER_NAMES = ["春", "夏", "秋", "冬", "梅", "兰", "竹", "菊"];
const NUM = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
const SUIT = ["万", "筒", "条"];
const TERMS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

function tileName(t) {
  if (t == null || t < 0) return "";
  const aka = t >= 100;
  const n = NORM(t);
  if (n >= 34 && n <= 41) return FLOWER_NAMES[n - 34];
  if (n >= 27 && n <= 33) return HONOR_NAMES[n - 27];
  if (n >= 0 && n <= 26) return (aka ? "赤" : "") + NUM[n % 9] + SUIT[Math.floor(n / 9)];
  return String(t);
}

function isFlower(t) {
  const n = NORM(t);
  return n >= 34 && n <= 41;
}

function suitOf(t) {
  const n = NORM(t);
  if (n < 0 || n > 26) return -1;
  return Math.floor(n / 9);
}

function isHonor(t) {
  const n = NORM(t);
  return n >= 27 && n <= 33;
}

function isTerminalOrHonor(t) {
  const n = NORM(t);
  if (n >= 34) return false;
  if (n >= 27) return true;
  const r = n % 9;
  return r === 0 || r === 8;
}

function isSimple(t) {
  const n = NORM(t);
  if (n < 0 || n > 26) return false;
  const r = n % 9;
  return r >= 1 && r <= 7;
}

function nextInSuit(t) {
  const n = NORM(t);
  if (n >= 34) return n;
  if (n >= 31) return 31 + ((n - 31 + 1) % 3);
  if (n >= 27) return 27 + ((n - 27 + 1) % 4);
  const suit = Math.floor(n / 9);
  return suit * 9 + ((n % 9) + 1) % 9;
}

function shuffle(list) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function buildWall(rules) {
  const tiles = [];
  const add = (id, n = 4) => {
    for (let i = 0; i < n; i++) tiles.push(id);
  };
  const addSuits = () => {
    for (let s = 0; s < 3; s++) {
      for (let r = 0; r < 9; r++) add(s * 9 + r);
    }
  };
  if (rules.tiles === "putian") {
    addSuits();
    add(WHITE);
  } else if (rules.tiles === "suits") {
    addSuits();
  } else {
    addSuits();
    for (let h = 27; h <= 33; h++) add(h);
    if (rules.flowers) {
      for (let f = 34; f <= 41; f++) tiles.push(f);
    }
  }
  if (rules.aka) {
    for (const id of [4, 13, 22]) {
      const i = tiles.indexOf(id);
      if (i >= 0) tiles[i] = id + 100;
    }
  }
  return shuffle(tiles);
}

function sortHand(hand, jin) {
  return hand.slice().sort((a, b) => keyOf(a, jin) - keyOf(b, jin));
}

function keyOf(t, jin) {
  const n = NORM(t);
  const jinBoost = jin != null && n === jin ? -100 : 0;
  const aka = t >= 100 ? 0.5 : 0;
  return jinBoost + n + aka;
}

function removeOne(hand, tile) {
  let idx = hand.indexOf(tile);
  if (idx < 0) idx = hand.findIndex((t) => NORM(t) === NORM(tile));
  if (idx < 0) return false;
  hand.splice(idx, 1);
  return true;
}

function countNorm(tiles, id) {
  let n = 0;
  for (const t of tiles) if (NORM(t) === id) n++;
  return n;
}

module.exports = {
  NORM,
  WHITE,
  YAOJI,
  WUGU,
  GREEN,
  TERMS,
  tileName,
  isFlower,
  suitOf,
  isHonor,
  isTerminalOrHonor,
  isSimple,
  nextInSuit,
  shuffle,
  buildWall,
  sortHand,
  removeOne,
  countNorm,
};
