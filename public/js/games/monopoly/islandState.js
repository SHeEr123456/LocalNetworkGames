const money = new Intl.NumberFormat("zh-CN");
export const yuan = (n) => `¥${money.format(n)}`;
export const escape = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const short = {
  4: "所得税", 5: "轮渡", 10: "公司", 11: "厦大", 12: "电网", 14: "白城", 15: "邮轮", 16: "集美",
  20: "停车场", 21: "胡里山", 25: "五通港", 26: "方特", 27: "马戏城", 28: "水务", 29: "科技馆",
  30: "去加班", 34: "灯塔", 35: "嵩屿港", 37: "会展", 39: "双子塔",
};
export const stopName = (cell) => short[cell.index] || cell.name;
export const fullName = (cell) => cell.index === 10 ? "公司" : cell.name;
export const tierName = { short: "短效", long: "本圈", permanent: "永久" };
export const lineName = (cell) => cell.groupName || (cell.type === "railroad" ? "码头" : "公用事业");
export const lineOf = (s, cell) => s.board.filter((c) => cell.group ? c.group === cell.group : c.type === cell.type);
export const tax = (s, cell) => s.policy?.id === "welfare" ? cell.amount / 2 : cell.amount;
export const rent = (cell, value) => cell.type === "utility" && value ? `点数 ×${value}` : yuan(value);
export const modeName = (s) => ({ 12: "快局", 24: "标准赛", 0: "经典赛" })[s.roundLimit];
export const tint = (cell) => ({
  go: "#ffcc6c", parking: "#73dcb8", jail: "#dab4ff", gotojail: "#ff9276",
  chance: "#ffcd70", chest: "#c6a4ff", railroad: "#85d2e5", utility: "#7bdac7", tax: "#edac83",
  brown: "#e2a070", lightblue: "#86daf3", pink: "#ed92bf", orange: "#ffad5d",
  red: "#f87968", yellow: "#f6cc5b", green: "#56d4a3", darkblue: "#779cfa",
})[cell.group || cell.type] || cell.groupHex;

export function roundNumber(s) {
  // 互动和增益发生在轮末，尚未交给下一轮的首家。
  const finished = s.pendingHex || s.pendingInteract || s.result?.reason === "limit";
  return Math.max(1, Math.min(s.round + (finished ? 0 : 1), s.roundLimit || Infinity));
}

export function meetup(s) {
  const m = s.pendingInteract;
  if (!m) return null;
  const group = m.groups[m.index];
  const replies = { vote: m.votes, stake: m.stakes, play: m.plays }[m.stage];
  const waiting = group.playerIds.filter((id) => replies[id] == null);
  return { ...group, waiting };
}

// 拍卖、增益和多人表态的行动方不一定是掷骰的人。
export function actors(s) {
  if (s.gameOver || !s.gameStarted) return [];
  if (s.pendingInteract) return meetup(s).waiting;
  return [s.pendingAuction?.bidderId || s.pendingHex?.pickerId || s.order[s.currentIndex]];
}

export function focusIndex(s) {
  return s.pendingBuy?.cellIndex ?? s.pendingUpgrade?.cellIndex ?? s.pendingAuction?.cellIndex ??
    meetup(s)?.cellIndex ?? s.players[s.order[s.currentIndex]]?.position ?? 0;
}

export const hasSpace = (s) => !s.gameOver && (!s.rollSeq || !s.gameStarted) && Object.keys(s.players).length < s.maxPlayers;
export const canBus = (s, me) => s.phase === "WAITING_ROLL" && actors(s).includes(me.id) && !s.mustRollAgain && me.tickets > 0;

export function routeHint(s, me, steps) {
  const cell = s.board[(me.position + steps) % s.board.length];
  const info = s.properties[cell.index];
  const has = (hook) => me.effects.some((e) => e.hook === hook && (e.until !== "go" || cell.index > me.position));
  if (info) {
    if (info.mortgaged) return "抵押免租";
    if (info.ownerId === me.id) return cell.houseCost && info.houses < 5 ? "可以升级" : "自有";
    if (has("waiveRent")) return "免租一次";
    return `付租 ${yuan(info.rent * (cell.type === "utility" ? steps : 1))}`;
  }
  if (cell.price) return `地价 ${yuan(cell.price)}`;
  return ({
    go: "领薪补票", parking: "补一张票", chance: "抽机会卡", chest: "抽命运卡",
    jail: me.cash < 200 ? "补贴 ¥30" : "安全路过",
    gotojail: has("sendCompany") ? "免加班" : "停一轮",
    tax: has("waiveTax") ? "免税一次" : `缴税 ${yuan(tax(s, cell))}`,
  })[cell.type];
}
