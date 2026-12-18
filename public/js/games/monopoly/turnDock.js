import { icon } from "./islandArt.js";
import { actors, canBus, escape, fullName, hasSpace, meetup, rent, routeHint, stopName, tierName, yuan } from "./islandState.js";

const button = (action, label, primary = false, attrs = "") =>
  `<button type="button" class="m-btn${primary ? " primary" : ""}" data-action="${action}" ${attrs}>${label}</button>`;
const control = (key, label, primary = false) =>
  `<button type="button" class="m-btn${primary ? " primary" : ""}" data-ui="${key}">${label}</button>`;
const finance = () => control("finance", `${icon("wallet")}筹钱`, true);
const space = `<kbd>空格</kbd>`;

function busOptions(s, me) {
  const stops = [1, 2, 3].map((steps) => {
    const c = s.board[(me.position + steps) % s.board.length];
    const tip = routeHint(s, me, steps);
    const bad = /缴税|停一轮|付租/.test(tip);
    return button("bus", `<b>+${steps} · ${escape(stopName(c))}</b>
      <small class="${bad ? "m-loss" : ""}">${tip}</small>`, false, `data-steps="${steps}"`);
  });
  return {
    title: "选择巴士落点", note: "消耗 1 张车票代替掷骰，选定后直接出发",
    buttons: `<div class="m-choices">${stops.join("")}</div>${control("cancelBus", "返回")}`,
  };
}

function meetOptions(s, me) {
  const m = s.pendingInteract;
  const g = meetup(s);
  const people = g.playerIds.map((id) => s.players[id].name).join("、");
  const at = fullName(s.board[g.cellIndex]);
  if (!g.waiting.includes(me.id)) {
    const status = g.playerIds.includes(me.id) ? "你已提交" : "同格互动";
    return {
      title: `${at} · ${status}`,
      note: `等待${g.waiting.map((id) => s.players[id].name).join("、")}${({ vote: "选择玩法", stake: "确认金额", play: "出拳" })[m.stage]}`,
    };
  }
  if (m.stage === "vote") {
    const vote = (kind, label) => button("interact_vote", label, kind === "dice", `data-choice="${kind}"`);
    return {
      title: `相遇在${at}`, note: `${people}同格 · ${g.playerIds.length === 2 ? "双方都选猜拳才猜拳" : "可比点数大小"}，任一人可跳过`,
      buttons: vote("dice", `${icon("dice")}比大小`) + (g.playerIds.length === 2 ? vote("rps", "猜拳") : "") + vote("none", "跳过"),
    };
  }
  if (m.stage === "stake") {
    return {
      title: `${m.mode === "rps" ? "猜拳" : "比大小"} · 选择金额`,
      note: `按全员最低金额结算，最多 ${yuan(m.cap)}，低于 ¥10 取消`,
      buttons: `<label class="m-stake"><output id="monoStakeLabel"></output>
        <input id="monoStake" type="range" aria-label="拿出现金的百分比" min="0" max="30" value="10"></label>` +
        button("interact_stake", "确认", true),
    };
  }
  const hand = (kind, label) => button("interact_rps", label, false, `data-pick="${kind}"`);
  return {
    title: `${m.tieCount ? "平手，再来一次" : "请出拳"} · ${yuan(m.stake)}`,
    note: "双方出拳后同时揭晓，连续平手两次取消",
    buttons: hand("rock", "石头") + hand("scissors", "剪刀") + hand("paper", "布"),
  };
}

function auction(s, me, actor) {
  const a = s.pendingAuction;
  const c = s.board[a.cellIndex];
  const min = a.highBid ? a.highBid + 10 : a.startBid;
  const latest = a.highBid ? `${s.players[a.highBidderId].name}领先 ${yuan(a.highBid)}` : `起拍 ${yuan(min)}`;
  const mine = me.id === actor.id;
  const title = `竞拍 · ${fullName(c)}`;
  const note = `地价 ${yuan(c.price)} · ${latest}`;
  if (!mine) return { title, note: `${note} · 等待${actor.name}出价` };
  const pass = button("auction_pass", "弃拍");
  if (me.cash < min) {
    return {
      title, note: `${latest} · 还差 ${yuan(min - me.cash)} 才能出价`,
      buttons: (Object.values(s.properties).some((p) => p.ownerId === me.id) ? finance() : "") + pass,
    };
  }
  return {
    title, note: `${note} · 最低 ${yuan(min)}`,
    buttons: `<div class="m-adjust">
        <button type="button" data-bid="-10" aria-label="减十元">−</button>
        <input type="number" id="monoBid" inputmode="numeric" aria-label="出价金额" min="${min}" max="${me.cash}" value="${min}">
        <button type="button" data-bid="10" aria-label="加十元">+</button>
      </div>` + button("auction_bid", `${icon("auction")}出价`, true) + pass,
  };
}

function upgrade(s, me) {
  const i = s.pendingUpgrade.cellIndex;
  const c = s.board[i];
  const deed = s.properties[i];
  const next = deed.houses + 1;
  const count = s.upgradeQueue.length;
  const enough = me.cash >= deed.build;
  const verb = next === 5 ? "建旅馆" : "盖房";
  return {
    title: `${fullName(c)} · ${next === 5 ? "升级旅馆" : `第 ${next} 栋房`}`,
    note: `租金 ${yuan(deed.rent)} → ${yuan(c.rent[next])} · ${enough ? `建后余 ${yuan(me.cash - deed.build)}` : `还差 ${yuan(deed.build - me.cash)}`}`,
    buttons: (enough ? button("build", `${icon("house")}${verb} ${yuan(deed.build)}`, true, `data-cell="${i}"`) : finance()) +
      button("decline_upgrade", "跳过") +
      (count ? button("decline_upgrade", `全跳过 (${count + 1})`, false, "data-all") : ""),
  };
}

function buy(s, me) {
  const b = s.pendingBuy;
  const c = s.board[b.cellIndex];
  const enough = me.cash >= b.pay;
  const canRaise = Object.values(s.properties).some((p) => p.ownerId === me.id && !p.mortgaged);
  const credit = b.refund + b.bonus;
  const cost = enough ? `买后余 ${yuan(me.cash - b.pay + credit)}` : `还差 ${yuan(b.pay - me.cash)}`;
  const extra = credit ? ` · ${b.bonus && !b.refund ? "奖" : "返"} ${yuan(credit)}` : b.off ? ` · 省 ${yuan(b.off)}` : "";
  return {
    title: `${b.completes ? "集齐" + c.groupName : "买入"} · ${fullName(c)}`,
    note: `租金 ${rent(c, b.rent)} · ${cost}${extra}`,
    buttons: (enough ? button("buy", `${icon("house")}买入 ${yuan(b.pay)}`, true) : canRaise ? finance() : "") +
      button("decline_buy", `${icon("auction")}放弃并拍卖`, !enough && !canRaise),
  };
}

function recap(s, p) {
  const last = s.log.slice().reverse().find((line) => line !== "本回合可以结束" && !line.startsWith("轮到"));
  return last || `停在${fullName(s.board[p.position])}`;
}

/** 只依赖服务端决策 + 本地是否展开车票。没有动画中、等待落子等客户端阶段。 */
export function turnDock(s, me, bus) {
  if (s.gameOver) return { title: "旅程结束", note: s.lastAction, buttons: control("result", `${icon("trophy")}查看结算`, true) };
  if (!s.gameStarted) {
    return {
      title: "等待同行伙伴", note: `已入座 ${s.order.length}/${s.maxPlayers} · 同一局域网的朋友可从大厅加入`,
      buttons: control("copy", `${icon("copy")}复制邀请`, true) +
        (s.hostId === me.id && hasSpace(s) ? button("fill_bots", "电脑补位") : ""),
    };
  }
  if (s.pendingInteract) return meetOptions(s, me);
  const actor = s.players[actors(s)[0]];
  if (s.pendingAuction) return auction(s, me, actor);
  if (s.pendingHex) {
    const m = s.pendingHex;
    if (m.pickerId !== me.id) return { title: "岛民福利", note: `${actor.name}正在选择增益 · ${m.cursor + 1}/${m.queue.length}` };
    return {
      title: "选一份岛民福利", note: "三选一 · 超时选择第一项",
      buttons: `<div class="m-choices m-benefits">${m.offers.map((o) =>
        button("hex_pick", `<i>${tierName[o.tier]}</i><b>${escape(o.name)}</b><small>${escape(o.desc)}</small>`,
          false, `data-hex="${o.id}" data-tier="${o.tier}"`)).join("")}</div>`,
    };
  }
  if (actor.id !== me.id) {
    const doing = s.pendingBuy ? `考虑买入${fullName(s.board[s.pendingBuy.cellIndex])}` :
      s.pendingUpgrade ? `考虑升级${fullName(s.board[s.pendingUpgrade.cellIndex])}` :
      s.phase === "WAITING_ROLL" ? s.mustRollAgain ? "双数加掷" : "准备出发" : "整理资产";
    return { title: `${actor.name}的回合`, note: `${me.bankrupt ? "观战中 · " : ""}${doing}` };
  }
  if (s.pendingBuy) return buy(s, me);
  if (s.pendingUpgrade) return upgrade(s, me);
  if (s.phase === "WAITING_ROLL") {
    if (bus && canBus(s, me)) return busOptions(s, me);
    const bonus = s.mustRollAgain;
    const wind = me.effects.some((e) => e.hook === "rollBonus");
    const warning = bonus ? me.doublesStreak === 2 ? "再掷出同点将去加班" : "两骰同点，再掷一次" :
      hasSpace(s) ? "首步后锁定座位" : "两骰同点可再掷一次";
    const fill = hasSpace(s) && s.hostId === me.id;
    const option = canBus(s, me) ? control("bus", `${icon("ticket")}环岛巴士 <b>×${me.tickets}</b>`) :
      control("finance", `${icon("wallet")}管理资产`);
    return {
      title: bonus ? "双数加掷" : "轮到你了",
      note: `${fullName(s.board[me.position])} · ${warning}${wind ? " · 顺风 +2" : ""}`,
      buttons: button("roll", `${icon("dice")}${bonus ? "再掷一次" : "掷骰子"}${space}`, true) +
        option + (fill ? button("fill_bots", "电脑补位") : ""),
    };
  }
  return {
    title: `停在${fullName(s.board[me.position])}`,
    note: recap(s, me),
    buttons: button("end_turn", `结束回合 ${icon("arrow")}${space}`, true) + control("finance", `${icon("wallet")}管理资产`),
  };
}
