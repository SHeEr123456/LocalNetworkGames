import { animal, icon, ink, landmark, mascot } from "./islandArt.js";
import { actors, escape, fullName, hasSpace, lineName, lineOf, modeName, rent, roundNumber, stopName, tax, tierName, tint, yuan } from "./islandState.js";

const personColor = (p) => `style="--player:${ink[p.color]}"`;
const avatar = (p) => `<span class="m-avatar" ${personColor(p)}>${mascot(p.color)}</span>`;
const stats = (entries) => `<div class="m-stats">${entries.map(([label, val]) =>
  `<span>${label}<b>${val}</b></span>`).join("")}</div>`;
const delta = (n) => !n ? "" : `<i class="m-delta ${n > 0 ? "m-gain" : "m-loss"}">${n > 0 ? "+" : "−"}${yuan(Math.abs(n))}</i>`;

export function tools(app) {
  const label = app.soundEnabled ? "关闭音效" : "开启音效";
  return `<button type="button" class="m-invite" data-ui="copy" title="复制邀请">
      <span>房间</span><b>${escape(app.shortRoomId(app.roomId))}</b>${icon("copy")}</button>
    <button type="button" data-ui="guide" aria-label="玩法指南">${icon("book")}<span>玩法指南</span></button>
    <button type="button" data-ui="sound" title="${label}" aria-label="${label}">${icon(app.soundEnabled ? "sound" : "mute")}</button>
    <button type="button" data-ui="settings" title="牌桌设置" aria-label="牌桌设置">${icon("settings")}</button>`;
}

export function voyage(s, me) {
  const round = roundNumber(s);
  const next = me.pickedHexIds.length < 3 && (!s.roundLimit || s.nextHexAt < s.roundLimit);
  const nextText = s.gameOver ? "已结算" : s.pendingHex ? "选择增益" :
    next ? `第 ${s.nextHexAt} 轮领增益` : s.roundLimit ? "冲刺净资产" : "最后一人胜";
  const progress = s.roundLimit ? round / s.roundLimit : s.round / s.nextHexAt;
  const policy = s.policy;
  return `<div class="m-between">
      <strong>${icon("flag")}${modeName(s)}</strong>
      <button type="button" class="m-link" data-ui="guide">${icon("spark")}${nextText}</button>
    </div>
    <div class="m-round">第 <b>${String(round).padStart(2, "0")}</b>${s.roundLimit ? ` / ${s.roundLimit}` : ""} 轮
      <div class="m-track"><i style="width:${100 * progress}%"></i></div>
    </div>
    <div class="m-policy">${icon("policy")}<div><b>${escape(policy?.name || "本局政策")}</b>
      <p>${escape(policy?.desc || "第二位玩家入座后随机揭晓")}</p></div></div>`;
}

export function ranking(s, me, prev, offline) {
  const active = actors(s);
  const rows = s.standings.map((row) => {
    const p = s.players[row.id];
    const turn = active.includes(row.id);
    const role = row.id === me.id ? "你" : row.bot ? "电脑" : row.id === s.hostId ? "房主" : "";
    const where = row.out ? "已出局" : offline.has(row.id) ? "重连中" :
      p.inCompany ? "加班中" : `${stopName(s.board[p.position])} · ${row.deeds} 地`;
    const old = prev?.players[row.id];
    return `<button type="button" class="m-player${turn ? " turn" : ""}${row.out ? " out" : ""}"
        ${personColor(p)} data-profile="${escape(p.id)}" title="查看${row.name}的资产与增益">
        <i>${row.rank}</i>${avatar(p)}
        <span class="m-who"><b>${row.name}${role ? `<em>${role}</em>` : ""}</b><small>${where}</small></span>
        <span class="m-balance"><b>${yuan(row.net)}</b><small>现金 ${yuan(row.cash)}</small>
          ${old ? delta(p.cash - old.cash) : ""}</span>
      </button>`;
  }).join("");
  const open = hasSpace(s) ? `<button class="m-vacant" type="button" data-ui="copy">＋ 邀请好友 · 还剩 ${s.maxPlayers - s.order.length} 席</button>` : "";
  return `<div class="m-between"><strong>${icon("trophy")}资产排行</strong><span>净资产</span></div>
    <div class="m-seats">${rows}${open}</div>`;
}

export function wallet(s, me, prev) {
  const row = s.standings.find((v) => v.id === me.id);
  const old = prev?.players[me.id];
  return `<div class="m-between">
      <strong>${icon("wallet")}可用现金</strong>
      <button type="button" class="m-wallet-ticket" data-ui="bus">${icon("ticket")}车票 ×${me.tickets}</button>
    </div>
    <button class="m-money" type="button" data-profile="${escape(me.id)}" aria-label="查看我的资产明细">
      ${yuan(me.cash)}${icon("arrow")}${old ? delta(me.cash - old.cash) : ""}</button>
    ${stats([["净资产", yuan(row.net)], ["房屋", row.houses + " 栋"], ["累计收租", yuan(row.rent)]])}`;
}

export function compact(s, me) {
  return `<button type="button" data-ui="guide">${icon("flag")}${modeName(s)} · ${roundNumber(s)}${s.roundLimit ? "/" + s.roundLimit : ""} 轮</button>
    <button type="button" data-ui="finance" ${personColor(me)}>${mascot(me.color)}${me.name} · ${yuan(me.cash)} ${icon("wallet")}</button>`;
}

const stopChip = (s, c) => {
  const owner = s.players[s.properties[c.index]?.ownerId];
  return `<button type="button" data-inspect="${c.index}" style="--dot:${owner ? ink[owner.color] : ""}">
    ${owner ? `<i></i>` : ""}${escape(stopName(c))}</button>`;
};

function special(s, c) {
  const text = {
    go: ["出发港", "每次经过或到达起点，领取 ¥200 基础工资并补 1 张车票。"],
    parking: ["免费停靠", "在环岛路歇脚，补 1 张车票。最多持有 2 张。"],
    jail: ["安全路过", "自己走到这里不用加班，现金少于 ¥200 还可领 ¥30 补贴。"],
    gotojail: ["暂停一轮", "立即去公司，不领途经工资，下一回合自动跳过。"],
    chance: ["抽一张卡", "可能改变路线、获得车票或遇上意外开销。每摞 8 张，抽完重洗。"],
    chest: ["抽一张卡", "本地奇遇会带来收入、支出或送你回起点。每摞 8 张，抽完重洗。"],
    tax: ["向银行缴纳", `停在这里需支付 ${yuan(tax(s, c))}。${s.policy?.id === "welfare" ? "本局税款已减半。" : "持有税单缓交可免一次。"}`],
  }[c.type];
  const next = [1, 2, 3].map((d) => stopChip(s, s.board[(c.index + d) % s.board.length]));
  return `${deedHead(c, text[0])}<p class="m-stop-tip">${text[1]}</p>
    <div class="m-line-label">${icon("route")}接下来三站</div>
    <div class="m-line">${next.join("")}</div>`;
}

function deedHead(c, sub) {
  return `<div class="m-deed-head">
    <span class="m-stamp">${landmark(c)}</span>
    <div><small>${escape(sub)}</small><h3>${escape(fullName(c))}</h3></div>
    <span class="m-stop-no">№ ${String(c.index).padStart(2, "0")}</span>
  </div>`;
}

export function deed(s, me, index) {
  const c = s.board[index];
  const info = s.properties[index];
  const owner = s.players[info?.ownerId];
  const wrap = (html) => `<div class="m-ticket" style="--line:${tint(c)}">${html}</div>`;
  if (!c.price) return wrap(special(s, c));
  const set = lineOf(s, c);
  const count = set.filter((o) => s.properties[o.index]?.ownerId === (owner?.id || me.id)).length;
  const base = c.rent?.[0] ?? (c.type === "railroad" ? 25 : 4);
  const rents = c.rent || (c.type === "railroad" ? [25, 50, 100, 200] : [4, 10]);
  const buy = s.pendingBuy?.cellIndex === index ? s.pendingBuy : null;
  const rate = info?.rent ?? buy?.rent ?? base;
  const rateLabel = info ? "当前租金" : buy ? "购入后租金" : "基础租金";
  const by = owner ? owner.name + (info.mortgaged ? " · 已抵押" : "持有") : "待售";
  const level = info && !info.mortgaged ? c.group ? info.houses :
    set.filter((o) => s.properties[o.index]?.ownerId === owner.id && !s.properties[o.index].mortgaged).length - 1 : -1;
  const steps = rents.map((n, i) => {
    const label = c.rent ? ["空地", "1 栋", "2 栋", "3 栋", "4 栋", "旅馆"][i] : `${i + 1} 处`;
    return `<span class="${level === i ? "here" : ""}">${label}<b>${c.type === "utility" ? "×" : ""}${n}</b></span>`;
  });
  const cost = c.houseCost ? [info || buy ? "建造" : "建造原价", yuan(info?.build ?? buy?.build ?? c.houseCost)] :
    ["基础上限", c.type === "utility" ? "×10" : "¥200"];
  return wrap(`${deedHead(c, `${lineName(c)} · ${by}`)}
    ${stats([["地价", yuan(c.price)], [rateLabel, rent(c, rate)], cost])}
    <div class="m-ladder" title="未计特殊加成的基础租金">${steps.join("")}</div>
    <div class="m-line-label">${icon("route")}${owner ? owner.name : "你"}持有 ${count}/${set.length}
      <span>${c.group ? "集齐空地租金翻倍" : "多持有多收租"}</span></div>
    <div class="m-line">${set.map((o) => stopChip(s, o)).join("")}</div>`);
}

function moneyAction(s, p, c, info) {
  const can = !s.gameOver && s.gameStarted && !p.bankrupt &&
    (s.phase === "AUCTION" || (actors(s).includes(p.id) && ["DECIDING", "WAITING_ROLL"].includes(s.phase)));
  const max = Math.max(...lineOf(s, c).map((o) => {
    const deed = s.properties[o.index];
    return deed?.ownerId === p.id ? deed.houses : 0;
  }));
  const act = info.mortgaged ? "unmortgage" : info.houses ? "sell_house" : "mortgage";
  const label = info.mortgaged ? `赎回 ${yuan(info.redeem)}` :
    info.houses ? `卖房 ${yuan(Math.floor(c.houseCost / 2))}` : `抵押 ${yuan(info.mortgage)}`;
  const why = !can ? (s.gameOver ? "已结算" : "自己回合或拍卖时可操作") :
    info.mortgaged ? (p.cash >= info.redeem ? "" : "现金不足") :
      info.houses < max ? (info.houses ? "先卖同组最高楼" : "先卖完同组房屋") : "";
  return `<button class="m-trade" type="button" data-finance="${act}" data-cell="${c.index}"
    ${why ? `disabled title="${why}"` : ""}>${can && why ? why : label}</button>`;
}

export function holdings(s, p, own = true) {
  const list = Object.values(s.properties).filter((info) => info.ownerId === p.id);
  if (!list.length) return `<div class="m-empty">${icon("house")}<b>还没有地产</b>
    <p>${own && !s.gameOver ? "落在空地可买入，也可以参加竞拍" : "名下暂无地契"}</p></div>`;
  return list.map((d) => {
    const c = s.board[d.cellIndex];
    const label = d.mortgaged ? "抵押中" : (d.houses === 5 ? "旅馆" : d.houses ? d.houses + " 栋" : lineName(c));
    return `<div class="m-owned" style="--line:${tint(c)}">
      <button type="button" class="m-land" data-inspect="${c.index}">
        <b>${escape(fullName(c))}</b><small>${label} · 租 ${rent(c, d.rent)}</small>
      </button>${own ? moneyAction(s, p, c, d) : `<b>${yuan(c.price)}</b>`}
    </div>`;
  }).join("");
}

export function benefits(s, p, includeCard = true) {
  const items = p.effects.map((e) => `<div class="m-perk" data-tier="${e.tier}">
    <b>${icon("spark")}${escape(e.name)}<small>${tierName[e.tier]}</small></b><p>${escape(e.desc)}</p>
    </div>`);
  if (!items.length) {
    const next = p.pickedHexIds.length < 3 && (!s.roundLimit || s.nextHexAt < s.roundLimit);
    items.push(`<div class="m-perk"><b>${icon("spark")}暂无生效中的增益</b>
      <p>${next && !s.gameOver ? `第 ${s.nextHexAt} 轮结束可三选一` : `本局已领取 ${p.pickedHexIds.length} 次`}</p></div>`);
  }
  const card = s.lastCard;
  if (includeCard && card) items.push(`<div class="m-perk"><b>${icon("card")}最近的${card.kindName}卡 · ${card.playerName}</b><p>${escape(card.text)}</p></div>`);
  return items.join("");
}

const newsTypes = [
  [/破产|认输|加班|缴纳|支付|超时/, "clock", "m-loss"],
  [/买下|盖起|建起|拍下|升级/, "house", "m-gain"],
  [/出价|拍卖/, "auction", ""],
  [/政策|增益|选择了/, "spark", "m-gold"],
  [/机会|命运/, "card", "m-gold"],
  [/收|领取|补贴|赢下|返|退回/, "coin", "m-gain"],
  [/掷|猜拳|互动/, "dice", ""],
  [/车票|巴士/, "ticket", ""],
  [/停在|前往|移动到/, "pin", ""],
  [/轮到|轮结束|胜/, "flag", "m-gold"],
];

export function news(s) {
  return s.log.slice().reverse().map((t) => {
    const [, glyph, color] = newsTypes.find(([re]) => re.test(t)) || [null, "route", ""];
    return `<div class="m-entry ${color}">${icon(glyph)}<span>${escape(t)}</span></div>`;
  }).join("");
}

export function profile(s, p, own) {
  const row = s.standings.find((v) => v.id === p.id);
  return `<div class="m-person" ${personColor(p)}>
      ${avatar(p)}<div><b>${p.name} · ${animal[p.color]}${p.bot ? "（电脑）" : ""}</b>
      <p>${row.out ? "已出局" : `${fullName(s.board[p.position])} · 已环岛 ${p.laps} 圈 · ${p.tickets} 张车票`}</p></div>
      <strong>${yuan(row.net)}</strong></div>
    ${stats([["现金", yuan(row.cash)], ["土地", yuan(row.land)], ["建筑", yuan(row.construction)]])}
    ${stats([["赎回负债", yuan(row.debt)], ["竞拍冻结", yuan(row.escrow)], ["收租 / 付租", `${row.rent} / ${p.rentPaid}`]])}
    <div class="m-section-label">地契 · ${row.deeds} 处</div>
    ${holdings(s, p, own)}<div class="m-section-label">增益 · 已选 ${p.pickedHexIds.length}/3</div>${benefits(s, p, false)}`;
}

export function result(s, me) {
  const end = s.result;
  const rows = end?.rows || s.standings;
  const winner = rows.find((row) => row.color === s.winner);
  const title = !winner ? "并列第一" : winner.id === me.id ? "你赢了！" : `${winner.name}获胜`;
  const cause = end?.reason === "limit" ? `${end.round} 轮完赛 · 净资产结算` :
    end?.reason === "surrender" ? (me.bankrupt ? "认输结算" : "对手认输") : "最后一位在场玩家";
  return `<div class="m-award">${icon("trophy")}<strong>${title}</strong><p>${cause}</p></div>
    <div class="m-finals">
      <div><span>名次</span><span>玩家</span><span>地产</span><span>收租</span><span>净资产</span></div>
      ${rows.map((r) => `<div ${personColor(r)}><b>${r.rank}</b>
        <span>${mascot(r.color)}${r.name}${r.id === me.id ? " · 你" : ""}</span>
        <span>${r.deeds}</span><span>${yuan(r.rent)}</span><b>${r.out ? "已出局" : yuan(r.net)}</b></div>`).join("")}
    </div>
    <p class="m-explain">净资产 = 现金 + 竞拍冻结 + 地价 + 建筑原价 − 赎回负债。同分比较实收租金，再比现金。</p>
    <div class="m-sheet-actions"><button type="button" class="m-btn" data-ui="back">返回大厅</button>
      <button type="button" class="m-btn primary" data-ui="restart">${icon("reset")}再来一局</button></div>`;
}

export function guide(s) {
  const target = s.roundLimit ? `全员走完 ${s.roundLimit} 轮后比较净资产。同分先比实收租金，再比现金，仍相同则并列。` : "不限轮次，最后一位留在场上的玩家获胜。";
  const time = s.turnSeconds ? "每次常规决定 45 秒。超时自动掷骰、转拍卖、跳过升级或结束回合。" : "普通回合不限时。";
  const sections = [
    ["flag", "怎样赢", `${target}只剩一位玩家时提前获胜。净资产算上现金、冻结款、地价和建筑原价，再减去赎回负债。`],
    ["dice", "出发", "掷两颗骰子前进。双数再掷，连续三次双数会去公司，下一轮自动跳过。正常走到公司不受罚。空格键可以掷骰或结束回合。"],
    ["ticket", "环岛巴士", "首次掷骰前，可以花一张票精确走 1～3 格，不能连掷。水电按车程计租。过起点领 ¥200，过起点或停在停车场补票，最多存两张。"],
    ["house", "收租与升级", "点任意一格查看地契。集齐同色后空地租金翻倍，组内有抵押时失效。每次经过或停在自己的地产就可升一级，不必凑齐。指定位移卡直达目的地，只检查落点。第五级是旅馆，建造折扣叠加后最低为原价一半。"],
    ["auction", "拍卖", `放弃购买后，从下一家开始竞价。${s.roundLimit ? "半价向上取整至十元起拍" : "¥10 起拍"}，每次至少加 ¥10。最高出价先冻结，被超过自动退回。退出本次拍卖不能再加入。`],
    ["wallet", "资金周转", "自己的回合或拍卖中，可在「我的地产」抵押、赎回或半价卖房。同色先卖最高楼，清空同组自有房屋才能抵押。抵押期间停租。付不起款时自动卖房、抵押，不够才破产。"],
    ["spark", "岛民福利", `每局随机一条公共政策。${s.roundLimit === 12 ? "第 4、8 轮" : s.roundLimit === 24 ? "第 6、12、18 轮" : "第 7 轮起每隔 7～9 轮"}结束时三选一，每人最多三次。领福利时落后第一名 ¥400 以上（含）可多补一张车票。`],
    ["chat", "同格相遇", "轮末多人在同一块地产可比大小，两人也能猜拳。任何人都能跳过。取各方申报的最小金额，最多为最低现金的 30%，低于 ¥10 取消。"],
    ["clock", "回合时钟", `${time}拍卖、福利、相遇每步限 25 秒。首步前有空位可邀请好友或由房主补电脑，出发后锁座。`],
  ];
  return sections.map(([i, title, text]) => `<section class="m-rule"><b>${icon(i)}${title}</b><p>${text}</p></section>`).join("");
}
