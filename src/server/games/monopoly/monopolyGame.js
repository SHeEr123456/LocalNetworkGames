/**
 * 大富翁 · 厦门（服务端权威规则引擎）
 * =========================================================
 * 棋盘沿用 40 格美式地价与租金，行动改回两颗骰子。
 *
 * 回合
 *   - 掷两颗骰子；双数再掷一次；连续三次双数不走子，直接去公司加班
 *   - 经过起点领 ¥200（可被增益加减）
 *   - 无主地可按标价购买；现金不够可以先卖房 / 抵押。放弃则进入拍卖
 *   - 经典拍卖从 ¥10 起，限轮赛有半价保留价；出价冻结资金，被超过时退回
 *   - 每人一张环岛车票，替代首次掷骰走 1～3 格；经过起点、停在停车场补票
 *   - 12 / 24 轮赛以完整轮次结算净资产；经典局到最后一人
 *
 * 公司（特色，代替监狱）
 *   - 被送去公司：下一轮不能出门，不发加班费
 *   - 自己走到公司格子：不加班；现金低于 ¥200 时领 ¥30 补贴
 *
 * 租金与抵押
 *   - 同色组有任一抵押：空地不收双倍租金
 *   - 码头 / 公用事业计数时不含已抵押的
 *   - 同组还有房屋时，不能抵押其中任何一块
 *
 * 盖房
 *   - 不要求集齐同色组
 *   - 棋子走过自己的地产时，每一格可以升一级；升完要等下次再经过
 *   - 这一格在抵押中则不能升级
 *
 * 开局政策：第二人入座时随机定下一条，本局所有人都受它影响
 *
 * 增益：经典局每隔 7/8/9 轮；限轮赛每隔 4/6 轮三选一
 *   - 每人一辈子最多 3 个，选过的不再出现；满 3 个之后不再参加选择
 *
 * 同格互动：一轮结束时，若有至少两人停在同一块可购买的格子上
 *   - 任何人都可以否决
 *   - 两人可猜拳或比大小；三人及以上只比大小
 *   - 赌注按自己现金的百分比申报，实际取最小值，且不超过最穷者现金的 30%，不足 ¥10 则取消
 *   - 输到 ¥0 不算破产
 */

const { mortgageValue, unmortgageCost, quoteBuild, standings } = require("./ledger");

const TOTAL_CELLS = 40;
const START_CASH = 1500;
const GO_SALARY = 200;
const JAIL_INDEX = 10;
const GOTO_JAIL_INDEX = 30;
const COMPANY_VISIT_BONUS = 30;
const COMPANY_VISIT_CASH_LINE = 200;
const MAX_HOUSES = 5;
const AUCTION_MIN = 10;
const AUCTION_STEP = 10;
const MEET_CAP_RATIO = 0.3;
const MEET_MIN_STAKE = 10;
const STEP_MS = 25000;
const HEX_LIMIT = 3;
const MAX_TICKETS = 2;

const COLORS = ["red", "blue", "green", "yellow"];
const COLOR_NAMES = { red: "红方", blue: "蓝方", green: "绿方", yellow: "黄方" };

const GROUP_NAMES = {
  brown: "棕线",
  lightblue: "浅蓝线",
  pink: "粉线",
  orange: "橙线",
  red: "红线",
  yellow: "黄线",
  green: "绿线",
  darkblue: "深蓝线",
};

const GROUP_HEX = {
  brown: "#8B5E3C",
  lightblue: "#7DD3FC",
  pink: "#F472B6",
  orange: "#FB923C",
  red: "#F87171",
  yellow: "#FACC15",
  green: "#4ADE80",
  darkblue: "#60A5FA",
};

const GROUP_HOUSE_COST = {
  brown: 50,
  lightblue: 50,
  pink: 100,
  orange: 100,
  red: 150,
  yellow: 150,
  green: 200,
  darkblue: 200,
};

function prop(index, name, group, price, rent) {
  return {
    index,
    type: "property",
    name,
    group,
    groupName: GROUP_NAMES[group],
    groupHex: GROUP_HEX[group],
    price,
    rent,
    houseCost: GROUP_HOUSE_COST[group],
  };
}

function rail(index, name) {
  return { index, type: "railroad", name, price: 200 };
}

function util(index, name) {
  return { index, type: "utility", name, price: 150 };
}

function spec(index, type, name, amount) {
  return { index, type, name, amount: amount || 0 };
}

const BOARD = [
  spec(0, "go", "起点"),
  prop(1, "鼓浪屿", "brown", 60, [2, 10, 30, 90, 160, 250]),
  spec(2, "chest", "命运"),
  prop(3, "曾厝垵", "brown", 60, [4, 20, 60, 180, 320, 450]),
  spec(4, "tax", "个人所得税", 200),
  rail(5, "轮渡码头"),
  prop(6, "中山路", "lightblue", 100, [6, 30, 90, 270, 400, 550]),
  spec(7, "chance", "机会"),
  prop(8, "八市", "lightblue", 100, [6, 30, 90, 270, 400, 550]),
  prop(9, "沙坡尾", "lightblue", 120, [8, 40, 100, 300, 450, 600]),
  spec(JAIL_INDEX, "jail", "公司（加班中）"),
  prop(11, "厦门大学", "pink", 140, [10, 50, 150, 450, 625, 750]),
  util(12, "国家电网厦门"),
  prop(13, "南普陀", "pink", 140, [10, 50, 150, 450, 625, 750]),
  prop(14, "白城沙滩", "pink", 160, [12, 60, 180, 500, 700, 900]),
  rail(15, "邮轮中心"),
  prop(16, "集美学村", "orange", 180, [14, 70, 200, 550, 750, 950]),
  spec(17, "chest", "命运"),
  prop(18, "园博苑", "orange", 180, [14, 70, 200, 550, 750, 950]),
  prop(19, "杏林湾", "orange", 200, [16, 80, 220, 600, 800, 1000]),
  spec(20, "parking", "环岛路停车场"),
  prop(21, "胡里山炮台", "red", 220, [18, 90, 250, 700, 875, 1050]),
  spec(22, "chance", "机会"),
  prop(23, "五缘湾", "red", 220, [18, 90, 250, 700, 875, 1050]),
  prop(24, "观音山", "red", 240, [20, 100, 300, 750, 925, 1100]),
  rail(25, "五通码头"),
  prop(26, "方特梦幻王国", "yellow", 260, [22, 110, 330, 800, 975, 1150]),
  prop(27, "灵玲马戏城", "yellow", 260, [22, 110, 330, 800, 975, 1150]),
  util(28, "厦门水务集团"),
  prop(29, "厦门科技馆", "yellow", 280, [24, 120, 360, 850, 1025, 1200]),
  spec(GOTO_JAIL_INDEX, "gotojail", "去公司加班"),
  prop(31, "环岛路", "green", 300, [26, 130, 390, 900, 1100, 1275]),
  prop(32, "椰风寨", "green", 300, [26, 130, 390, 900, 1100, 1275]),
  spec(33, "chest", "命运"),
  prop(34, "五通灯塔", "green", 320, [28, 150, 450, 1000, 1200, 1400]),
  rail(35, "嵩屿码头"),
  spec(36, "chance", "机会"),
  prop(37, "厦门国际会展中心", "darkblue", 350, [35, 175, 500, 1100, 1300, 1500]),
  spec(38, "tax", "奢侈税", 100),
  prop(39, "厦门双子塔", "darkblue", 400, [50, 200, 600, 1400, 1700, 2000]),
];

const CHANCE_CARDS = [
  { text: "前往「厦门大学」", move: { to: 11 } },
  { text: "前往「鼓浪屿」", move: { to: 1 } },
  { text: "前往「起点」，领取工资 ¥200", move: { to: 0 } },
  { text: "沙坡尾夜市大卖，收入 ¥80", cash: 80 },
  { text: "台风过后修缮店铺，支出 ¥80", cash: -80 },
  { text: "走错路，后退 3 格", move: { steps: -3 } },
  { text: "上班摸鱼被抓，直接去公司加班", jail: true },
  { text: "环岛巴士赠票，补一张车票", ticket: true },
];

const CHEST_CARDS = [
  { text: "博饼中状元，收入 ¥150", cash: 150 },
  { text: "错过末班轮渡，住宿支出 ¥100", cash: -100 },
  { text: "民宿满房，收入 ¥80", cash: 80 },
  { text: "环岛骑行捡到优惠券，收入 ¥30", cash: 30 },
  { text: "花生汤店分红 ¥50", cash: 50 },
  { text: "请朋友吃海鲜，支出 ¥80", cash: -80 },
  { text: "前往「起点」，领取工资 ¥200", move: { to: 0 } },
  { text: "路过海边音乐节，买票支出 ¥40", cash: -40 },
];

/** 三选一增益。grant 为即时效果；effect 挂在玩家身上 */
const HEXES = [
  {
    id: "sha",
    tier: "short",
    name: "沙茶面",
    desc: "立即从银行获得 ¥150",
    grant(state, player) {
      player.cash += 150;
      pushLog(state, `${nm(player)}吃了碗沙茶面，获得 ¥150`);
    },
  },
  {
    id: "typhoon",
    tier: "short",
    name: "台风假",
    desc: "下一次应缴的租金直接免掉",
    effect: { hook: "waiveRent", until: "charges", charges: 1 },
  },
  {
    id: "redpacket",
    tier: "short",
    name: "开工红包",
    desc: "下一次收到租金时，银行再补贴该租金的 50%（最多 ¥200）",
    effect: { hook: "rentBonusOnce", until: "charges", charges: 1, pct: 0.5, cap: 200 },
  },
  {
    id: "halfbuild",
    tier: "short",
    name: "半价建材",
    desc: "下一次盖房或建旅馆，费用减半",
    effect: { hook: "buildHalf", until: "charges", charges: 1 },
  },
  {
    id: "wind",
    tier: "short",
    name: "顺风",
    desc: "下一次掷骰，移动步数 +2",
    effect: { hook: "rollBonus", until: "charges", charges: 1, amount: 2 },
  },
  {
    id: "bargain",
    tier: "short",
    name: "砍价",
    desc: "下一次按标价买地，少付 30%（最多少 ¥120）",
    effect: { hook: "buyCut", until: "charges", charges: 1, pct: 0.3, cap: 120 },
  },
  {
    id: "ferry",
    tier: "long",
    name: "轮渡月票",
    desc: "直到你下次经过起点，你收取的码头租金 ×1.5",
    effect: { hook: "railRent", until: "go", mult: 1.5 },
  },
  {
    id: "season",
    tier: "long",
    name: "建材季",
    desc: "直到你下次经过起点，每栋房屋便宜 ¥40",
    effect: { hook: "buildDiscount", until: "go", amount: 40 },
  },
  {
    id: "promo",
    tier: "long",
    name: "地头宣传",
    desc: "直到你下次经过起点，无房的地产租金额外加上标价租金的一半",
    effect: { hook: "bareRent", until: "go", pct: 0.5 },
  },
  {
    id: "taxbreak",
    tier: "long",
    name: "税单缓交",
    desc: "直到你下次经过起点，下一次税收免缴",
    effect: { hook: "waiveTax", until: "go", charges: 1 },
  },
  {
    id: "gate",
    tier: "long",
    name: "公司门路",
    desc: "直到你下次经过起点，下一次被派去公司时改为留下并领 ¥50",
    effect: { hook: "sendCompany", until: "go", amount: 50 },
  },
  {
    id: "salary",
    tier: "permanent",
    name: "稳定工资",
    desc: "永久：每次经过起点额外 +¥60",
    effect: { hook: "passGo", until: "permanent", amount: 60 },
  },
  {
    id: "contractor",
    tier: "permanent",
    name: "工程渠道",
    desc: "永久：每栋房屋便宜 ¥20",
    effect: { hook: "buildDiscount", until: "permanent", amount: 20 },
  },
  {
    id: "jar",
    tier: "permanent",
    name: "零钱罐",
    desc: "永久：每次收到租金，银行再给你 ¥40",
    effect: { hook: "rentTip", until: "permanent", amount: 40 },
  },
  {
    id: "prize",
    tier: "permanent",
    name: "垄断奖金",
    desc: "永久：每新集齐一个颜色组，银行给你 ¥200",
    effect: { hook: "monopolyPrize", until: "permanent", amount: 200 },
  },
];

const POLICIES = [
  { id: "invest", name: "招商引资", desc: "所有人立即从银行获得 ¥300" },
  { id: "infra", name: "基建优先", desc: "所有人盖房或建旅馆时，每栋少付 ¥25" },
  { id: "port", name: "口岸经济", desc: "所有人收取的码头租金提高 25%" },
  { id: "welfare", name: "民生财政", desc: "所有人缴纳的税款减半" },
  { id: "tourism", name: "游客红利", desc: "停在别人产业上时，地主额外从银行获得 ¥40" },
  { id: "payroll", name: "薪资上调", desc: "所有人每次经过起点，额外领取 ¥80" },
  { id: "firstbuy", name: "首套优惠", desc: "所有人获得的第一处产业，少付 ¥100" },
  { id: "credit", name: "信贷宽松", desc: "所有人抵押按地价的 60% 给付，赎回不再加利息" },
];

function die() {
  return 1 + Math.floor(Math.random() * 6);
}

function nm(player) {
  return player ? COLOR_NAMES[player.color] || "玩家" : "玩家";
}

function pushLog(state, text) {
  state.log.push(text);
  if (state.log.length > 80) state.log.splice(0, state.log.length - 80);
  state.logSeq = (state.logSeq || 0) + 1;
  state.lastAction = text;
}

function armDeadline(state) {
  state.deadlineAt = Date.now() + STEP_MS;
}

function clearDeadline(state) {
  state.deadlineAt = null;
}

// 计时只随决策推进；重连、打开地契、抵押和别人的表态均不能续时。
function armTurn(state) {
  if (state.gameOver || !state.gameStarted) return;
  if (state.phase !== "WAITING_ROLL" && state.phase !== "DECIDING") return;
  const ready = state.rollSeq > 0 || Object.keys(state.players).length === state.maxPlayers;
  state.deadlineAt = ready && state.turnSeconds ? Date.now() + state.turnSeconds * 1000 : null;
}

function hexGap(limit) {
  return limit === 12 ? 4 : limit === 24 ? 6 : 7;
}

function createMonopolyState(maxPlayers = 4, options = {}) {
  const roundLimit = [12, 24].includes(options?.roundLimit) ? options.roundLimit : 0;
  return {
    gameType: "monopoly",
    maxPlayers,
    roundLimit,
    turnSeconds: options?.timed === false ? 0 : 45,
    rollSeq: 0,
    lastRoll: null,
    decision: 0,
    board: BOARD,
    players: {},
    order: [],
    currentIndex: 0,
    turn: null,
    phase: "WAITING_ROLL",
    dice: null,
    pendingBuy: null,
    pendingUpgrade: null,
    upgradeQueue: [],
    pendingAuction: null,
    pendingHex: null,
    pendingInteract: null,
    mustRollAgain: false,
    round: 0,
    roundMark: {},
    nextHexAt: hexGap(roundLimit),
    properties: {},
    decks: { chance: [], chest: [] },
    cardSeq: 0,
    lastCard: null,
    log: [],
    logSeq: 0,
    lastAction: "等待玩家加入…",
    gameStarted: false,
    policy: null,
    gameOver: false,
    winner: null,
    result: null,
    deadlineAt: null,
  };
}

function resetMonopolyState(room, reason) {
  const ids = Array.from(room.clients || []);
  const prev = room.gameState;
  const bots = Object.values(prev.players).filter((p) => p.bot).length;
  const state = createMonopolyState(room.maxPlayers || 4, {
    roundLimit: prev.roundLimit, timed: prev.turnSeconds !== 0,
  });
  // 重开也换决策号，旧局尚在传输的首步不能推进新局。
  state.decision = prev.decision + 1;
  room.gameState = state;
  if (reason) pushLog(state, reason);
  ids.forEach((cid) => ensureMonopolyPlayer(room, cid));
  if (bots) fillMonopolyBots(room, bots);
  return state;
}

function makePlayer(clientId, color, bot) {
  return {
    id: clientId,
    color,
    bot,
    name: COLOR_NAMES[color],
    cash: START_CASH,
    tickets: 1,
    rentEarned: 0,
    rentPaid: 0,
    laps: 0,
    position: 0,
    inCompany: false,
    bankrupt: false,
    doublesStreak: 0,
    effects: [],
    pickedHexIds: [],
    usedFirstBuy: false,
    investGranted: false,
    monopolyGroups: [],
    moveKind: "walk",
    moveSteps: 0,
    trail: [],
    companyShift: false,
  };
}

function ensureMonopolyPlayer(room, clientId, bot = false) {
  const state = room.gameState;
  if (!state || state.gameType !== "monopoly") return null;
  if (state.players[clientId]) return state.players[clientId];
  if (Object.keys(state.players).length >= (state.maxPlayers || 4)) return null;

  const used = new Set(Object.values(state.players).map((p) => p.color));
  const color = COLORS.find((c) => !used.has(c)) || COLORS[0];
  const player = makePlayer(clientId, color, bot);

  state.players[clientId] = player;
  state.order.push(clientId);

  pushLog(state, `${nm(player)}${bot ? "（电脑）" : ""}加入牌局，起始资金 ¥${START_CASH}`);

  if (!state.gameStarted && state.order.length >= 2) {
    state.gameStarted = true;
    state.dice = null;
    if (!state.policy) {
      state.currentIndex = 0;
      openGlobalPolicy(state);
    } else {
      if (state.currentIndex >= state.order.length) state.currentIndex = 0;
      pushLog(state, "人数恢复，沿用本局政策继续");
      grantInvest(state, player);
      beginPlayerTurn(state);
    }
  } else if (state.gameStarted) {
    grantInvest(state, player);
  }
  const current = state.players[state.order[state.currentIndex]];
  state.turn = state.gameStarted && current ? current.color : null;
  if (!state.deadlineAt) armTurn(state);

  if (state.pendingHex && !state.pendingHex.queue.includes(clientId) && hexCount(state.players[clientId]) < HEX_LIMIT) {
    state.pendingHex.queue.push(clientId);
  }
  return player;
}

function fillMonopolyBots(room, count = room.maxPlayers) {
  const s = room.gameState;
  if (s.gameOver || (s.gameStarted && s.rollSeq)) return false;
  let added = 0;
  for (let i = 1; i <= s.maxPlayers && added < count; i++) {
    const id = `cpu_${i}`;
    if (!s.players[id] && ensureMonopolyPlayer(room, id, true)) added++;
  }
  return added > 0;
}

function refundAuction(state, exceptId) {
  const a = state.pendingAuction;
  if (!a?.highBidderId || !a.highBid) return;
  if (exceptId && a.highBidderId === exceptId) return;
  const hb = state.players[a.highBidderId];
  if (hb) hb.cash += a.highBid;
  a.highBid = 0;
  a.highBidderId = null;
}

function finishMatch(state, reason) {
  clearDeadline(state);
  state.phase = "GAME_OVER";
  state.gameOver = true;
  state.turn = null;
  state.pendingBuy = state.pendingUpgrade = state.pendingAuction = null;
  state.pendingInteract = state.pendingHex = null;
  state.upgradeQueue = [];
  state.mustRollAgain = false;
  const rows = standings(state);
  const leaders = rows.filter((row) => row.rank === 1 && !row.out);
  state.winner = leaders.length === 1 ? leaders[0].color : null;
  state.result = { reason, rows, round: state.round };
  const title = reason === "limit" ? `${state.round} 轮结束` : "本局结束";
  pushLog(state, `${title}，${state.winner ? `${leaders[0].name}获胜！` : "并列第一"}`);
}

function removeSeat(state, id) {
  const idx = state.order.indexOf(id);
  delete state.roundMark[id];
  state.order.splice(idx, 1);
  if (state.currentIndex > idx) state.currentIndex -= 1;
  if (state.currentIndex >= state.order.length) state.currentIndex = 0;
}

function cleanupMonopolyPlayer(room, clientId, surrender = false) {
  const state = room.gameState;
  if (!state || state.gameType !== "monopoly") return;
  const p = state.players[clientId];
  if (!p || state.gameOver) return;
  if (p.bankrupt) {
    if (!surrender) delete state.players[clientId];
    return;
  }
  const leaverWasCurrent = state.order[state.currentIndex] === clientId;
  const phaseWas = state.phase;
  const wasChoosing = leaverWasCurrent || state.pendingAuction || state.pendingInteract ||
    state.pendingHex?.pickerId === clientId;
  if (wasChoosing || state.order.length === 2) state.decision++;
  if (state.pendingAuction) {
    refundAuction(state, clientId);
    state.pendingAuction = null;
    clearDeadline(state);
  }

  Object.values(state.properties).forEach((p) => {
    if (p.ownerId === clientId) {
      p.ownerId = null;
      p.houses = 0;
      p.mortgaged = false;
    }
  });

  if (surrender) {
    p.cash = 0;
    p.bankrupt = true;
    p.exit = state.maxPlayers - state.order.length + 1;
  } else delete state.players[clientId];
  removeSeat(state, clientId);
  pushLog(state, `${nm(p)}${surrender ? "认输" : "离开"}，地产已回归银行`);

  if (state.order.length < 2) {
    if (surrender) return finishMatch(state, "surrender");
    clearDeadline(state);
    state.pendingBuy = state.pendingUpgrade = state.pendingInteract = state.pendingHex = null;
    state.upgradeQueue = [];
    state.roundMark = {};
    state.mustRollAgain = false;
    state.gameStarted = false;
    state.phase = "WAITING_ROLL";
    state.turn = null;
    state.dice = null;
    state.lastAction = "玩家不足 2 人，等待其他玩家加入…";
    pushLog(state, "玩家不足 2 人，牌局暂停");
  } else if (phaseWas === "HEX_PICK" || String(phaseWas || "").startsWith("INTERACT")) {
    // 轮末选择完成后会再 advance 一次；若移走的是最后行动者，先指向其前一位。
    if (leaverWasCurrent) state.currentIndex = (state.currentIndex + state.order.length - 1) % state.order.length;
    state.turn = currentPlayer(state).color;
    if (phaseWas === "HEX_PICK") {
      if (state.pendingHex.pickerId === clientId) presentHex(state);
    } else {
      pushLog(state, "人数变化，本轮同格互动取消");
      afterInteract(state);
    }
  } else if (leaverWasCurrent) {
    continueAfterTurn(state, true);
  } else if (phaseWas === "AUCTION") {
    pushLog(state, "人数变化，拍卖取消并退回出价");
    settleMainPhase(state);
    armTurn(state);
  } else if (!state.rollSeq && !surrender) {
    // 首步前有人离席，恢复候场，留出邀请新玩家的时间。
    clearDeadline(state);
  }
  // 非当前玩家离开，不得清空当前玩家的购买、升级或双数加掷。
}

function currentPlayer(state) {
  const id = state.order[state.currentIndex];
  return id ? state.players[id] : null;
}

function isMyTurn(state, player) {
  return currentPlayer(state)?.id === player.id;
}

function livingIds(state) {
  return state.order.filter((id) => state.players[id] && !state.players[id].bankrupt);
}

function groupCells(group) {
  return BOARD.filter((c) => c.type === "property" && c.group === group);
}

function groupAllOwned(state, ownerId, group) {
  return groupCells(group).every((c) => state.properties[c.index]?.ownerId === ownerId);
}

function groupHasMortgage(state, group) {
  return groupCells(group).some((c) => state.properties[c.index]?.mortgaged);
}

function ownerHasHousesInGroup(state, ownerId, group) {
  return groupCells(group).some((c) => {
    const info = state.properties[c.index];
    return info?.ownerId === ownerId && (info.houses || 0) > 0;
  });
}

function countOwnedByType(state, ownerId, type) {
  return Object.values(state.properties).filter((p) => {
    if (p.ownerId !== ownerId || p.mortgaged) return false;
    return BOARD[p.cellIndex]?.type === type;
  }).length;
}

function rentFor(state, cellIndex, diceSum) {
  const cell = BOARD[cellIndex];
  const info = state.properties[cellIndex];
  if (!info || !info.ownerId || info.mortgaged) return 0;

  if (cell.type === "property") {
    if (info.houses > 0) return cell.rent[info.houses];
    const doubled = groupAllOwned(state, info.ownerId, cell.group) && !groupHasMortgage(state, cell.group);
    return cell.rent[0] * (doubled ? 2 : 1);
  }
  if (cell.type === "railroad") {
    const count = countOwnedByType(state, info.ownerId, "railroad");
    return [0, 25, 50, 100, 200][count] || 0;
  }
  if (cell.type === "utility") {
    const count = countOwnedByType(state, info.ownerId, "utility");
    return diceSum * (count >= 2 ? 10 : 4);
  }
  return 0;
}

function findEffect(player, hook) {
  return (player.effects || []).find((e) => e.hook === hook) || null;
}

function dropHook(player, hook) {
  player.effects = (player.effects || []).filter((e) => e.hook !== hook);
}

function takeEffect(player, hook) {
  const list = player.effects || [];
  const i = list.findIndex((e) => e.hook === hook);
  if (i < 0) return null;
  const effect = list[i];
  if (effect.until === "charges" || effect.charges) {
    effect.charges = (effect.charges || 1) - 1;
    if (effect.charges <= 0) list.splice(i, 1);
  }
  player.effects = list;
  return effect;
}

function quoteBuy(player, cell) {
  const cut = findEffect(player, "buyCut");
  let off = 0;
  if (cut) off = Math.min(Math.floor(cell.price * (cut.pct || 0)), cut.cap || 0);
  return { pay: Math.max(0, cell.price - off), off };
}

function lineBonus(player, group) {
  if (!group || player.monopolyGroups.includes(group)) return 0;
  return findEffect(player, "monopolyPrize")?.amount || 0;
}

function noteMonopolies(state, player) {
  if (!player) return;
  player.monopolyGroups = player.monopolyGroups || [];
  Object.keys(GROUP_NAMES).forEach((group) => {
    if (!groupAllOwned(state, player.id, group)) return;
    if (player.monopolyGroups.includes(group)) return;
    const bonus = lineBonus(player, group);
    player.monopolyGroups.push(group);
    if (bonus) {
      player.cash += bonus;
      pushLog(state, `${nm(player)}集齐${GROUP_NAMES[group]}，垄断奖金 ¥${bonus}`);
    } else {
      pushLog(state, `${nm(player)}集齐${GROUP_NAMES[group]}`);
    }
  });
}

function giveDeed(state, player, cell) {
  state.properties[cell.index] = {
    cellIndex: cell.index,
    ownerId: player.id,
    houses: 0,
    mortgaged: false,
  };
  noteMonopolies(state, player);
}

function firstBuyRefund(state, player, paid) {
  return !player.usedFirstBuy && state.policy?.id === "firstbuy" ? Math.min(100, paid) : 0;
}

function applyFirstBuy(state, player, paid) {
  const back = firstBuyRefund(state, player, paid);
  if (!back) return;
  player.usedFirstBuy = true;
  player.cash += back;
  pushLog(state, `${nm(player)}的政策「首套优惠」退回 ¥${back}`);
}

function grantTicket(state, player) {
  if (player.tickets >= MAX_TICKETS) return;
  player.tickets += 1;
  pushLog(state, `${nm(player)}获得环岛车票，现有 ${player.tickets} 张`);
}

function collectGo(state, player, via) {
  player.laps += 1;
  grantTicket(state, player);
  let bonus = GO_SALARY;
  for (const e of player.effects || []) {
    if (e.hook === "passGo") bonus += e.amount || 0;
  }
  if (state.policy?.id === "payroll") bonus += 80;
  player.cash += bonus;
  const extra = bonus - GO_SALARY;
  pushLog(
    state,
    extra > 0
      ? `${nm(player)}${via}，领取工资 ¥${bonus}（含增益 ¥${extra}）`
      : `${nm(player)}${via}，领取工资 ¥${bonus}`,
  );
  const kept = [];
  (player.effects || []).forEach((e) => {
    if (e.until === "go") pushLog(state, `${nm(player)}的「${e.name}」本圈结束`);
    else kept.push(e);
  });
  player.effects = kept;
}

function considerUpgrade(state, player) {
  const cell = BOARD[player.position];
  const info = state.properties[player.position];
  if (!cell || cell.type !== "property") return;
  if (!info || info.ownerId !== player.id || info.mortgaged || (info.houses || 0) >= MAX_HOUSES) return;
  state.upgradeQueue = state.upgradeQueue || [];
  if (!state.upgradeQueue.includes(player.position)) state.upgradeQueue.push(player.position);
}

function noteMove(player, kind, from, steps) {
  if (!player.trail) player.trail = [];
  player.trail.push({ kind, from, steps });
}

function moveSteps(state, player, steps) {
  player.moveKind = "walk";
  player.moveSteps = steps;
  noteMove(player, "walk", player.position, steps);
  for (let i = 0; i < steps; i++) {
    player.position = (player.position + 1) % TOTAL_CELLS;
    if (player.position === 0) collectGo(state, player, "经过起点");
    considerUpgrade(state, player);
  }
}

function moveBackward(state, player, steps) {
  player.moveKind = "back";
  player.moveSteps = steps;
  noteMove(player, "back", player.position, steps);
  for (let i = 0; i < steps; i++) {
    player.position = (player.position - 1 + TOTAL_CELLS) % TOTAL_CELLS;
    considerUpgrade(state, player);
  }
}

function moveTo(state, player, target) {
  const from = player.position;
  const steps = (target - from + TOTAL_CELLS) % TOTAL_CELLS;
  // 指定目的地的卡片直达落点，不把中间的地块画成可升级的步行路线。
  player.moveKind = "car";
  player.moveSteps = steps;
  noteMove(player, "car", from, steps);
  if (target === 0) collectGo(state, player, "前往起点");
  else if (target < from) collectGo(state, player, "经过起点");
  player.position = target;
  pushLog(state, `${nm(player)}移动到「${BOARD[target].name}」`);
  considerUpgrade(state, player);
}

function sendToCompany(state, player, reason) {
  const gate = findEffect(player, "sendCompany");
  if (gate) {
    const bonus = gate.amount || 50;
    dropHook(player, "sendCompany");
    player.cash += bonus;
    pushLog(state, `${nm(player)}动用「公司门路」，没有去加班，并领取 ¥${bonus}`);
    return false;
  }
  const from = player.position;
  const steps = (JAIL_INDEX - from + TOTAL_CELLS) % TOTAL_CELLS;
  player.position = JAIL_INDEX;
  player.inCompany = true;
  player.doublesStreak = 0;
  player.moveKind = "car";
  player.moveSteps = steps;
  noteMove(player, "car", from, steps);
  state.mustRollAgain = false;
  pushLog(state, `${nm(player)}被派去公司加班（下一轮不能出门）${reason ? ` · ${reason}` : ""}`);
  return true;
}

function autoLiquidate(state, player, need) {
  let raised = 0;
  const sellOne = () => {
    const groups = {};
    Object.values(state.properties).forEach((info) => {
      if (info.ownerId !== player.id) return;
      const cell = BOARD[info.cellIndex];
      if (!cell || cell.type !== "property") return;
      (groups[cell.group] = groups[cell.group] || []).push(info);
    });
    let best = null;
    Object.values(groups).forEach((pool) => {
      const maxH = Math.max(...pool.map((i) => i.houses || 0));
      if (maxH <= 0) return;
      const tops = pool
        .filter((i) => (i.houses || 0) === maxH)
        .sort((a, b) => (BOARD[a.cellIndex].price || 0) - (BOARD[b.cellIndex].price || 0));
      if (!tops.length) return;
      if (!best || (BOARD[tops[0].cellIndex].price || 0) < (BOARD[best.cellIndex].price || 0)) best = tops[0];
    });
    if (!best) return false;
    const cell = BOARD[best.cellIndex];
    best.houses -= 1;
    const back = Math.floor((cell.houseCost || 0) / 2);
    player.cash += back;
    raised += back;
    pushLog(state, `变卖「${cell.name}」房屋，回收 ¥${back}`);
    return true;
  };

  let guard = 0;
  while (raised < need && guard < 80 && sellOne()) guard += 1;

  const mortgageable = Object.values(state.properties)
    .filter((p) => p.ownerId === player.id && !p.mortgaged && !(p.houses > 0))
    .filter((p) => {
      const cell = BOARD[p.cellIndex];
      if (!cell || cell.type !== "property") return true;
      return !ownerHasHousesInGroup(state, player.id, cell.group);
    })
    .sort((a, b) => (BOARD[a.cellIndex].price || 0) - (BOARD[b.cellIndex].price || 0));

  mortgageable.forEach((info) => {
    if (raised >= need) return;
    const cell = BOARD[info.cellIndex];
    const value = mortgageValue(state, cell);
    if (value <= 0) return;
    info.mortgaged = true;
    player.cash += value;
    raised += value;
    pushLog(state, `抵押「${cell.name}」，获得 ¥${value}`);
  });
  return raised;
}

function declareBankrupt(state, player, creditor) {
  player.bankrupt = true;
  player.exit = state.maxPlayers - state.order.length + 1;
  player.cash = 0;
  player.monopolyGroups = [];
  state.mustRollAgain = false;

  let refund = 0;
  Object.values(state.properties).forEach((info) => {
    if (info.ownerId !== player.id) return;
    if (info.houses > 0) {
      const cell = BOARD[info.cellIndex];
      refund += Math.floor((cell.houseCost || 0) / 2) * info.houses;
      info.houses = 0;
    }
    if (creditor) info.ownerId = creditor.id;
    else {
      info.ownerId = null;
      info.mortgaged = false;
    }
  });

  if (creditor && refund > 0) {
    creditor.cash += refund;
    pushLog(state, `房屋半价退回银行，${nm(creditor)}收到 ¥${refund}`);
  }
  if (creditor) noteMonopolies(state, creditor);

  pushLog(
    state,
    creditor
      ? `${nm(player)}破产出局，名下地产全部过户给 ${nm(creditor)}`
      : `${nm(player)}破产出局，名下地产被银行收回`,
  );

  const wasCurrent = state.order[state.currentIndex] === player.id;
  removeSeat(state, player.id);
  state.pendingBuy = null;
  state.pendingUpgrade = null;
  state.upgradeQueue = [];

  if (state.order.length <= 1) return finishMatch(state, "bankrupt");
  if (wasCurrent) continueAfterTurn(state, true);
}

function payMoney(state, payer, payee, amount) {
  if (!payer || amount <= 0) return false;
  if (payer.cash < amount) autoLiquidate(state, payer, amount - payer.cash);
  if (payee) {
    const actual = Math.min(amount, payer.cash);
    payee.rentEarned += actual;
    payer.rentPaid += actual;
  }
  if (payer.cash < amount) {
    const short = amount - payer.cash;
    pushLog(state, `${nm(payer)}资金不足（尚缺 ¥${short}），宣告破产`);
    const paid = payer.cash;
    payer.cash = 0;
    if (payee) payee.cash += paid;
    declareBankrupt(state, payer, payee);
    return false;
  }
  payer.cash -= amount;
  if (payee) payee.cash += amount;
  return true;
}

function offerNextUpgrade(state) {
  const p = currentPlayer(state);
  state.upgradeQueue = state.upgradeQueue || [];
  while (state.upgradeQueue.length) {
    const cellIndex = state.upgradeQueue.shift();
    const cell = BOARD[cellIndex];
    const info = state.properties[cellIndex];
    if (!p || !cell || cell.type !== "property") continue;
    if (!info || info.ownerId !== p.id || info.mortgaged || (info.houses || 0) >= MAX_HOUSES) continue;
    const cost = quoteBuild(state, p, cell);
    state.pendingUpgrade = { cellIndex };
    state.phase = "DECIDING";
    pushLog(state, `经过「${cell.name}」，这一次可以升级（¥${cost}）`);
    return true;
  }
  state.pendingUpgrade = null;
  return false;
}

function settleMainPhase(state) {
  if (state.gameOver) return;
  if (state.pendingBuy || state.pendingAuction) return;
  if (offerNextUpgrade(state)) return;
  const p = currentPlayer(state);
  if (state.mustRollAgain && p && !p.inCompany) {
    state.phase = "WAITING_ROLL";
    pushLog(state, "双数，请再掷一次");
    return;
  }
  // 被派去加班后没有可决定的事，回合直接交给下一家，避免停在「结束回合」
  if (p && p.inCompany) {
    onTurnFinished(state);
    return;
  }
  state.phase = "DECIDING";
}

function quotedRent(state, cell, owner, diceSum) {
  let rent = rentFor(state, cell.index, diceSum);
  if (!rent) return 0;
  if (cell.type === "property" && !state.properties[cell.index].houses) {
    const promo = findEffect(owner, "bareRent");
    if (promo) rent += Math.floor((cell.rent[0] || 0) * (promo.pct || 0));
  }
  if (cell.type === "railroad") {
    if (state.policy?.id === "port") rent = Math.floor(rent * 1.25);
    const ferry = findEffect(owner, "railRent");
    if (ferry) rent = Math.floor(rent * (ferry.mult || 1));
  }
  return rent;
}

function chargeRent(state, player, cell, diceSum) {
  const owner = state.players[state.properties[cell.index]?.ownerId];
  if (!owner) return;
  const rent = quotedRent(state, cell, owner, diceSum);
  if (rent > 0 && findEffect(player, "waiveRent")) {
    takeEffect(player, "waiveRent");
    pushLog(state, `${nm(player)}打出「台风假」，免付「${cell.name}」的租金`);
    return;
  }
  if (rent <= 0) return;

  pushLog(state, `需向 ${nm(owner)} 支付「${cell.name}」租金 ¥${rent}`);
  const paid = payMoney(state, player, owner, rent);
  if (!paid || !state.players[owner.id]) return;

  const jar = findEffect(owner, "rentTip");
  if (jar) {
    owner.cash += jar.amount || 0;
    pushLog(state, `${nm(owner)}的零钱罐额外入账 ¥${jar.amount || 0}`);
  }
  const bonus = findEffect(owner, "rentBonusOnce");
  if (bonus) {
    const extra = Math.min(Math.floor(rent * (bonus.pct || 0)), bonus.cap || 0);
    takeEffect(owner, "rentBonusOnce");
    if (extra > 0) {
      owner.cash += extra;
      pushLog(state, `${nm(owner)}拆开开工红包，银行再给 ¥${extra}`);
    }
  }
}

function grantTourism(state, owner) {
  if (!owner || !state.players[owner.id] || state.policy?.id !== "tourism") return;
  owner.cash += 40;
  pushLog(state, `${nm(owner)}的政策「游客红利」：银行补贴 ¥40`);
}

function resolveLanding(state, player, diceSum, depth) {
  const cell = BOARD[player.position];
  const info = state.properties[player.position];

  if (cell.type === "property" || cell.type === "railroad" || cell.type === "utility") {
    if (!info || !info.ownerId) {
      const quote = quoteBuy(player, cell);
      state.pendingBuy = { cellIndex: cell.index, price: cell.price, pay: quote.pay, off: quote.off };
      if (player.cash < quote.pay) {
        pushLog(state, `「${cell.name}」售价 ¥${quote.pay}，现金不够。可以先抵押，或放弃进入拍卖`);
      } else if (quote.off) {
        pushLog(state, `「${cell.name}」标价 ¥${cell.price}，砍价后 ¥${quote.pay}，等待决定`);
      } else {
        pushLog(state, `「${cell.name}」尚无人拥有，售价 ¥${quote.pay}，等待决定`);
      }
      return;
    }
    if (info.ownerId === player.id) {
      pushLog(state, `${nm(player)}回到自己的「${cell.name}」`);
      return;
    }
    const owner = state.players[info.ownerId];
    if (info.mortgaged) {
      pushLog(state, `「${cell.name}」处于抵押状态，本次免租`);
      grantTourism(state, owner);
      return;
    }
    let rentDice = diceSum;
    if (cell.type === "utility" && rentDice <= 0) {
      const a = die();
      const b = die();
      rentDice = a + b;
      pushLog(state, `公用事业按点数计租，补掷骰子：${a} + ${b} = ${rentDice}`);
    }
    grantTourism(state, owner);
    chargeRent(state, player, cell, rentDice);
    return;
  }

  if (cell.type === "parking") {
    if (player.tickets === MAX_TICKETS) pushLog(state, `${nm(player)}在环岛路停车休息，车票已满`);
    else grantTicket(state, player);
    return;
  }

  if (cell.type === "tax") {
    if (findEffect(player, "waiveTax")) {
      takeEffect(player, "waiveTax");
      pushLog(state, `${nm(player)}拿出「税单缓交」，免缴${cell.name}`);
      return;
    }
    let amount = cell.amount;
    if (state.policy?.id === "welfare") amount = Math.floor(amount / 2);
    pushLog(state, `缴纳${cell.name} ¥${amount}`);
    payMoney(state, player, null, amount);
    return;
  }

  if (cell.type === "chance" || cell.type === "chest") {
    if (depth >= 3) return;
    drawCard(state, player, cell.type, depth);
    return;
  }

  if (cell.type === "gotojail") {
    sendToCompany(state, player, "踩到去公司加班");
    return;
  }

  if (cell.type === "jail") {
    if (player.cash < COMPANY_VISIT_CASH_LINE) {
      player.cash += COMPANY_VISIT_BONUS;
      pushLog(state, `${nm(player)}路过公司，现金不多，领到加班补贴 ¥${COMPANY_VISIT_BONUS}`);
    } else {
      pushLog(state, `${nm(player)}路过公司，今天不用加班`);
    }
  }
}

function drawCard(state, player, kind, depth) {
  const deck = kind === "chance" ? CHANCE_CARDS : CHEST_CARDS;
  // 每摞独立洗牌，抽完再洗；客户端只能看到已经翻开的牌。
  const pile = state.decks[kind];
  if (!pile.length) {
    pile.push(...deck.keys());
    for (let i = pile.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pile[i], pile[j]] = [pile[j], pile[i]];
    }
  }
  const card = deck[pile.pop()];
  state.lastCard = {
    seq: ++state.cardSeq,
    kind,
    kindName: kind === "chance" ? "机会" : "命运",
    text: card.text,
    playerColor: player.color,
    playerName: nm(player),
  };
  pushLog(state, `${kind === "chance" ? "机会" : "命运"}：${card.text}`);

  if (card.ticket) grantTicket(state, player);
  if (card.cash) {
    if (card.cash > 0) player.cash += card.cash;
    else payMoney(state, player, null, -card.cash);
  }
  if (player.bankrupt) return;
  if (card.jail) {
    sendToCompany(state, player, "机会卡");
    return;
  }
  if (card.move) {
    if (card.move.to !== undefined) moveTo(state, player, card.move.to);
    else if (card.move.steps > 0) moveSteps(state, player, card.move.steps);
    else if (card.move.steps < 0) {
      moveBackward(state, player, -card.move.steps);
      pushLog(state, `${nm(player)}后退到「${BOARD[player.position].name}」`);
    }
    resolveLanding(state, player, 0, depth + 1);
  }
}

function activeBidders(state) {
  const a = state.pendingAuction;
  if (!a) return [];
  return a.bidderOrder.filter((id) => !a.passed[id] && state.players[id]);
}

function refreshBidder(state) {
  const a = state.pendingAuction;
  if (!a) return null;
  const n = a.bidderOrder.length;
  for (let k = 0; k < n; k += 1) {
    const id = a.bidderOrder[a.cursor];
    if (id !== a.highBidderId && !a.passed[id] && state.players[id]) {
      a.bidderId = id;
      return state.players[id];
    }
    a.cursor = (a.cursor + 1) % n;
  }
  a.bidderId = null;
  return null;
}

function beginAuction(state, lander, cell) {
  const order = livingIds(state);
  const start = Math.max(0, order.indexOf(lander.id));
  const bidderOrder = [];
  for (let i = 1; i <= order.length; i += 1) bidderOrder.push(order[(start + i) % order.length]);
  state.pendingBuy = null;
  const startBid = state.roundLimit ? Math.ceil(cell.price / 20) * 10 : AUCTION_MIN;
  state.pendingAuction = {
    cellIndex: cell.index,
    startBid,
    highBid: 0,
    highBidderId: null,
    passed: {},
    bidderOrder,
    cursor: 0,
    bidderId: null,
  };
  state.phase = "AUCTION";
  const bidder = refreshBidder(state);
  pushLog(state, `「${cell.name}」进入拍卖，从 ¥${startBid} 起，每次至少加 ¥${AUCTION_STEP}`);
  if (bidder) pushLog(state, `等待 ${nm(bidder)} 出价或放弃`);
  armDeadline(state);
}

function finishAuction(state, sold) {
  const a = state.pendingAuction;
  if (!a) return;
  const cell = BOARD[a.cellIndex];
  if (sold && a.highBidderId && state.players[a.highBidderId]) {
    const buyer = state.players[a.highBidderId];
    giveDeed(state, buyer, cell);
    applyFirstBuy(state, buyer, a.highBid);
    pushLog(state, `${nm(buyer)}以 ¥${a.highBid} 拍下「${cell.name}」`);
  } else {
    if (a.highBidderId && a.highBid && state.players[a.highBidderId]) {
      state.players[a.highBidderId].cash += a.highBid;
    }
    pushLog(state, `「${cell.name}」无人成交，继续无主`);
  }
  state.pendingAuction = null;
  clearDeadline(state);
  settleMainPhase(state);
}

function auctionMaybeClose(state) {
  const a = state.pendingAuction;
  const active = activeBidders(state);
  if (a.highBidderId && active.length === 1 && active[0] === a.highBidderId) {
    finishAuction(state, true);
    return true;
  }
  if (active.length === 0) {
    finishAuction(state, false);
    return true;
  }
  return false;
}

function doAuctionBid(state, player, amount) {
  const a = state.pendingAuction;
  if (!a || state.phase !== "AUCTION") return { ok: false, error: "当前没有拍卖" };
  if (a.bidderId !== player.id) return { ok: false, error: "还没轮到你出价" };
  if (a.highBidderId === player.id) return { ok: false, error: "你已是最高出价" };
  const bid = Number(amount);
  if (!Number.isSafeInteger(bid)) return { ok: false, error: "请输入整数出价" };
  const min = a.highBid > 0 ? a.highBid + AUCTION_STEP : a.startBid;
  if (bid < min) return { ok: false, error: `至少出价 ¥${min}` };
  if (player.cash < bid) return { ok: false, error: "现金不足，可以先变卖或抵押" };

  if (a.highBidderId && a.highBidderId !== player.id && state.players[a.highBidderId]) {
    state.players[a.highBidderId].cash += a.highBid;
  }
  player.cash -= bid;
  a.highBid = bid;
  a.highBidderId = player.id;
  pushLog(state, `${nm(player)}出价 ¥${bid}`);
  if (!auctionMaybeClose(state)) {
    a.cursor = (a.cursor + 1) % a.bidderOrder.length;
    const next = refreshBidder(state);
    if (next) pushLog(state, `等待 ${nm(next)} 出价或放弃`);
    armDeadline(state);
  }
  return { ok: true };
}

function doAuctionPass(state, player) {
  const a = state.pendingAuction;
  if (!a || state.phase !== "AUCTION") return { ok: false, error: "当前没有拍卖" };
  if (a.bidderId !== player.id) return { ok: false, error: "还没轮到你" };
  if (a.highBidderId === player.id) return { ok: false, error: "你已是最高出价，请等待其他人" };
  a.passed[player.id] = true;
  pushLog(state, `${nm(player)}放弃这次拍卖`);
  if (!auctionMaybeClose(state)) {
    a.cursor = (a.cursor + 1) % a.bidderOrder.length;
    const next = refreshBidder(state);
    if (next) pushLog(state, `等待 ${nm(next)} 出价或放弃`);
    armDeadline(state);
  }
  return { ok: true };
}

function pickHex(list) {
  if (!list.length) return null;
  return list[Math.floor(Math.random() * list.length)];
}

function hexCount(player) {
  return (player?.pickedHexIds || []).length;
}

function rollOffers(player) {
  const picked = new Set(player.pickedHexIds || []);
  const used = new Set();
  const take = (list) => {
    const pool = list.filter((h) => !picked.has(h.id) && !used.has(h.id));
    const hex = pickHex(pool);
    if (hex) used.add(hex.id);
    return hex;
  };
  const chosen = [];
  const short = take(HEXES.filter((h) => h.tier === "short"));
  const long = take(HEXES.filter((h) => h.tier === "long"));
  const perm = take(HEXES.filter((h) => h.tier === "permanent"));
  [short, long, perm].forEach((h) => {
    if (h) chosen.push(h);
  });
  const rest = HEXES.filter((h) => !picked.has(h.id) && !used.has(h.id));
  while (chosen.length < 3 && rest.length) {
    const hex = take(rest);
    if (!hex) break;
    chosen.push(hex);
    const idx = rest.findIndex((h) => h.id === hex.id);
    if (idx >= 0) rest.splice(idx, 1);
  }
  return chosen.map((h) => ({ id: h.id, tier: h.tier, name: h.name, desc: h.desc }));
}

function applyHex(state, player, hexId) {
  const hex = HEXES.find((h) => h.id === hexId);
  if (!hex) return false;
  player.pickedHexIds = player.pickedHexIds || [];
  if (player.pickedHexIds.length >= HEX_LIMIT) {
    pushLog(state, `${nm(player)}的增益已经有 3 个，不能再选`);
    return false;
  }
  if (player.pickedHexIds.includes(hex.id)) {
    pushLog(state, `${nm(player)}选过「${hex.name}」，不能再选`);
    return false;
  }
  player.pickedHexIds.push(hex.id);
  if (typeof hex.grant === "function") {
    hex.grant(state, player);
    return true;
  }
  const e = hex.effect || {};
  player.effects = player.effects || [];
  player.effects.push({
    uid: `${hex.id}-${state.logSeq}`,
    hexId: hex.id,
    name: hex.name,
    desc: hex.desc,
    tier: hex.tier,
    hook: e.hook,
    until: e.until,
    charges: e.charges || 0,
    amount: e.amount || 0,
    pct: e.pct || 0,
    cap: e.cap || 0,
    mult: e.mult || 0,
  });
  pushLog(state, `${nm(player)}选择了「${hex.name}」：${hex.desc}`);
  return true;
}

function openHex(state) {
  const gap = state.roundLimit ? hexGap(state.roundLimit) : 7 + Math.floor(Math.random() * 3);
  state.nextHexAt = state.round + gap;
  const queue = livingIds(state).filter((id) => hexCount(state.players[id]) < HEX_LIMIT);
  if (!queue.length) {
    pushLog(state, `第 ${state.round} 轮结束，所有人的增益都已满 3 个`);
    state.pendingHex = null;
    clearDeadline(state);
    advanceTurn(state);
    return;
  }
  // 追赶补给只增加选路机会，不增发现金或改骰子。
  const rows = standings(state);
  for (const row of rows) {
    if (!row.out && rows[0].net - row.net >= 400) grantTicket(state, state.players[row.id]);
  }
  state.pendingHex = { queue, cursor: 0, offers: [], pickerId: null };
  state.phase = "HEX_PICK";
  pushLog(state, `第 ${state.round} 轮增益开启，每人三选一`);
  presentHex(state);
}

function presentHex(state) {
  const pending = state.pendingHex;
  if (!pending) return;
  while (pending.cursor < pending.queue.length) {
    const id = pending.queue[pending.cursor];
    const p = state.players[id];
    if (p && !p.bankrupt && hexCount(p) < HEX_LIMIT) break;
    pending.cursor += 1;
  }
  if (pending.cursor >= pending.queue.length) {
    state.pendingHex = null;
    clearDeadline(state);
    advanceTurn(state);
    return;
  }
  const id = pending.queue[pending.cursor];
  const player = state.players[id];
  pending.pickerId = id;
  pending.offers = rollOffers(player);
  state.phase = "HEX_PICK";
  pushLog(state, `轮到 ${nm(player)} 三选一`);
  armDeadline(state);
}

function doHexPick(state, player, hexId) {
  const pending = state.pendingHex;
  if (!pending || state.phase !== "HEX_PICK") return { ok: false, error: "当前不用选择增益" };
  if (pending.pickerId !== player.id) return { ok: false, error: "还没轮到你选" };
  if (!pending.offers.some((o) => o.id === hexId)) return { ok: false, error: "没有这个选项" };
  applyHex(state, player, hexId);
  pending.cursor += 1;
  if (pending.cursor >= pending.queue.length) {
    state.pendingHex = null;
    clearDeadline(state);
    advanceTurn(state);
    return { ok: true };
  }
  presentHex(state);
  return { ok: true };
}

function grantInvest(state, player) {
  if (!player || state.policy?.id !== "invest" || player.investGranted) return;
  player.investGranted = true;
  player.cash += 300;
  pushLog(state, `${nm(player)}获得本局政策「招商引资」¥300`);
}

function openGlobalPolicy(state) {
  const policy = POLICIES[Math.floor(Math.random() * POLICIES.length)];
  state.policy = { id: policy.id, name: policy.name, desc: policy.desc };
  pushLog(state, `本局政策「${policy.name}」：${policy.desc}`);
  if (policy.id === "invest") {
    Object.values(state.players).forEach((p) => grantInvest(state, p));
  }
  const current = currentPlayer(state);
  state.phase = "WAITING_ROLL";
  state.turn = current ? current.color : null;
  if (current) pushLog(state, `轮到 ${nm(current)}`);
}

function findMeetups(state) {
  const map = new Map();
  livingIds(state).forEach((id) => {
    const p = state.players[id];
    const cell = BOARD[p.position];
    if (!cell || !["property", "railroad", "utility"].includes(cell.type)) return;
    if (!map.has(p.position)) map.set(p.position, []);
    map.get(p.position).push(id);
  });
  return [...map.entries()]
    .filter(([, ids]) => ids.length >= 2)
    .map(([cellIndex, playerIds]) => ({ cellIndex, playerIds }));
}

function openInteract(state, groups) {
  state.pendingInteract = {
    groups,
    index: 0,
    stage: "vote",
    votes: {},
    stakes: {},
    plays: {},
    mode: null,
    stake: 0,
    cap: 0,
    tieCount: 0,
    reveal: null,
  };
  state.phase = "INTERACT_VOTE";
  const g = groups[0];
  pushLog(state, `「${BOARD[g.cellIndex].name}」上停了 ${g.playerIds.length} 人，可以发起互动`);
  armDeadline(state);
}

function currentGroup(state) {
  const p = state.pendingInteract;
  if (!p) return null;
  return p.groups[p.index] || null;
}

function afterInteract(state) {
  state.pendingInteract = null;
  clearDeadline(state);
  if (state.roundLimit && state.round >= state.roundLimit) return finishMatch(state, "limit");
  if (state.round >= state.nextHexAt) {
    openHex(state);
    return;
  }
  advanceTurn(state);
}

function nextGroup(state) {
  const pending = state.pendingInteract;
  if (!pending) return;
  pending.index += 1;
  pending.votes = {};
  pending.stakes = {};
  pending.plays = {};
  pending.mode = null;
  pending.stake = 0;
  pending.reveal = null;
  pending.tieCount = 0;
  if (pending.index >= pending.groups.length) {
    afterInteract(state);
    return;
  }
  pending.stage = "vote";
  state.phase = "INTERACT_VOTE";
  const g = currentGroup(state);
  pushLog(state, `「${BOARD[g.cellIndex].name}」上也可以互动`);
  armDeadline(state);
}

function rpsBeats(a, b) {
  if (a === b) return 0;
  if (
    (a === "rock" && b === "scissors") ||
    (a === "scissors" && b === "paper") ||
    (a === "paper" && b === "rock")
  ) {
    return 1;
  }
  return -1;
}

const RPS_NAME = { rock: "石头", paper: "布", scissors: "剪刀" };

function payoutMeet(state, winnerId, loserIds) {
  const stake = state.pendingInteract.stake;
  const winner = state.players[winnerId];
  if (!winner) return;
  loserIds.forEach((id) => {
    const p = state.players[id];
    if (!p) return;
    const pay = Math.min(stake, p.cash);
    p.cash -= pay;
    winner.cash += pay;
  });
  pushLog(state, `${nm(winner)}赢下互动，从每人那里赢走 ¥${stake}`);
}

function playDice(state) {
  const pending = state.pendingInteract;
  const g = currentGroup(state);
  let contenders = g.playerIds.slice();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const rolls = {};
    contenders.forEach((id) => {
      rolls[id] = die() + die();
    });
    const text = contenders.map((id) => `${nm(state.players[id])} ${rolls[id]} 点`).join("，");
    const best = Math.max(...contenders.map((id) => rolls[id]));
    const tops = contenders.filter((id) => rolls[id] === best);
    pending.reveal = contenders.map((id) => ({ id, roll: rolls[id], color: state.players[id].color }));
    if (tops.length === 1) {
      pushLog(state, `${text}。${nm(state.players[tops[0]])}更大`);
      payoutMeet(state, tops[0], g.playerIds.filter((id) => id !== tops[0]));
      nextGroup(state);
      return;
    }
    pushLog(state, `${text}。平点，最高的几位再比一次`);
    contenders = tops;
  }
  pushLog(state, "多次平点，这场互动取消");
  nextGroup(state);
}

function resolveStake(state) {
  const pending = state.pendingInteract;
  const g = currentGroup(state);
  const cashes = g.playerIds.map((id) => state.players[id].cash);
  const cap = Math.floor(Math.min(...cashes) * MEET_CAP_RATIO);
  pending.cap = cap;
  if (cap < MEET_MIN_STAKE) {
    pushLog(state, "流动资金太少，互动取消");
    nextGroup(state);
    return;
  }
  const offers = g.playerIds.map((id) => {
    const pct = pending.stakes[id] || 0;
    const raw = Math.floor((state.players[id].cash * pct) / 100);
    return Math.min(raw, cap);
  });
  const stake = Math.min(...offers);
  if (stake < MEET_MIN_STAKE) {
    pushLog(state, "有人压得太少，互动取消");
    nextGroup(state);
    return;
  }
  pending.stake = stake;
  pending.stage = "play";
  pending.plays = {};
  state.phase = "INTERACT_PLAY";
  pushLog(state, `对等赌注 ¥${stake}，${pending.mode === "rps" ? "请出拳" : "开始比大小"}`);
  if (pending.mode === "dice") playDice(state);
  else armDeadline(state);
}

function resolveVote(state) {
  const pending = state.pendingInteract;
  const g = currentGroup(state);
  const votes = g.playerIds.map((id) => pending.votes[id]);
  if (votes.includes("none") || votes.some((v) => !v)) {
    pushLog(state, "有人选择不互动");
    nextGroup(state);
    return;
  }
  const rps = votes.filter((v) => v === "rps").length;
  const dice = votes.filter((v) => v === "dice").length;
  let mode = "dice";
  if (g.playerIds.length === 2 && rps > dice) mode = "rps";
  pending.mode = mode;
  pending.stage = "stake";
  pending.stakes = {};
  const cashes = g.playerIds.map((id) => state.players[id].cash);
  pending.cap = Math.floor(Math.min(...cashes) * MEET_CAP_RATIO);
  state.phase = "INTERACT_STAKE";
  if (pending.cap < MEET_MIN_STAKE) {
    pushLog(state, "流动资金太少，互动取消");
    nextGroup(state);
    return;
  }
  pushLog(
    state,
    `选了${mode === "dice" ? "比大小" : "猜拳"}。每人用自己现金的一个百分比下注，实际不超过 ¥${pending.cap}`,
  );
  armDeadline(state);
}

function doInteractVote(state, player, choice) {
  const pending = state.pendingInteract;
  const g = currentGroup(state);
  if (!pending || state.phase !== "INTERACT_VOTE" || !g) return { ok: false, error: "当前不用投票" };
  if (!g.playerIds.includes(player.id)) return { ok: false, error: "你不在这一格上" };
  if (pending.votes[player.id]) return { ok: false, error: "已投过票" };
  let pick = choice;
  if (!["none", "dice", "rps"].includes(pick)) return { ok: false, error: "无效选项" };
  if (g.playerIds.length >= 3 && pick === "rps") pick = "dice";
  pending.votes[player.id] = pick;
  if (pick === "none") {
    pushLog(state, `${nm(player)}选择不互动`);
    nextGroup(state);
    return { ok: true };
  }
  if (g.playerIds.every((id) => pending.votes[id])) resolveVote(state);
  return { ok: true };
}

function doInteractStake(state, player, percent) {
  const pending = state.pendingInteract;
  const g = currentGroup(state);
  if (!pending || state.phase !== "INTERACT_STAKE" || !g) return { ok: false, error: "当前不用下注" };
  if (!g.playerIds.includes(player.id)) return { ok: false, error: "你不在这一格上" };
  if (pending.stakes[player.id] !== undefined) return { ok: false, error: "已确认金额" };
  let pct = Math.floor(Number(percent));
  if (!Number.isFinite(pct)) pct = 0;
  pct = Math.max(0, Math.min(100, pct));
  pending.stakes[player.id] = pct;
  if (g.playerIds.every((id) => pending.stakes[id] !== undefined)) resolveStake(state);
  return { ok: true };
}

function doInteractRps(state, player, pick) {
  const pending = state.pendingInteract;
  const g = currentGroup(state);
  if (!pending || state.phase !== "INTERACT_PLAY" || pending.mode !== "rps" || !g) {
    return { ok: false, error: "当前不用出拳" };
  }
  if (!g.playerIds.includes(player.id)) return { ok: false, error: "你不在这一格上" };
  if (!["rock", "paper", "scissors"].includes(pick)) return { ok: false, error: "无效出拳" };
  if (pending.plays[player.id]) return { ok: false, error: "已出拳" };
  pending.plays[player.id] = pick;
  if (!g.playerIds.every((id) => pending.plays[id])) return { ok: true };
  const [a, b] = g.playerIds;
  const pa = pending.plays[a];
  const pb = pending.plays[b];
  pending.reveal = [
    { id: a, pick: pa },
    { id: b, pick: pb },
  ];
  const result = rpsBeats(pa, pb);
  pushLog(state, `${nm(state.players[a])}出${RPS_NAME[pa]}，${nm(state.players[b])}出${RPS_NAME[pb]}`);
  if (result === 0) {
    pending.tieCount = (pending.tieCount || 0) + 1;
    if (pending.tieCount >= 2) {
      pushLog(state, "再平，这场互动取消");
      nextGroup(state);
      return { ok: true };
    }
    pending.plays = {};
    pushLog(state, "平局，再出一次");
    armDeadline(state);
    return { ok: true };
  }
  const winner = result === 1 ? a : b;
  const loser = winner === a ? b : a;
  payoutMeet(state, winner, [loser]);
  nextGroup(state);
  return { ok: true };
}

function beginPlayerTurn(state) {
  const p = currentPlayer(state);
  state.turn = p ? p.color : null;
  state.dice = null;
  state.pendingBuy = null;
  state.pendingUpgrade = null;
  state.upgradeQueue = [];
  state.mustRollAgain = false;
  clearDeadline(state);
  if (!p) return;
  if (p.inCompany) {
    p.inCompany = false;
    p.companyShift = true;
    p.doublesStreak = 0;
    pushLog(state, `轮到 ${nm(p)}，公司加班，这一轮不能出门`);
    onTurnFinished(state);
    return;
  }
  p.doublesStreak = 0;
  state.phase = "WAITING_ROLL";
  pushLog(state, `轮到 ${nm(p)}`);
  armTurn(state);
}

function advanceTurn(state) {
  if (state.gameOver) return;
  if (state.order.length <= 1) return finishMatch(state, "bankrupt");
  state.currentIndex = (state.currentIndex + 1) % state.order.length;
  beginPlayerTurn(state);
}

function onTurnFinished(state) {
  const finished = currentPlayer(state);
  if (finished) {
    state.roundMark[finished.id] = true;
    finished.companyShift = false;
  }
  continueAfterTurn(state);
}

function continueAfterTurn(state, removed = false) {
  state.mustRollAgain = false;
  state.pendingBuy = null;
  state.pendingUpgrade = null;
  state.upgradeQueue = [];
  state.dice = null;
  clearDeadline(state);
  // 破产/退房时 splice 已经把游标挪到了下家，轮末结算后只交棒一次。
  if (removed) state.currentIndex = (state.currentIndex + state.order.length - 1) % state.order.length;
  state.turn = currentPlayer(state)?.color || null;

  const living = livingIds(state);
  const roundDone = living.length >= 2 && living.every((id) => state.roundMark[id]);
  if (roundDone) {
    state.round += 1;
    state.roundMark = {};
    pushLog(state, `第 ${state.round} 轮结束`);
    const groups = findMeetups(state);
    if (groups.length) {
      openInteract(state, groups);
      return;
    }
    return afterInteract(state);
  }
  advanceTurn(state);
}

function doRoll(state, player, bus = null) {
  if (!isMyTurn(state, player)) return { ok: false, error: "还没轮到你" };
  if (state.pendingBuy) return { ok: false, error: "请先决定是否购买，或放弃进入拍卖" };
  if (state.pendingUpgrade) return { ok: false, error: "请先决定是否升级这块地" };
  if (state.pendingAuction || state.phase === "AUCTION") return { ok: false, error: "请先完成拍卖" };
  if (state.phase === "HEX_PICK" || String(state.phase).startsWith("INTERACT")) {
    return { ok: false, error: "请先完成当前选择" };
  }
  if (player.inCompany) return { ok: false, error: "加班中，这一轮不能出门" };
  if (state.phase !== "WAITING_ROLL") return { ok: false, error: "当前不能掷骰" };
  if (bus) {
    if (!player.tickets || state.mustRollAgain) return { ok: false, error: "没有可用车票或处于双数加掷" };
    if (![1, 2, 3].includes(bus.steps)) return { ok: false, error: "环岛巴士只能前进 1 到 3 格" };
  }

  state.upgradeQueue = [];
  state.pendingUpgrade = null;
  player.trail = [];
  const seq = ++state.rollSeq;
  if (bus) {
    player.tickets--;
    player.doublesStreak = 0;
    state.dice = null;
    state.lastRoll = { seq, id: player.id, bus: true, steps: bus.steps };
    pushLog(state, `${nm(player)}乘环岛巴士，前进 ${bus.steps} 格`);
    // 巴士不消耗「顺风」也不触发双数，水电费按实际车程计算。
    return moveAndSettle(state, player, bus.steps, bus.steps, false);
  }
  const d1 = die();
  const d2 = die();
  const isDouble = d1 === d2;
  state.dice = [d1, d2];
  state.lastRoll = { seq, id: player.id, dice: state.dice, steps: d1 + d2 };
  pushLog(state, `${nm(player)}掷出 ${d1} + ${d2} = ${d1 + d2}${isDouble ? "，双数" : ""}`);

  if (isDouble) {
    player.doublesStreak = (player.doublesStreak || 0) + 1;
    if (player.doublesStreak >= 3) {
      player.doublesStreak = 0;
      state.mustRollAgain = false;
      state.lastRoll.steps = 0;
      sendToCompany(state, player, "连续三次双数");
      settleMainPhase(state);
      return { ok: true };
    }
  } else {
    player.doublesStreak = 0;
  }

  let steps = d1 + d2;
  const wind = findEffect(player, "rollBonus");
  if (wind) {
    steps += wind.amount || 0;
    takeEffect(player, "rollBonus");
    pushLog(state, `顺风，多走 ${wind.amount || 0} 步，共 ${steps} 步`);
  }
  state.lastRoll.steps = steps;
  return moveAndSettle(state, player, steps, d1 + d2, isDouble);
}

function moveAndSettle(state, player, steps, diceSum, isDouble) {
  moveSteps(state, player, steps);
  pushLog(state, `${nm(player)}停在「${BOARD[player.position].name}」`);
  resolveLanding(state, player, diceSum, 0);

  if (state.gameOver) {
    state.phase = "GAME_OVER";
    return { ok: true };
  }
  if (!state.players[player.id] || player.bankrupt || !isMyTurn(state, player)) return { ok: true };
  if (state.phase === "AUCTION") return { ok: true };

  if (player.inCompany) {
    player.doublesStreak = 0;
    state.mustRollAgain = false;
    settleMainPhase(state);
    return { ok: true };
  }

  state.mustRollAgain = isDouble;
  if (state.pendingBuy) {
    state.phase = "DECIDING";
    return { ok: true };
  }
  settleMainPhase(state);
  if (!state.mustRollAgain && !state.pendingUpgrade && state.phase === "DECIDING") {
    pushLog(state, "本回合可以结束");
  }
  return { ok: true };
}

function doBuy(state, player) {
  if (!isMyTurn(state, player)) return { ok: false, error: "还没轮到你" };
  if (!state.pendingBuy) return { ok: false, error: "当前没有可购买的地产" };
  const cell = BOARD[state.pendingBuy.cellIndex];
  const quote = quoteBuy(player, cell);
  if (player.cash < quote.pay) return { ok: false, error: "现金不足。可以先变卖或抵押，也可以放弃进入拍卖" };
  player.cash -= quote.pay;
  if (quote.off) takeEffect(player, "buyCut");
  giveDeed(state, player, cell);
  applyFirstBuy(state, player, quote.pay);
  pushLog(
    state,
    quote.off
      ? `${nm(player)}砍价后以 ¥${quote.pay} 买下「${cell.name}」（少付 ¥${quote.off}）`
      : `${nm(player)}以 ¥${quote.pay} 买下「${cell.name}」`,
  );
  state.pendingBuy = null;
  settleMainPhase(state);
  return { ok: true };
}

function doDeclineBuy(state, player) {
  if (!isMyTurn(state, player)) return { ok: false, error: "还没轮到你" };
  if (!state.pendingBuy) return { ok: false, error: "当前没有可购买的地产" };
  const cell = BOARD[state.pendingBuy.cellIndex];
  pushLog(state, `${nm(player)}放弃按标价购买「${cell.name}」`);
  beginAuction(state, player, cell);
  return { ok: true };
}

function doEndTurn(state, player) {
  if (!isMyTurn(state, player)) return { ok: false, error: "还没轮到你" };
  if (state.mustRollAgain) return { ok: false, error: "掷出双数，请再掷一次" };
  if (state.phase === "WAITING_ROLL") return { ok: false, error: "请先掷骰子" };
  if (state.pendingBuy) return { ok: false, error: "请先决定是否购买，或放弃进入拍卖" };
  if (state.pendingUpgrade) return { ok: false, error: "请先决定是否升级这块地" };
  if (state.phase !== "DECIDING") return { ok: false, error: "当前不能结束回合" };
  onTurnFinished(state);
  return { ok: true };
}

function assetError(state, player, { build } = {}) {
  if (state.gameOver) return "本局已结束";
  if (state.phase === "HEX_PICK" || String(state.phase).startsWith("INTERACT")) {
    return "请先完成当前选择";
  }
  if (state.phase === "AUCTION") {
    if (build) return "拍卖时不能盖房";
    return null;
  }
  if (!isMyTurn(state, player)) return "只能在自己回合操作";
  if (state.phase !== "WAITING_ROLL" && state.phase !== "DECIDING") return "当前不能操作";
  if (build && state.pendingBuy) return "请先决定是否购买这块地";
  return null;
}

function doDeclineUpgrade(state, player, all = false) {
  if (!isMyTurn(state, player)) return { ok: false, error: "还没轮到你" };
  if (!state.pendingUpgrade) return { ok: false, error: "当前没有可升级的地块" };
  const cell = BOARD[state.pendingUpgrade.cellIndex];
  if (all) state.upgradeQueue = [];
  pushLog(state, all ? `${nm(player)}跳过本次剩余升级` : `${nm(player)}这次先不升级「${cell?.name || "地产"}」`);
  state.pendingUpgrade = null;
  settleMainPhase(state);
  return { ok: true };
}

function doBuild(state, player, cellIndex) {
  const err = assetError(state, player, { build: true });
  if (err) return { ok: false, error: err };
  const info = state.properties[cellIndex];
  const cell = BOARD[cellIndex];
  if (!state.pendingUpgrade || state.pendingUpgrade.cellIndex !== cellIndex) {
    return { ok: false, error: "只能升级这一次经过的地块" };
  }
  if (!cell || cell.type !== "property") return { ok: false, error: "该地块不能盖房" };
  if (!info || info.ownerId !== player.id) return { ok: false, error: "这不是你的地产" };
  if (info.mortgaged) return { ok: false, error: "这块地在抵押，不能升级" };
  if (info.houses >= MAX_HOUSES) return { ok: false, error: "已经建到旅馆，无法再加盖" };

  const cost = quoteBuild(state, player, cell);
  if (player.cash < cost) return { ok: false, error: "现金不足" };
  player.cash -= cost;
  if (findEffect(player, "buildHalf")) takeEffect(player, "buildHalf");
  info.houses += 1;
  state.pendingUpgrade = null;
  pushLog(
    state,
    `${nm(player)}在「${cell.name}」${info.houses === MAX_HOUSES ? "建起旅馆" : `盖起第 ${info.houses} 栋房屋`}，花费 ¥${cost}`,
  );
  settleMainPhase(state);
  return { ok: true };
}

function doSellHouse(state, player, cellIndex) {
  const err = assetError(state, player);
  if (err) return { ok: false, error: err };
  const info = state.properties[cellIndex];
  const cell = BOARD[cellIndex];
  if (!info || info.ownerId !== player.id) return { ok: false, error: "这不是你的地产" };
  if (!cell || cell.type !== "property" || info.houses <= 0) return { ok: false, error: "没有可变卖的房屋" };

  const owned = groupCells(cell.group).filter((c) => state.properties[c.index]?.ownerId === player.id);
  const maxHouses = owned.length ? Math.max(...owned.map((c) => state.properties[c.index]?.houses || 0)) : 0;
  if (info.houses < maxHouses) return { ok: false, error: "同组地产必须均匀变卖" };

  const back = Math.floor(cell.houseCost / 2);
  info.houses -= 1;
  player.cash += back;
  pushLog(state, `${nm(player)}变卖「${cell.name}」房屋，回收 ¥${back}`);
  return { ok: true };
}

function doMortgage(state, player, cellIndex) {
  const err = assetError(state, player);
  if (err) return { ok: false, error: err };
  const info = state.properties[cellIndex];
  const cell = BOARD[cellIndex];
  if (!info || info.ownerId !== player.id) return { ok: false, error: "这不是你的地产" };
  if (info.mortgaged) return { ok: false, error: "该地产已抵押" };
  if (info.houses > 0) return { ok: false, error: "请先变卖房屋再抵押" };
  if (cell.type === "property" && ownerHasHousesInGroup(state, player.id, cell.group)) {
    return { ok: false, error: "请先卖光同组房屋再抵押" };
  }
  const value = mortgageValue(state, cell);
  info.mortgaged = true;
  player.cash += value;
  pushLog(state, `${nm(player)}抵押「${cell.name}」，获得 ¥${value}`);
  if (state.pendingUpgrade?.cellIndex === cell.index) {
    state.pendingUpgrade = null;
    settleMainPhase(state);
  }
  return { ok: true };
}

function doUnmortgage(state, player, cellIndex) {
  const err = assetError(state, player);
  if (err) return { ok: false, error: err };
  const info = state.properties[cellIndex];
  const cell = BOARD[cellIndex];
  if (!info || info.ownerId !== player.id) return { ok: false, error: "这不是你的地产" };
  if (!info.mortgaged) return { ok: false, error: "该地产未抵押" };
  const cost = unmortgageCost(state, cell);
  if (player.cash < cost) return { ok: false, error: `赎回需要 ¥${cost}，现金不足` };
  player.cash -= cost;
  info.mortgaged = false;
  pushLog(state, `${nm(player)}赎回「${cell.name}」，支付 ¥${cost}`);
  return { ok: true };
}

function publicState(state) {
  const { decks, pendingInteract, properties, ...view } = state;
  const submitted = (values) => Object.fromEntries(Object.keys(values || {}).map((id) => [id, true]));
  view.pendingInteract = pendingInteract && {
    ...pendingInteract,
    votes: submitted(pendingInteract.votes),
    stakes: submitted(pendingInteract.stakes),
    plays: submitted(pendingInteract.plays),
  };
  view.serverTime = Date.now();
  view.standings = state.result?.rows || standings(state);
  if (state.pendingBuy) {
    // 用只读试算地契复用实际租金计算，涵盖凑齐同色、码头加成和水电倍率。
    const buy = state.pendingBuy;
    const buyer = currentPlayer(state);
    const cell = BOARD[buy.cellIndex];
    const prospect = { cellIndex: cell.index, ownerId: buyer.id, houses: 0, mortgaged: false };
    const after = { ...state, properties: { ...properties, [cell.index]: prospect } };
    const completes = !!cell.group && groupAllOwned(after, buyer.id, cell.group);
    view.pendingBuy = {
      ...buy,
      rent: quotedRent(after, cell, buyer, 1),
      build: quoteBuild(state, buyer, cell),
      refund: firstBuyRefund(state, buyer, buy.pay),
      completes,
      bonus: completes ? lineBonus(buyer, cell.group) : 0,
    };
  }
  view.properties = {};
  for (const info of Object.values(properties)) {
    const owner = state.players[info.ownerId];
    if (!owner) continue;
    const cell = BOARD[info.cellIndex];
    view.properties[cell.index] = {
      ...info,
      rent: quotedRent(state, cell, owner, 1), // 水电给出点数倍率
      build: quoteBuild(state, owner, cell),
      mortgage: mortgageValue(state, cell),
      redeem: unmortgageCost(state, cell),
    };
  }
  return view;
}

function applyMonopolyAction(room, clientId, data) {
  const state = room.gameState;
  if (!state || state.gameType !== "monopoly") return { ok: false, error: "房间类型不匹配" };
  const player = state.players[clientId];
  if (!player) return { ok: false, error: "你不在本局中" };
  if (state.gameOver) return { ok: false, error: "本局已结束" };
  if (player.bankrupt) return { ok: false, error: "已出局，等待本局结束" };
  if (data.action === "fill_bots") {
    if (room.clients.values().next().value !== clientId) return { ok: false, error: "仅房主可以邀请电脑" };
    if (!fillMonopolyBots(room)) return { ok: false, error: "首步之前且有空位才能邀请电脑" };
    return { ok: true, payload: makeMonopolyBroadcastPayload(room) };
  }
  if (!state.gameStarted) return { ok: false, error: "人数不足 2 人，等待其他玩家加入" };

  const action = data.action;
  if (data.decision != null && data.decision !== state.decision) {
    return { ok: false, error: "这个选择已结束，按桌面最新提示操作" };
  }
  const phase = state.phase;
  const pending = state.pendingUpgrade;
  const group = state.pendingInteract?.index;
  const tie = state.pendingInteract?.tieCount;
  let result;
  switch (action) {
    case "roll":
      result = doRoll(state, player);
      break;
    case "bus":
      result = doRoll(state, player, { steps: data.steps });
      break;
    case "buy":
      result = doBuy(state, player);
      break;
    case "decline_buy":
      result = doDeclineBuy(state, player);
      break;
    case "end_turn":
      result = doEndTurn(state, player);
      break;
    case "build":
      result = doBuild(state, player, data.cellIndex);
      break;
    case "sell_house":
      result = doSellHouse(state, player, data.cellIndex);
      break;
    case "mortgage":
      result = doMortgage(state, player, data.cellIndex);
      break;
    case "unmortgage":
      result = doUnmortgage(state, player, data.cellIndex);
      break;
    case "auction_bid":
      result = doAuctionBid(state, player, data.amount);
      break;
    case "auction_pass":
      result = doAuctionPass(state, player);
      break;
    case "hex_pick":
      result = doHexPick(state, player, data.hexId);
      break;
    case "decline_upgrade":
      result = doDeclineUpgrade(state, player, data.all === true);
      break;
    case "interact_vote":
      result = doInteractVote(state, player, data.choice);
      break;
    case "interact_stake":
      result = doInteractStake(state, player, data.percent);
      break;
    case "interact_rps":
      result = doInteractRps(state, player, data.pick);
      break;
    default:
      return { ok: false, error: "未知操作" };
  }
  if (!result.ok) return result;
  const sameVote = phase.startsWith("INTERACT") && phase === state.phase &&
    group === state.pendingInteract?.index && tie === state.pendingInteract?.tieCount;
  const financing = ["mortgage", "unmortgage", "sell_house"].includes(action) &&
    pending === state.pendingUpgrade && phase === state.phase;
  if (!sameVote && !financing) {
    state.decision++;
    armTurn(state);
  }
  return { ok: true, payload: makeMonopolyBroadcastPayload(room) };
}

function expireMonopolyDeadline(room) {
  const state = room.gameState;
  if (!state || state.gameType !== "monopoly" || state.gameOver || !state.gameStarted) return null;
  if (!state.deadlineAt || Date.now() + 30 < state.deadlineAt) return null;
  state.deadlineAt = null;

  if (state.phase === "WAITING_ROLL" || state.phase === "DECIDING") {
    const p = currentPlayer(state);
    const [action, note] = state.phase === "WAITING_ROLL" ? ["roll", "自动掷骰"] :
      state.pendingBuy ? ["decline_buy", "转入拍卖"] :
      state.pendingUpgrade ? ["decline_upgrade", "跳过升级"] : ["end_turn", "结束回合"];
    pushLog(state, `${nm(p)}超时，${note}`);
    return applyMonopolyAction(room, p.id, { action, all: true });
  }

  if (state.phase === "AUCTION" && state.pendingAuction) {
    const auction = state.pendingAuction;
    const bidder = state.players[auction.bidderId];
    if (!bidder) finishAuction(state, Boolean(auction.highBidderId));
    else if (auction.highBidderId === bidder.id) {
      const others = activeBidders(state).filter((id) => id !== bidder.id);
      if (!others.length) finishAuction(state, true);
      else {
        pushLog(state, `${nm(bidder)}超时，出价仍然有效`);
        auction.cursor = (auction.cursor + 1) % auction.bidderOrder.length;
        const next = refreshBidder(state);
        if (next) pushLog(state, `等待 ${nm(next)} 出价或放弃`);
        armDeadline(state);
      }
    } else {
      pushLog(state, `${nm(bidder)}超时，视为放弃拍卖`);
      doAuctionPass(state, bidder);
    }
  } else if (state.phase === "HEX_PICK" && state.pendingHex?.offers?.length) {
    const picker = state.players[state.pendingHex.pickerId];
    const offer = state.pendingHex.offers[0];
    if (picker && offer) {
      pushLog(state, `${nm(picker)}超时，自动选择「${offer.name}」`);
      doHexPick(state, picker, offer.id);
    }
  } else if (state.phase === "INTERACT_VOTE" && state.pendingInteract) {
    const g = currentGroup(state);
    if (g) {
      g.playerIds.forEach((id) => {
        if (!state.pendingInteract.votes[id]) state.pendingInteract.votes[id] = "none";
      });
      pushLog(state, "有人超时，这场互动取消");
      resolveVote(state);
    }
  } else if (state.phase === "INTERACT_STAKE" && state.pendingInteract) {
    const g = currentGroup(state);
    if (g) {
      g.playerIds.forEach((id) => {
        if (state.pendingInteract.stakes[id] === undefined) state.pendingInteract.stakes[id] = 0;
      });
      pushLog(state, "有人超时，视为不下注");
      resolveStake(state);
    }
  } else if (state.phase === "INTERACT_PLAY" && state.pendingInteract) {
    pushLog(state, "出拳超时，这场互动取消");
    nextGroup(state);
  }

  state.decision++;
  armTurn(state);
  return { ok: true, payload: makeMonopolyBroadcastPayload(room) };
}

function makeMonopolyBroadcastPayload(room) {
  return {
    type: "monopoly_state",
    gameType: "monopoly",
    state: { ...publicState(room.gameState), hostId: room.clients?.values().next().value },
    message: room.gameState.lastAction,
  };
}

module.exports = {
  BOARD,
  GROUP_HEX,
  HEXES,
  createMonopolyState,
  ensureMonopolyPlayer,
  fillMonopolyBots,
  cleanupMonopolyPlayer,
  resetMonopolyState,
  applyMonopolyAction,
  expireMonopolyDeadline,
  makeMonopolyBroadcastPayload,
};
