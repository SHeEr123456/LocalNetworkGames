const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  createMonopolyState, resetMonopolyState, ensureMonopolyPlayer, fillMonopolyBots,
  applyMonopolyAction, cleanupMonopolyPlayer, expireMonopolyDeadline, makeMonopolyBroadcastPayload,
} = require("../src/server/games/monopoly/monopolyGame");
const { nextBot, botAction } = require("../src/server/games/monopoly/bot");

function makeRoom(count = 2, roundLimit = 12) {
  const ids = ["red", "blue", "green", "yellow"].slice(0, count);
  const s = createMonopolyState(count, { roundLimit });
  const room = { clients: new Set(ids), maxPlayers: count, gameState: s };
  for (const id of ids) {
    ensureMonopolyPlayer(room, id);
  }
  s.policy = { id: "port" };
  for (const p of Object.values(s.players)) p.cash = 1500;
  return room;
}

const act = (room, id, action, extra = {}) => {
  const res = applyMonopolyAction(room, id, { action, ...extra });
  assert.ok(res.ok, `${id}: ${action}: ${res.error}`);
  return res.payload.state;
};
const view = (room) => makeMonopolyBroadcastPayload(room).state;
const expire = (room) => {
  assert.ok(room.gameState.deadlineAt);
  room.gameState.deadlineAt = Date.now() - 10;
  const res = expireMonopolyDeadline(room);
  assert.ok(res.ok);
  return res.payload.state;
};
const deed = (cellIndex, ownerId, houses = 0) => ({ cellIndex, ownerId, houses, mortgaged: false });

test("环岛巴士：只能自主选择 1~3 格，经过起点补票，不能代替双数加掷", () => {
  const room = makeRoom();
  const s = room.gameState;
  const p = s.players.red;
  p.position = 39;
  for (const steps of [0, 4, -1, 2.5, "2", null]) {
    assert.equal(applyMonopolyAction(room, p.id, { action: "bus", steps }).ok, false);
  }
  s.mustRollAgain = true;
  assert.equal(applyMonopolyAction(room, p.id, { action: "bus", steps: 2 }).ok, false);
  s.mustRollAgain = false;
  assert.equal(p.tickets, 1);
  const result = act(room, p.id, "bus", { steps: 2 });
  assert.equal(p.position, 1);
  assert.equal(p.cash, 1700);
  assert.equal(p.tickets, 1);
  assert.equal(result.pendingBuy.cellIndex, 1);
  assert.equal(result.mustRollAgain, false);
  assert.equal(result.dice, null);
  assert.equal(applyMonopolyAction(room, p.id, { action: "buy", decision: 0 }).ok, false);
  assert.equal(act(room, p.id, "buy").players.red.cash, 1640);
  assert.equal(act(room, p.id, "end_turn").turn, "blue");
});

test("超时不替人买地；拍卖底价、锁款、解冻与抵押后净资产", () => {
  const room = makeRoom(3);
  const s = room.gameState;
  s.players.red.position = 36;
  act(room, "red", "bus", { steps: 3 });
  assert.equal(expire(room).pendingAuction.startBid, 200);
  assert.equal(applyMonopolyAction(room, "blue", { action: "auction_bid", amount: 10 }).ok, false);
  const bid = act(room, "blue", "auction_bid", { amount: 240 });
  assert.equal(bid.standings.find((p) => p.id === "blue").net, 1500);
  assert.equal(s.players.blue.cash, 1260);
  act(room, "green", "auction_bid", { amount: 270 });
  assert.equal(s.players.blue.cash, 1500);
  expire(room);
  assert.equal(s.pendingAuction.bidderId, "blue");
  act(room, "blue", "auction_pass");
  assert.equal(s.properties[39].ownerId, "green");
  assert.equal(s.players.green.cash, 1230);
  assert.equal(expire(room).turn, "blue");
  s.currentIndex = 2;
  const dl = s.deadlineAt;
  const mortgaged = act(room, "green", "mortgage", { cellIndex: 39 });
  assert.equal(s.deadlineAt, dl);
  assert.equal(mortgaged.properties[39].rent, 0);
  assert.equal(mortgaged.standings.find((p) => p.id === "green").net, 1610);
  assert.equal(act(room, "green", "unmortgage", { cellIndex: 39 }).properties[39].rent, 50);
});

test("地契报价与扣款一致：砍价、首套返款、同色租金、奖金和建造折扣", () => {
  const r = makeRoom();
  const s = r.gameState;
  const red = s.players.red;
  s.policy = { id: "firstbuy" };
  red.effects.push({ hook: "buyCut", pct: 0.3, cap: 120, charges: 1 });
  const first = act(r, "red", "bus", { steps: 1 }).pendingBuy;
  assert.deepEqual([first.pay, first.off, first.refund], [42, 18, 42]);
  assert.equal(first.rent, 2);
  assert.equal(s.properties[1], undefined);
  assert.equal(act(r, "red", "buy").players.red.cash, 1500 - first.pay + first.refund);
  assert.equal(red.effects.length, 0);
  act(r, "red", "end_turn");
  s.players.blue.position = 9;
  act(r, "blue", "bus", { steps: 1 });
  act(r, "blue", "end_turn");

  red.position = 0;
  red.tickets = 1;
  red.effects.push({ hook: "monopolyPrize", amount: 200 }, { hook: "buildHalf", charges: 1 });
  const next = act(r, "red", "bus", { steps: 3 }).pendingBuy;
  assert.equal(next.completes, true);
  assert.deepEqual([next.pay, next.refund, next.bonus, next.rent, next.build], [60, 0, 200, 8, 25]);
  const bought = act(r, "red", "buy");
  assert.equal(red.cash, 1500 - next.pay + next.bonus);
  assert.equal(bought.properties[3].rent, next.rent);
  assert.equal(bought.properties[1].rent, 4);
  assert.equal(bought.pendingUpgrade.cellIndex, 1);
  assert.equal(act(r, "red", "mortgage", { cellIndex: 3 }).properties[1].rent, 2);
  const before = red.cash;
  const build = act(r, "red", "build", { cellIndex: 1 });
  assert.equal(before - red.cash, bought.properties[1].build);
  assert.deepEqual([build.properties[1].rent, build.properties[1].build], [10, 50]);
});

test("经典局三次同点去加班，允许补掷但不能提前结束，重开拒绝上一局的旧指令", (t) => {
  const r = makeRoom(2, 0);
  const s = r.gameState;
  const random = t.mock.method(Math, "random", () => 0.4);
  random.mock.mockImplementationOnce(() => 0.2, 0);
  random.mock.mockImplementationOnce(() => 0.2, 1);
  const first = act(r, "red", "roll", { decision: 0 });
  assert.equal(first.mustRollAgain, true);
  assert.equal(applyMonopolyAction(r, "red", { action: "end_turn" }).ok, false);
  assert.equal(applyMonopolyAction(r, "red", { action: "roll", decision: 0 }).ok, false);
  act(r, "red", "roll");
  assert.equal(s.players.red.position, 10);
  assert.equal(s.players.red.inCompany, false);
  assert.equal(act(r, "red", "roll").turn, "blue");
  assert.equal(s.players.red.inCompany, true);
  assert.equal(s.lastRoll.steps, 0);
  resetMonopolyState(r);
  assert.equal(applyMonopolyAction(r, "red", { action: "roll", decision: 0 }).ok, false);
  assert.equal(r.gameState.roundLimit, 0);
});

test("加班自动过回合；保留路过地产的升级选择，下一轮跳过且只跳一次", () => {
  const r = makeRoom();
  const s = r.gameState;
  s.players.red.position = 27;
  s.properties[29] = deed(29, "red");
  act(r, "red", "bus", { steps: 3 });
  assert.equal(s.pendingUpgrade.cellIndex, 29);
  assert.equal(act(r, "red", "build", { cellIndex: 29 }).turn, "blue");
  assert.equal(s.players.red.inCompany, true);
  act(r, "blue", "bus", { steps: 3 });
  act(r, "blue", "buy");
  act(r, "blue", "end_turn");
  assert.equal(s.round, 1);
  assert.equal(s.turn, "blue");
  assert.equal(s.players.red.inCompany, false);
  assert.deepEqual(s.roundMark, { red: true });
});

test("购买时可筹钱，其他人退场不清待决；多人认输只淘汰本人", () => {
  const r = makeRoom(4);
  const s = r.gameState;
  s.players.red.cash = 10;
  s.properties[39] = deed(39, "red");
  act(r, "red", "bus", { steps: 3 });
  cleanupMonopolyPlayer(r, "yellow");
  assert.equal(s.pendingBuy.cellIndex, 3);
  act(r, "red", "mortgage", { cellIndex: 39 });
  act(r, "red", "buy");
  cleanupMonopolyPlayer(r, "green", true);
  assert.equal(s.gameOver, false);
  assert.equal(s.players.green.bankrupt, true);
  cleanupMonopolyPlayer(r, "blue", true);
  assert.equal(s.result.reason, "surrender");
  assert.equal(s.winner, "red");
  assert.equal(s.result.rows.at(-1).id, "green");
});

test("首步前空出座位停止倒计时；轮末未行动的人离桌，余下玩家各走一次", () => {
  const r = makeRoom(4);
  const s = r.gameState;
  assert.ok(s.deadlineAt);
  cleanupMonopolyPlayer(r, "yellow");
  assert.equal(s.deadlineAt, null);
  act(r, "red", "bus", { steps: 1 });
  act(r, "red", "buy");
  act(r, "red", "end_turn");
  const pending = act(r, "blue", "bus", { steps: 3 });
  cleanupMonopolyPlayer(r, "green");
  assert.equal(s.decision, pending.decision);
  assert.equal(s.deadlineAt, pending.deadlineAt);
  assert.deepEqual(s.roundMark, { red: true });
  act(r, "blue", "buy", { decision: pending.decision });
  const next = act(r, "blue", "end_turn");
  assert.equal(next.round, 1);
  assert.equal(next.turn, "red");
  assert.deepEqual(next.roundMark, {});
});

test("最后一轮同格互动完成后才结算，保密下注和出拳，重复提交无效", () => {
  const r = makeRoom();
  const s = r.gameState;
  s.round = 11;
  s.phase = "DECIDING";
  s.roundMark.blue = true;
  s.players.red.position = s.players.blue.position = 9;
  act(r, "red", "end_turn");
  const decision = s.decision;
  const until = s.deadlineAt;
  act(r, "red", "interact_vote", { choice: "rps", decision });
  assert.equal(view(r).pendingInteract.votes.red, true);
  assert.equal(applyMonopolyAction(r, "red", { action: "interact_vote", choice: "none", decision }).ok, false);
  assert.equal(s.deadlineAt, until);
  act(r, "blue", "interact_vote", { choice: "rps", decision });
  act(r, "red", "interact_stake", { percent: 10 });
  assert.equal(view(r).pendingInteract.stakes.red, true);
  assert.equal(applyMonopolyAction(r, "red", { action: "interact_stake", percent: 20 }).ok, false);
  act(r, "blue", "interact_stake", { percent: 15 });
  act(r, "red", "interact_rps", { pick: "paper" });
  assert.equal(view(r).pendingInteract.plays.red, true);
  assert.equal(view(r).pendingInteract.stakes.blue, true);
  assert.equal("decks" in view(r), false);
  assert.equal(applyMonopolyAction(r, "red", { action: "interact_rps", pick: "rock" }).ok, false);
  const result = act(r, "blue", "interact_rps", { pick: "rock" });
  assert.equal(result.winner, "red");
  assert.equal(result.result.rows[0].net, 1650);
  assert.equal(result.deadlineAt, null);
});

test("轮末最后一人破产不多送一轮；同分按实收租金、现金，再并列", () => {
  const r = makeRoom(3);
  const s = r.gameState;
  s.round = 11;
  s.roundMark = { blue: true, green: true };
  s.players.red.cash = 0;
  s.players.red.position = 3;
  s.players.green.rentEarned = 10;
  act(r, "red", "bus", { steps: 1 });
  assert.equal(s.winner, "green");
  assert.equal(s.round, 12);
  assert.equal(s.result.rows.at(-1).id, "red");
  const tie = makeRoom();
  Object.assign(tie.gameState, { round: 11, roundMark: { blue: true }, phase: "DECIDING" });
  const end = act(tie, "red", "end_turn");
  assert.equal(end.winner, null);
  assert.deepEqual(end.result.rows.map((row) => row.rank), [1, 1]);
});

test("电脑只填空位，重开保留局长、时钟和座位，不占真人连接", () => {
  const r = makeRoom(4, 24);
  r.gameState = createMonopolyState(4, { roundLimit: 24, timed: false });
  r.clients = new Set(["a", "b"]);
  for (const id of r.clients) ensureMonopolyPlayer(r, id);
  assert.equal(applyMonopolyAction(r, "b", { action: "fill_bots" }).ok, false);
  act(r, "a", "fill_bots");
  resetMonopolyState(r);
  assert.equal(r.gameState.roundLimit, 24);
  assert.equal(r.gameState.deadlineAt, null);
  assert.equal(r.clients.size, 2);
  assert.equal(view(r).standings.filter((row) => row.bot).length, 2);
  assert.equal(fillMonopolyBots(r), false);
});

test("固定种子混合 2/3/4 人完整对局，保证每步可推进且不产生负现金", () => {
  const random = Math.random;
  let seed = 8675309;
  Math.random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  try {
    for (const count of [2, 3, 4]) {
      for (const roundLimit of [12, 24]) {
        for (let i = 0; i < 5; i++) {
          const r = makeRoom(count, roundLimit);
          const s = r.gameState;
          Object.values(s.players).forEach((p) => { p.bot = true; });
          for (let step = 0; !s.gameOver && step < 1200; step++) {
            const bot = nextBot(s);
            assert.ok(bot, s.phase);
            const choice = botAction(s, bot);
            if (step % 19 === 8) expire(r);
            else act(r, bot.id, choice.action, choice);
            assert.ok(Object.values(s.players).every((p) => Number.isInteger(p.cash) && p.cash >= 0 && p.tickets <= 2));
            if (!s.gameOver) assert.ok(s.deadlineAt && s.turn === s.players[s.order[s.currentIndex]].color);
          }
          assert.ok(s.gameOver && (s.round === roundLimit || s.order.length === 1));
        }
      }
    }
  } finally {
    Math.random = random;
  }
});
