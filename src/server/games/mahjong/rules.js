const path = require("path");
const catalog = require(path.join(__dirname, "../../../../public/data/mahjong-rules.json"));

function choiceLabel(spec, value) {
  const found = (spec.choices || []).find((c) => String(c.value) === String(value));
  return found ? found.label : String(value);
}

function coerce(spec, raw) {
  if (spec.type === "bool") return raw === true || raw === "true" || raw === 1 || raw === "1";
  if (spec.type === "select") {
    const ok = (spec.choices || []).some((c) => String(c.value) === String(raw));
    if (!ok) return spec.default;
    const sample = spec.choices[0].value;
    return typeof sample === "number" ? Number(raw) : String(raw);
  }
  return spec.default;
}

function resolveRules(input = {}) {
  const id = catalog.variants[input.variant] ? input.variant : "quanzhou";
  const v = catalog.variants[id];
  const opt = {};
  for (const spec of v.options || []) {
    const has = input.options && Object.prototype.hasOwnProperty.call(input.options, spec.key);
    opt[spec.key] = has ? coerce(spec, input.options[spec.key]) : spec.default;
  }
  const hands = [4, 8, 16].includes(Number(input.hands)) ? Number(input.hands) : 8;
  const renchanCounts = !(input.renchanCounts === false || input.renchanCounts === "false");
  let canChow = false;
  if (v.chow === "yes") canChow = true;
  else if (v.chow === "option") canChow = opt.canChow !== false;
  const rules = {
    id,
    name: v.name,
    note: v.note,
    engine: v.engine,
    hand: v.hand,
    sets: v.sets,
    tiles: v.tiles,
    dir: v.dir || 1,
    reserve: v.reserve || 0,
    jin: !!v.jin,
    flowers: !!v.flowers,
    baiReplace: !!v.baiReplace,
    baiJinFlip: !!v.baiJinFlip,
    qiangjin: !!v.qiangjin,
    dingque: !!v.dingque,
    dealer: v.dealer || "stay",
    round: v.round || "hands",
    canChow,
    aka: v.engine === "riichi" && opt.aka !== false,
    multiRon: v.engine === "riichi" || v.engine === "xueliu",
    opt,
    optionSpecs: v.options || [],
    hands,
    renchanCounts,
  };
  rules.settingLines = describe(rules);
  return rules;
}

function describe(rules) {
  const lines = [];
  if (rules.round === "riichi") {
    lines.push(rules.opt.match === "east" ? "东风战" : "半庄（东南）");
  } else {
    lines.push(`打满 ${rules.hands} 局`);
    lines.push(rules.renchanCounts ? "连庄也算一局" : "连庄不占局数");
  }
  for (const spec of rules.optionSpecs) {
    if (rules.round === "riichi" && spec.key === "match") continue;
    const val = rules.opt[spec.key];
    if (spec.type === "bool") lines.push(`${spec.label}：${val ? "开" : "关"}`);
    else lines.push(`${spec.label}：${choiceLabel(spec, val)}`);
  }
  return lines;
}

function listVariants() {
  return Object.entries(catalog.variants).map(([id, v]) => ({
    id,
    name: v.name,
    note: v.note,
    round: v.round || "hands",
    options: v.options || [],
  }));
}

module.exports = { resolveRules, listVariants, catalog };
