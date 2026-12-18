const { test } = require("node:test");
const assert = require("node:assert/strict");
const { on, once } = require("node:events");
const path = require("node:path");
const WebSocket = require("ws");
const { GameServer } = require("../src/server/server");

// 通过真实 WebSocket 检查路由和房间时钟；每个用例只操作自己的临时房间。
async function table(t) {
  const server = new GameServer({ publicDir: path.resolve(__dirname, "../public") });
  t.after(() => {
    clearInterval(server.tankTick);
    clearInterval(server.heartbeat);
    server._monoTimers?.forEach(clearTimeout);
    server.clients.forEach((client) => clearTimeout(client.cleanupTimer));
    server.clients.clear();
    server.wss.clients.forEach((socket) => socket.terminate());
    server.wss.close();
    server.server.close();
  });
  server.server.listen(0, "127.0.0.1");
  await once(server.server, "listening");
  const address = `ws://127.0.0.1:${server.server.address().port}`;

  async function connect(uid) {
    const socket = new WebSocket(`${address}/?uid=${uid}`);
    const inbox = on(socket, "message");
    const send = (type, data) => socket.send(JSON.stringify({ type, ...data }));
    const read = async (type) => {
      while (true) {
        const { value: [data] } = await inbox.next();
        const message = JSON.parse(data);
        if (message.type === type) return message;
        if (message.type === "error") assert.fail(message.message);
      }
    };
    return {
      socket, send, read, welcome: await read("welcome"),
      state: async () => (await read("monopoly_state")).state,
      act: (action, payload) => send("monopoly_action", { action, ...payload }),
    };
  }

  async function start(maxPlayers, options = {}) {
    const red = await connect("redtester");
    red.send("create_room", { gameType: "monopoly", maxPlayers, monopoly: { roundLimit: 12, ...options } });
    const { roomId, gameState } = await red.read("room_created");
    assert.equal(gameState.gameStarted, false);
    const blue = await connect("bluetester");
    blue.send("join_room", { roomId });
    const joined = await blue.read("room_joined");
    assert.equal(joined.color, "blue");
    assert.equal("decks" in joined.gameState, false);
    const [initial, other] = await Promise.all([red.state(), blue.state()]);
    assert.deepEqual(initial, other);
    return { red, blue, initial, room: server.rooms.get(roomId) };
  }
  return { connect, start, server };
}

test("红方走到鼓浪屿断线：原座位恢复待购、补帧不续时、首步后拒绝插队", { timeout: 8000 }, async (t) => {
  const { start, connect } = await table(t);
  const { red, blue, initial, room } = await start(3);
  assert.equal(initial.deadlineAt, null);
  red.act("bus", { steps: 1, decision: initial.decision });
  const pending = await blue.state();
  assert.equal(pending.pendingBuy.cellIndex, 1);
  assert.ok(pending.deadlineAt > Date.now());
  red.socket.close();
  const gone = await blue.read("player_offline");
  assert.equal(gone.clientId, red.welcome.clientId);

  const back = await connect("redtester");
  assert.equal(back.welcome.resumed, true);
  assert.equal(back.welcome.clientId, gone.clientId);
  const resumed = await back.read("room_joined");
  assert.equal(resumed.roomId, room.id);
  assert.equal(resumed.color, "red");
  assert.equal(resumed.gameState.players[gone.clientId].position, 1);
  assert.equal(room.clients.size, 2);
  assert.deepEqual((await back.state()).pendingBuy, pending.pendingBuy);
  await blue.read("player_online");
  await blue.state();

  const third = await connect("greentester");
  third.send("join_room", { roomId: room.id });
  assert.match((await third.read("error")).message, /锁定/);
  back.send("monopoly_sync");
  const sync = await back.state();
  assert.equal(sync.decision, pending.decision);
  assert.equal(sync.deadlineAt, pending.deadlineAt);
  assert.equal(sync.logSeq, pending.logSeq);
  back.act("buy", { decision: initial.decision });
  assert.equal((await back.read("error")).action, "buy");
  back.act("buy", { decision: sync.decision });
  // 对手没有收到重连端请求的补帧，下一条应当就是成交。
  const bought = await blue.state();
  assert.equal(bought.properties[1].ownerId, gone.clientId);
  back.act("end_turn", { decision: bought.decision });
  assert.equal((await blue.state()).turn, "blue");
});

test("只有房主能补电脑和中途重开；关闭普通计时仍可自动竞拍，重开取消旧计时器", { timeout: 8000 }, async (t) => {
  const { start, server } = await table(t);
  const { red, blue, room } = await start(4, { roundLimit: 24, timed: false });
  blue.act("fill_bots");
  assert.match((await blue.read("error")).message, /房主/);
  red.act("fill_bots");
  const filled = await red.state();
  assert.equal(filled.order.length, 4);
  assert.equal(filled.deadlineAt, null);
  const list = (await red.read("room_list")).rooms[0];
  assert.deepEqual([list.bots, list.playerCount, list.roundLimit], [2, 4, 24]);
  blue.send("restart");
  assert.match((await blue.read("error")).message, /房主/);
  red.act("bus", { steps: 3 });
  assert.equal((await red.state()).pendingBuy.cellIndex, 3);
  red.act("decline_buy");
  const bidding = await red.state();
  assert.equal(bidding.pendingAuction.bidderId, blue.welcome.clientId);
  assert.ok(bidding.deadlineAt);
  blue.act("auction_pass");
  const next = await red.state();
  const cpu = next.pendingAuction.bidderId;
  assert.equal(next.players[cpu].bot, true);
  const bid = await red.state();
  assert.equal(bid.pendingAuction.highBidderId, cpu);
  assert.ok(bid.pendingAuction.highBid >= bid.pendingAuction.startBid);

  red.send("restart");
  const restarted = (await red.read("game_restarted")).gameState;
  assert.deepEqual(restarted.order, filled.order);
  assert.equal(restarted.roundLimit, 24);
  assert.equal(restarted.turnSeconds, 0);
  assert.equal(restarted.rollSeq, 0);
  assert.equal(restarted.pendingAuction, null);
  assert.ok(restarted.decision > bid.decision);
  assert.equal(server._monoTimers.has(room.id), false);
});

test("房间计时器推进无人响应的买地和拍卖，认输结算后新人可加入新局", { timeout: 8000 }, async (t) => {
  const { start, connect, server } = await table(t);
  const { red, blue, room } = await start(3);
  const expire = () => {
    assert.ok(room.gameState.deadlineAt);
    room.gameState.deadlineAt = Date.now() - 1;
    server.armMonopolyDeadline(room);
    return red.state();
  };
  red.act("bus", { steps: 1 });
  assert.ok((await red.state()).pendingBuy);
  assert.equal((await expire()).pendingAuction.bidderId, blue.welcome.clientId);
  assert.equal((await expire()).pendingAuction.bidderId, red.welcome.clientId);
  const after = await expire();
  assert.equal(after.pendingAuction, null);
  assert.equal(after.properties[1], undefined);
  assert.equal((await expire()).turn, "blue");
  blue.send("surrender");
  const over = await red.state();
  assert.equal(over.winner, "red");
  assert.equal(over.result.reason, "surrender");
  assert.equal(server._monoTimers.has(room.id), false);
  const green = await connect("greentester");
  green.send("join_room", { roomId: room.id });
  const fresh = (await red.read("game_restarted")).gameState;
  const joined = (await green.read("room_joined")).gameState;
  assert.deepEqual(joined.order, fresh.order);
  assert.equal(joined.order.length, 3);
  assert.equal(joined.gameOver, false);
  assert.equal(joined.rollSeq, 0);
  assert.equal(joined.roundLimit, 12);
  assert.ok(joined.deadlineAt);
});
