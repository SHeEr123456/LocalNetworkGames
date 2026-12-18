/** 同一套报价用于实际扣款、地契、实时排名和最后结算。 */
function mortgageValue(state, cell) {
  return Math.floor((cell.price * (state.policy?.id === "credit" ? 6 : 5)) / 10);
}

function unmortgageCost(state, cell) {
  return state.policy?.id === "credit" ? mortgageValue(state, cell) : Math.ceil((cell.price * 11) / 20);
}

function quoteBuild(state, player, cell) {
  if (!cell.houseCost) return 0;
  let cost = cell.houseCost;
  for (const e of player.effects || []) {
    if (e.hook === "buildDiscount") cost -= e.amount || 0;
  }
  if (state.policy?.id === "infra") cost -= 25;
  if (player.effects?.some((e) => e.hook === "buildHalf")) cost = Math.floor(cost / 2);
  // 变卖按原价的一半，叠加折扣不能低于回收价。
  return Math.max(Math.floor(cell.houseCost / 2), cost);
}

function standings(state) {
  const bid = state.pendingAuction;
  const rows = Object.values(state.players).map((p) => {
    let land = 0;
    let construction = 0;
    let debt = 0;
    let deeds = 0;
    let houses = 0;
    for (const info of Object.values(state.properties)) {
      if (info.ownerId !== p.id) continue;
      const cell = state.board[info.cellIndex];
      deeds++;
      land += cell.price;
      houses += info.houses;
      construction += info.houses * (cell.houseCost || 0);
      if (info.mortgaged) debt += unmortgageCost(state, cell);
    }
    // 最高出价只是冻结，拍卖结束前仍属于竞拍人。
    const escrow = bid?.highBidderId === p.id ? bid.highBid : 0;
    return {
      id: p.id, name: p.name, color: p.color, bot: !!p.bot, cash: p.cash,
      deeds, houses, land, construction, debt, escrow,
      net: p.cash + escrow + land + construction - debt,
      rent: p.rentEarned || 0, out: !!p.bankrupt, exit: p.exit || 0,
    };
  });
  const compare = (a, b) =>
    Number(a.out) - Number(b.out) || b.exit - a.exit ||
    b.net - a.net || b.rent - a.rent || b.cash - a.cash;
  rows.sort(compare);
  rows.forEach((row, i) => {
    row.rank = i && compare(row, rows[i - 1]) === 0 ? rows[i - 1].rank : i + 1;
  });
  return rows;
}

module.exports = { mortgageValue, unmortgageCost, quoteBuild, standings };
