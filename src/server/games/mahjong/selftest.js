const assert = require("assert");
const { canAgari, isTenpai } = require("./agari");
const { bestRiichi, xueliuFan, zhuojiPattern } = require("./pay");
const { createMahjongState, ensureMahjongPlayer, applyMahjongAction, setupScenario, presentMahjong } = require("./mahjongGame");

function agari() {
  const win = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 16];
  assert.strictEqual(canAgari(win, null, 4, { seven: true, kokushi: true }), true);
  const bad = [0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4];
  assert.strictEqual(canAgari(bad, null, 4, { seven: true, kokushi: true }), false);
  const pairs = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6];
  assert.strictEqual(canAgari(pairs, null, 4, { seven: true }), true);
  const kokushi = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 33];
  assert.strictEqual(canAgari(kokushi, null, 4, { kokushi: true, seven: true }), true);
  const withJin = [0, 31, 31, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 16];
  assert.strictEqual(canAgari(withJin, 31, 4, { seven: true }), true);
  const sixteen = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 16];
  assert.strictEqual(canAgari(sixteen, null, 5, {}), true);
  assert.strictEqual(isTenpai([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 16], null, 4, {}), true);
  assert.strictEqual(canAgari([5, 5], null, 0, {}), true, "四副露后的将眼应能胡");
  assert.strictEqual(canAgari([5, 6], null, 0, {}), false);
}

function riichiPoints() {
  const tiles = [0, 1, 2, 4, 5, 6, 11, 12, 13, 14, 15, 16, 19, 19];
  const ctx = {
    winTile: 6,
    tsumo: false,
    riichi: false,
    kuitan: true,
    dealer: false,
    dealerSeat: 0,
    seatWind: 28,
    roundWind: 27,
    dora: [],
    ura: [],
    honba: 0,
  };
  const ron = bestRiichi(tiles, [], ctx);
  assert.ok(ron, "平和荣和应能胡");
  assert.strictEqual(ron.pay.pay, 1000, `平和荣和应为 1000，实际 ${ron.pay.total} ${ron.names.join(",")}`);
  const tsumo = bestRiichi(tiles, [], { ...ctx, tsumo: true, dealer: true });
  assert.ok(tsumo);
  assert.strictEqual(tsumo.pay.each, 700, `庄家平和自摸每家 700，实际 ${tsumo.pay.each} ${tsumo.names.join(",")}`);
}

function dealAll() {
  for (const variant of ["quanzhou", "anxi", "xiamen", "putian", "riichi", "guiyang", "xueliu"]) {
    const room = { gameState: createMahjongState({ variant, hands: 4, options: {} }), clients: new Set() };
    for (const id of ["a", "b", "c", "d"]) {
      room.clients.add(id);
      ensureMahjongPlayer(room, id);
    }
    const state = room.gameState;
    assert.ok(["dingque", "qiangjin", "play", "handend"].includes(state.phase), variant + " " + state.phase);
    const n = state.rules.hand;
    state.seats.forEach((s, i) => {
      const expect = i === state.dealer ? n + 1 : n;
      assert.strictEqual(s.hand.length, expect, `${variant} 座位${i} 手牌 ${s.hand.length}`);
    });
    if (variant === "quanzhou" || variant === "xiamen" || variant === "anxi" || variant === "putian") {
      assert.ok(state.jin != null, variant + " 应开金");
    }
    const view = presentMahjong(state, "a");
    assert.strictEqual(view.seats[1].hand, null);
    assert.ok(Array.isArray(view.seats[0].hand));
  }
}

function scriptedTsumo() {
  const room = { gameState: createMahjongState({ variant: "riichi", options: { match: "east", aka: false } }), clients: new Set() };
  const state = room.gameState;
  state.seats.forEach((s, i) => {
    s.clientId = "p" + i;
  });
  state.gameStarted = true;
  const tiles = [0, 1, 2, 4, 5, 6, 11, 12, 13, 14, 15, 16, 19, 19];
  setupScenario(state, {
    hands: [tiles.slice(), [0], [1], [2]],
    wall: [8, 8, 8, 8],
    ids: ["p0", "p1", "p2", "p3"],
    current: 0,
  });
  state.seats[0].drawn = 6;
  const before = state.seats[0].score;
  const res = applyMahjongAction(room, "p0", { action: "hu" });
  assert.strictEqual(res.ok, true, res.error);
  assert.ok(state.seats[0].score > before, "自摸后庄家分数应增加");
  assert.ok(state.phase === "handend" || state.phase === "matchend");
}

function xueliuDingque() {
  const room = { gameState: createMahjongState({ variant: "xueliu", hands: 4 }), clients: new Set() };
  for (const id of ["a", "b", "c", "d"]) ensureMahjongPlayer(room, id);
  assert.strictEqual(room.gameState.phase, "dingque");
  for (let i = 0; i < 4; i++) {
    const res = applyMahjongAction(room, room.gameState.seats[i].clientId, { action: "dingque", suit: 0 });
    assert.strictEqual(res.ok, true, res.error);
  }
  assert.strictEqual(room.gameState.phase, "play");
  const seat = room.gameState.current;
  const hand = room.gameState.seats[seat].hand;
  const tile = hand.find((t) => Math.floor(t / 9) === 0) || hand[0];
  const discarded = applyMahjongAction(room, room.gameState.seats[seat].clientId, { action: "discard", tile });
  assert.strictEqual(discarded.ok, true, discarded.error);
}

function openChowNotPungs() {
  const chow = [{ type: "chi", tiles: [0, 1, 2] }];
  const concealed = [3, 3, 3, 4, 4, 4, 5, 5];
  const xue = xueliuFan(concealed, chow, { tsumo: true, winTile: 5 });
  assert.ok(xue, "有吃的牌应能算番");
  assert.ok(!/对对|金钩/.test(xue.name), xue.name);
  const fourChow = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].reduce((melds, n, i) => {
    if (i % 3 === 0) melds.push({ type: "chi", tiles: [n, n + 1, n + 2] });
    return melds;
  }, []);
  const diao = zhuojiPattern([18, 18], fourChow, {});
  assert.ok(diao, "四吃加将应能和");
  assert.notStrictEqual(diao.name, "大吊车");
  const real = zhuojiPattern([18, 18], [
    { type: "pon", tiles: [0, 0, 0] },
    { type: "pon", tiles: [1, 1, 1] },
    { type: "pon", tiles: [2, 2, 2] },
    { type: "pon", tiles: [9, 9, 9] },
  ], {});
  assert.strictEqual(real.name, "大吊车");
}

function claimOrder() {
  const room = { gameState: createMahjongState({ variant: "quanzhou" }) };
  const state = room.gameState;
  setupScenario(state, {
    hands: [
      [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13],
      [5, 5, 0, 1, 3, 4, 6, 7, 9, 10, 18, 19, 27],
      [5, 8, 8, 8, 11, 11, 11, 12, 12, 12, 13, 13, 13, 14],
      [5, 5, 0, 1, 3, 4, 6, 7, 9, 10, 18, 19, 28],
    ],
    wall: [8, 8, 8, 8, 8],
    ids: ["p0", "p1", "p2", "p3"],
    current: 2,
  });
  const discarded = applyMahjongAction(room, "p2", { action: "discard", tile: 5 });
  assert.strictEqual(discarded.ok, true, discarded.error);
  assert.strictEqual(state.phase, "claim");
  assert.strictEqual(applyMahjongAction(room, "p1", { action: "pon" }).ok, true);
  assert.strictEqual(applyMahjongAction(room, "p3", { action: "pon" }).ok, true);
  assert.ok(state.seats[3].melds.some((m) => m.type === "pon"), "碰应由下家优先，而不是座位号小的人");
  assert.strictEqual(state.seats[1].melds.length, 0);
}

function kuikae() {
  const room = { gameState: createMahjongState({ variant: "quanzhou" }) };
  const state = room.gameState;
  setupScenario(state, {
    hands: [
      [2, 8, 8, 8, 11, 11, 11, 12, 12, 12, 13, 13, 13, 14],
      [0, 1, 9, 9, 9, 10, 10, 10, 18, 19, 20, 27, 28],
      [3, 4, 6, 7, 8, 15, 15, 15, 16, 16, 16, 22, 23],
      [4, 6, 7, 8, 15, 16, 22, 23, 24, 25, 26, 29, 30],
    ],
    wall: [8, 8, 8, 8, 8],
    ids: ["p0", "p1", "p2", "p3"],
    current: 0,
  });
  assert.strictEqual(applyMahjongAction(room, "p0", { action: "discard", tile: 2 }).ok, true);
  assert.strictEqual(state.phase, "claim");
  const chi = applyMahjongAction(room, "p1", { action: "chi", tiles: [0, 1] });
  assert.strictEqual(chi.ok, true, chi.error);
  const back = applyMahjongAction(room, "p1", { action: "discard", tile: 2 });
  assert.strictEqual(back.ok, false, "吃进的牌不能马上打出");
}

function doubleRiichiAndAka() {
  const room = { gameState: createMahjongState({ variant: "riichi", options: { aka: false } }) };
  const state = room.gameState;
  const tenpai = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 16];
  setupScenario(state, {
    hands: [
      [0, 0, 0, 9, 9, 9, 18, 18, 18, 27, 27, 27, 31],
      tenpai.concat([8]),
      [2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6],
      [12, 12, 12, 13, 13, 13, 14, 14, 14, 15, 15, 15, 17],
    ],
    wall: [8, 8, 8, 8],
    ids: ["p0", "p1", "p2", "p3"],
    current: 1,
  });
  state.seats[0].discards = [0];
  const declared = applyMahjongAction(room, "p1", { action: "riichi", tile: 8 });
  assert.strictEqual(declared.ok, true, declared.error);
  assert.strictEqual(state.seats[1].doubleRiichi, true, "第一轮闲家立直应为双立直");

  const aka = createMahjongState({ variant: "riichi", options: { aka: true } });
  const akaRoom = { gameState: aka };
  setupScenario(aka, {
    hands: [
      [104, 4, 0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 28],
      [1],
      [2],
      [3],
    ],
    wall: [8, 8, 8],
    ids: ["p0", "p1", "p2", "p3"],
    current: 0,
  });
  aka.seats[0].riichi = true;
  aka.seats[0].drawn = 104;
  const wrong = applyMahjongAction(akaRoom, "p0", { action: "discard", tile: 4 });
  assert.strictEqual(wrong.ok, false, "立直后不能打出另一张同点数的牌");
  const right = applyMahjongAction(akaRoom, "p0", { action: "discard", tile: 104 });
  assert.strictEqual(right.ok, true, right.error);
  assert.ok(aka.seats[0].hand.includes(4));
  assert.ok(!aka.seats[0].hand.includes(104));
}

agari();
riichiPoints();
dealAll();
scriptedTsumo();
xueliuDingque();
openChowNotPungs();
claimOrder();
kuikae();
doubleRiichiAndAka();
console.log("mahjong selftest ok");
