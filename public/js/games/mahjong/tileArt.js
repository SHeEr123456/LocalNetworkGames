/**
 * 矢量麻将牌面和桌上互动的小图。
 * 牌是奶油色底上的传统花色，不靠照片。
 */

const NS = "http://www.w3.org/2000/svg";
const INK = "#1c1915";
const RED = "#c2413a";
const GREEN = "#2a7a45";
const BLUE = "#2d6d98";
const NUM = "一二三四五六七八九";

function svg(w, h) {
  const node = document.createElementNS(NS, "svg");
  node.setAttribute("viewBox", `0 0 ${w} ${h}`);
  node.setAttribute("aria-hidden", "true");
  return node;
}

function shape(name, attrs) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function glyph(root, text, x, y, size, fill) {
  const node = shape("text", {
    x,
    y,
    fill,
    "font-size": size,
    "font-family": "KaiTi, STKaiti, SimSun, serif",
    "font-weight": "700",
    "text-anchor": "middle",
    "dominant-baseline": "middle",
  });
  node.textContent = text;
  root.append(node);
}

function dots(root, points, color, radius) {
  for (const [x, y] of points) {
    root.append(shape("circle", { cx: x, cy: y, r: radius, fill: color }));
  }
}

function pinLayout(rank) {
  const col = [10, 20];
  const mid = 15;
  if (rank === 0) return { points: [[mid, 20]], r: 5.2, color: BLUE };
  if (rank === 1) return { points: [[mid, 13], [mid, 25]], r: 3.1, color: GREEN };
  if (rank === 2) return { points: [[mid, 11], [mid, 19], [mid, 27]], r: 2.6, color: BLUE };
  if (rank === 3) return { points: [[col[0], 14], [col[1], 14], [col[0], 24], [col[1], 24]], r: 2.5, color: GREEN };
  if (rank === 4) {
    return {
      points: [[col[0], 12], [col[1], 12], [mid, 19], [col[0], 26], [col[1], 26]],
      r: 2.4,
      color: BLUE,
      redAt: 2,
    };
  }
  if (rank === 5) {
    return {
      points: [[col[0], 11], [col[1], 11], [col[0], 19], [col[1], 19], [col[0], 27], [col[1], 27]],
      r: 2.3,
      color: GREEN,
    };
  }
  if (rank === 6) {
    return {
      points: [[col[0], 11], [col[1], 11], [col[0], 18], [mid, 18], [col[1], 18], [col[0], 25], [col[1], 25]],
      r: 2.1,
      color: BLUE,
      redAt: 3,
    };
  }
  if (rank === 7) {
    return {
      points: [[col[0], 10], [col[1], 10], [col[0], 16], [col[1], 16], [col[0], 22], [col[1], 22], [col[0], 28], [col[1], 28]],
      r: 1.9,
      color: GREEN,
    };
  }
  return {
    points: [[9, 12], [15, 12], [21, 12], [9, 19], [15, 19], [21, 19], [9, 26], [15, 26], [21, 26]],
    r: 1.8,
    color: BLUE,
    redAt: 4,
  };
}

function stick(root, x, y, h, color) {
  root.append(shape("rect", {
    x: x - 1.2,
    y,
    width: 2.4,
    height: h,
    rx: 1.1,
    fill: color,
  }));
  const joint = y + h * 0.46;
  root.append(shape("line", {
    x1: x - 1.2,
    y1: joint,
    x2: x + 1.2,
    y2: joint,
    stroke: "rgba(255,255,255,.55)",
    "stroke-width": 0.6,
  }));
}

function bamboo(root, rank, aka) {
  if (rank === 0) {
    bird(root);
    return;
  }
  const layout = pinLayout(rank);
  const color = aka ? RED : layout.color;
  const height = layout.r > 3 ? 8 : 5.4;
  layout.points.forEach(([x, y], index) => {
    const ink = !aka && layout.redAt === index ? RED : color;
    stick(root, x, y - height / 2, height, ink);
  });
}

function bird(root) {
  root.append(shape("path", {
    d: "M8 21 C8 17 12 15 16 16 C18 12 23 13 24 16 C27 16 28 18 26 19 C27 22 23 24 18 23 C14 26 10 25 8 21 Z",
    fill: GREEN,
  }));
  root.append(shape("circle", { cx: 22.5, cy: 16.2, r: 0.7, fill: INK }));
  root.append(shape("path", { d: "M25 17 L29 16.2 L25 18.4 Z", fill: "#e07a3d" }));
  root.append(shape("path", {
    d: "M10 20 L5 17 M10 22 L4 23",
    stroke: "#1d5c38",
    fill: "none",
    "stroke-width": 1.1,
    "stroke-linecap": "round",
  }));
  root.append(shape("path", {
    d: "M14 24 L13 29 M18 24 L19 29",
    stroke: "#e07a3d",
    fill: "none",
    "stroke-width": 0.9,
    "stroke-linecap": "round",
  }));
}

function wan(root, rank, aka) {
  const fill = aka ? RED : INK;
  glyph(root, NUM[rank], 15, 15, 15, fill);
  glyph(root, "万", 15, 29, 9, fill);
}

function pin(root, rank, aka) {
  const layout = pinLayout(rank);
  const color = aka ? RED : layout.color;
  layout.points.forEach(([x, y], index) => {
    const fill = !aka && layout.redAt === index ? RED : color;
    const radius = rank === 0 ? layout.r : layout.r;
    root.append(shape("circle", { cx: x, cy: y, r: radius, fill }));
    if (rank === 0) {
      root.append(shape("circle", { cx: x, cy: y, r: 2.4, fill: "none", stroke: "#d9ecf5", "stroke-width": 0.8 }));
    }
  });
}

function honor(root, index) {
  const names = ["东", "南", "西", "北", "中", "发", "白"];
  if (index === 6) {
    root.append(shape("rect", {
      x: 8,
      y: 9,
      width: 14,
      height: 20,
      rx: 1.4,
      fill: "none",
      stroke: BLUE,
      "stroke-width": 1.7,
    }));
    return;
  }
  const fill = index === 4 ? RED : index === 5 ? GREEN : INK;
  glyph(root, names[index], 15, 20, 16, fill);
}

const FLOWER = [
  ["春", "#f6d0d0"],
  ["夏", "#cfe6c4"],
  ["秋", "#f3ddb0"],
  ["冬", "#d3e1f4"],
  ["梅", "#f7c6d8"],
  ["兰", "#d7edcf"],
  ["竹", "#d5ebc8"],
  ["菊", "#f6e3b8"],
];

function flower(root, index) {
  const [name, wash] = FLOWER[index] || ["花", "#f3efe4"];
  root.append(shape("rect", { x: 5, y: 6, width: 20, height: 26, rx: 3, fill: wash }));
  root.append(shape("circle", { cx: 15, cy: 12, r: 2.1, fill: RED }));
  root.append(shape("circle", { cx: 12.2, cy: 13.4, r: 1.5, fill: "#e7b23a" }));
  root.append(shape("circle", { cx: 17.8, cy: 13.4, r: 1.5, fill: "#e7b23a" }));
  glyph(root, name, 15, 25, 11, INK);
}

function akaMark(root) {
  root.append(shape("path", { d: "M1.5 1.5 H8 L1.5 8 Z", fill: RED }));
}

export function tileFace(tile) {
  const root = svg(30, 40);
  const aka = tile >= 100;
  const n = aka ? tile - 100 : tile;
  if (n >= 34) flower(root, n - 34);
  else if (n >= 27) honor(root, n - 27);
  else if (n >= 18) bamboo(root, n - 18, aka);
  else if (n >= 9) pin(root, n - 9, aka);
  else wan(root, n, aka);
  if (aka) akaMark(root);
  return root;
}

export function tileBack() {
  const root = svg(30, 40);
  root.append(shape("rect", { x: 1.5, y: 1.5, width: 27, height: 37, rx: 3, fill: "#1b4630" }));
  root.append(shape("rect", {
    x: 4.5,
    y: 4.5,
    width: 21,
    height: 31,
    rx: 2,
    fill: "none",
    stroke: "#3f8f62",
    "stroke-width": 1,
  }));
  root.append(shape("path", {
    d: "M15 11 L21 20 L15 29 L9 20 Z",
    fill: "none",
    stroke: "#b7e2c6",
    "stroke-width": 1.1,
  }));
  return root;
}

export function emoteIcon(kind) {
  const root = svg(32, 32);
  if (kind === "egg") {
    root.append(shape("ellipse", { cx: 16, cy: 18, rx: 8, ry: 10, fill: "#f4efe2", stroke: "#c8b89a", "stroke-width": 1.2 }));
    root.append(shape("path", { d: "M14 12 L16 16 L13 17", fill: "none", stroke: "#b7a488", "stroke-width": 0.8 }));
  } else if (kind === "tomato") {
    root.append(shape("circle", { cx: 16, cy: 18, r: 9, fill: "#d6453d" }));
    root.append(shape("path", { d: "M16 9 C14 6 18 5 19 8 C21 6 22 9 19 10", fill: "#3d8f4a" }));
    root.append(shape("ellipse", { cx: 13, cy: 16, rx: 2, ry: 3, fill: "rgba(255,255,255,.28)" }));
  } else if (kind === "coffee") {
    root.append(shape("path", { d: "M9 13 H21 L19 25 H11 Z", fill: "#f7f1e8", stroke: "#8a5a32", "stroke-width": 1.2 }));
    root.append(shape("path", { d: "M21 15 H24 C26 15 26 21 23 21 H20", fill: "none", stroke: "#8a5a32", "stroke-width": 1.2 }));
    root.append(shape("path", { d: "M13 10 C13 7 15 8 15 6 M17 10 C17 7 19 8 19 6", fill: "none", stroke: "#c8b89a", "stroke-width": 1, "stroke-linecap": "round" }));
    root.append(shape("rect", { x: 10, y: 16, width: 9, height: 6, fill: "#6b3e22" }));
  } else {
    root.append(shape("line", { x1: 16, y1: 18, x2: 16, y2: 28, stroke: GREEN, "stroke-width": 1.4 }));
    root.append(shape("circle", { cx: 16, cy: 13, r: 2.2, fill: "#e7b23a" }));
    for (const [x, y] of [[16, 8], [20.5, 11], [19, 16], [13, 16], [11.5, 11]]) {
      root.append(shape("circle", { cx: x, cy: y, r: 2.5, fill: "#e07a93" }));
    }
  }
  return root;
}
