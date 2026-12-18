const { quoteBuild, unmortgageCost } = require("./ledger");

// 电脑只提交和真人相同的动作。轮到竞拍、选增益或同格互动时，
// 决策者不一定是当前掷骰的人；多人同时表态时只找还没表态的电脑。
function nextBot(state) {
  if (!state.gameStarted || state.gameOver) return null;
  let id = state.order[state.currentIndex];
  if (state.pendingAuction) id = state.pendingAuction.bidderId;
  if (state.pendingHex) id = state.pendingHex.pickerId;
  const meet = state.pendingInteract;
  if (meet) {
    const responses = { vote: meet.votes, stake: meet.stakes, play: meet.plays }[meet.stage];
    id = meet.groups[meet.index].playerIds.find((pid) => state.players[pid]?.bot && responses[pid] == null);
  }
  return state.players[id]?.bot ? state.players[id] : null;
}

function completesLine(s, p, cell) {
  return cell.group && s.board.every((other) =>
    other.group !== cell.group || cell === other || s.properties[other.index]?.ownerId === p.id);
}

function chooseBus(s, p) {
  if (!p.tickets || s.mustRollAgain) return 0;
  // 优先补齐线路；前方有高租金街区时，短途车可以先在安全格落脚。
  const ahead = (n) => s.board[(p.position + n) % s.board.length];
  const danger = [5, 6, 7, 8, 9].some((n) => {
    const cell = ahead(n);
    const info = s.properties[cell.index];
    return info?.ownerId && info.ownerId !== p.id && !info.mortgaged && cell.rent?.[info.houses] >= 200;
  });
  let best = 0;
  let value = 0;
  for (let n = 1; n <= 3; n++) {
    const cell = ahead(n);
    const owner = s.properties[cell.index]?.ownerId;
    const free = !owner && cell.price && cell.price + 80 <= p.cash;
    if (free && completesLine(s, p, cell)) return n;
    if (danger || p.tickets === 2) {
      const score = free ? cell.price : owner === p.id ? 60 : cell.type === "go" ? 100 : 0;
      if (score > value) {
        value = score;
        best = n;
      }
    }
  }
  return best;
}

function botAction(s, p) {
  const reserve = s.roundLimit && s.round + 1 >= s.roundLimit ? 0 : 90 + Math.min(140, s.round * 6);
  const budget = Math.max(0, p.cash - reserve);
  if (s.pendingAuction) {
    const a = s.pendingAuction;
    const cell = s.board[a.cellIndex];
    const ceiling = Math.min(budget, Math.floor(cell.price * (completesLine(s, p, cell) ? 1.15 : 0.9)));
    const min = a.highBid ? a.highBid + 10 : a.startBid;
    const amount = Math.min(ceiling, Math.max(min, Math.floor(cell.price * 0.65), a.highBid + 30));
    return amount >= min ? { action: "auction_bid", amount } : { action: "auction_pass" };
  }
  if (s.pendingHex) {
    const offers = s.pendingHex.offers;
    const priorities = p.cash < 320 ? ["sha", "typhoon", "bargain"] : ["jar", "salary", "contractor", "typhoon"];
    const pick = priorities.map((id) => offers.find((o) => o.id === id)).find(Boolean) || offers[0];
    return { action: "hex_pick", hexId: pick.id };
  }
  if (s.phase === "INTERACT_VOTE") {
    return { action: "interact_vote", choice: p.cash < 100 ? "none" : Math.random() < 0.6 ? "rps" : "dice" };
  }
  if (s.phase === "INTERACT_STAKE") return { action: "interact_stake", percent: 10 };
  if (s.phase === "INTERACT_PLAY") {
    return { action: "interact_rps", pick: ["rock", "paper", "scissors"][Math.floor(Math.random() * 3)] };
  }
  if (s.pendingBuy) {
    const cell = s.board[s.pendingBuy.cellIndex];
    const limit = completesLine(s, p, cell) ? p.cash : budget;
    return { action: s.pendingBuy.pay <= limit ? "buy" : "decline_buy" };
  }
  if (s.pendingUpgrade) {
    const cellIndex = s.pendingUpgrade.cellIndex;
    const cost = quoteBuild(s, p, s.board[cellIndex]);
    return cost <= budget ? { action: "build", cellIndex } : { action: "decline_upgrade" };
  }
  if (s.phase === "WAITING_ROLL") {
    const deed = Object.values(s.properties).find((info) =>
      info.ownerId === p.id && info.mortgaged && budget >= unmortgageCost(s, s.board[info.cellIndex]));
    if (deed) return { action: "unmortgage", cellIndex: deed.cellIndex };
    const steps = chooseBus(s, p);
    return steps ? { action: "bus", steps } : { action: "roll" };
  }
  return { action: "end_turn" };
}

module.exports = { nextBot, botAction };
