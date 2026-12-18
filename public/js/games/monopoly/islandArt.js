/** 共享棋盘、地契和头像的本地矢量图形；不依赖系统 emoji 或网络字库。 */
export const ink = { red: "#ff8271", blue: "#70baff", green: "#59d6a2", yellow: "#ffcb64" };
export const animal = { red: "橘猫", blue: "企鹅", green: "树蛙", yellow: "小熊" };
const svg = (paths, box = "0 0 24 24", cls = "m-icon") =>
  `<svg class="${cls}" aria-hidden="true" viewBox="${box}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const symbols = {
  ship: "M3 13l9-3 9 3-2 5M5 18l-2-5m3-1V6h12v6M9 6V3h6v3M12 10v6M2 20q3-3 5 0t5 0q3-3 5 0t5 0",
  copy: "M9 8h10q2 0 2 2v10q0 1-2 1H10q-2 0-2-2v-9q0-2 1-2ZM4 16q-1 0-1-2V5q0-2 2-2h10q1 0 1 1",
  book: "M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14",
  sound: "M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8m3-11q7 7 0 14",
  mute: "M3 9h4l5-5v16l-5-5H3ZM16 9l6 6m0-6-6 6",
  settings: "M3 7h6m4 0h8M3 17h11m4 0h3M9 4h4v6H9zm5 10h4v6h-4z",
  close: "M6 6l12 12M18 6 6 18",
  flag: "M5 22V4c5-4 8 4 15 0v11c-7 4-10-4-15 0",
  route: "M6 7a2.6 2.6 0 1 0 0 .1V7ZM6 7v6q0 5 5 5h5M14 3l6 6m0-6-6 6m4 7a2.6 2.6 0 1 0 .1 0z",
  trophy: "M6 3h12v6a6 6 0 0 1-12 0zM6 5H2q0 7 5 7m11-7h4q0 7-5 7m-5 3v6m-5 0h10",
  crown: "M2 6l6 5 4-8 4 8 6-5-3 12H5zm4 15h12",
  wallet: "M20 7H5a2 2 0 0 1 0-4h12v4M3 5v13a2 2 0 0 0 2 2h15V7m1 4h-6a2 2 0 0 0 0 5h6zM16 13.5h.2",
  pin: "M12 22C8 16 4 14 4 9a8 8 0 0 1 16 0q0 5-8 13Zm0-10a3 3 0 1 1 0-6 3 3 0 0 1 0 6Z",
  policy: "M6 19V6a3 3 0 0 0-6 0v2h6M3 3h14a3 3 0 0 1 3 3v10M9 21h10q3 0 3-5H11c0 7-5 6-5 3m4-12h6m-6 4h5",
  house: "M2 11 12 3l10 8M5 9v12h14V9m-9 12v-7h4v7",
  ticket: "M3 5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 0 0 0-6ZM15 5v2m0 4v2m0 4v2",
  spark: "M10 3Q9 12 2 13q7 1 8 9 1-8 8-9-7-1-8-10Zm9-2v7m-3-3h6",
  dice: "M7 7h11q3 0 3 3v8q0 3-3 3h-8q-3 0-3-3V7M4 16l-2-9q-.5-2 2-2.5l10-2.3q2-.5 2.5 1.8M11 11h.7M14 14h.7m2.3 3h.7",
  bus: "M4 18V6q0-3 3-3h10q3 0 3 3v12H4zm0-6h16M9 7h6M7 15h1m8 0h1M6 18v3m12-3v3",
  auction: "m10 4 3-2 9 9-3 3zm-1 1L7 7l9 9 2-2m-7-3-9 9 2 2 9-9m0 8h9",
  card: "M10 6h10q2 0 2 2v11q0 2-2 2H10q-2 0-2-2V8q0-2 2-2ZM5 18 2 5l12-3m1 8-3 4 3 3 3-3z",
  coin: "M12 22a10 10 0 1 0-.1 0zM8 7l4 5 4-5m-7 5h6m-6 3h6m-3-3v6",
  clock: "M12 22a9 9 0 1 0-.1 0zM12 8v5l3 2M9 2h6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  left: "M20 12H4m6 6-6-6 6-6",
  down: "M6 9l6 6 6-6",
  check: "m4 12 5 5L20 6",
  reset: "M4 10a8 8 0 1 1 1 7M4 4v6h6",
  chat: "M4 4h16q2 0 2 2v10q0 2-2 2h-8l-6 4v-4H4q-2 0-2-2V6q0-2 2-2ZM7 11h.5m4 0h.5m4 0h.5",
};

export const icon = (name) => svg(`<path d="${symbols[name] || symbols.spark}"/>`);

// 32 × 28 线刻地标。相同类型（码头、机会、命运）共用图案。
const places = {
  0: "M4 14h24M14 4 4 14l10 10m10-20L14 14l10 10",
  1: "M3 25h26M6 24V13h20v11M4 13h24M9 12a7 7 0 0 1 14 0M16 5V2m-6 15v5m6-5v5m6-5v5",
  3: "M3 24h26M6 24V12l6-7 6 7v12m-9-9h5m-2 9v-5m5-11 4-4 6 7v12m-6-9h3m-3 5h3",
  6: "M2 12l4-8h20l4 8q-4 5-7 0-4 5-7 0-4 5-7 0-3 5-7 0ZM5 15v9h22v-9M9 24v-6h5v6m4-6h5",
  8: "M2 9q11-8 21 4l6-5v13l-6-6Q13 27 2 17l4-4zm10 1h1m1 2q3 3 0 5",
  9: "M3 22q4-3 8 0t8 0q4-3 8 0M16 2v15H5Zm4 4v11h7Z",
  10: "M5 24V4h14v20m0-13h8v13m-17-14h4m-4 5h4m-4 5h4M2 24h28",
  11: "M3 10q6 1 13-6 7 7 13 6l-3 4H6Zm0 15h26M8 15v7m16-7v7m-12 0v-6h8v6M16 4V1",
  12: "M19 2 6 16h9l-2 10 13-15h-9Z",
  13: "M16 2v4M7 9q4 0 9-4 5 4 9 4l-3 2H10zm2 3-5 4h24l-5-4M7 18l-4 5h26l-4-5M16 17v6",
  14: "M3 12a13 10 0 0 1 26 0ZM16 3a9 16 0 0 0-5 9m5-9a9 16 0 0 1 5 9m-5 0v11M6 25q10-4 20 0",
  16: "M2 25h28M4 23V12l6-4v15M22 23V8l6 4v11M11 23V7l5-5 5 5v16M16 8v3m0 6v7",
  18: "M16 23Q2 22 2 10q6 0 9 4m10 0q3-4 9-4 0 12-14 13Zm0-20q-10 10 0 20 10-10 0-20Z",
  19: "M2 18h28M7 23V6m18 17V6M2 14l5-6q9 15 18 0l5 6M12 13v5m8-5v5",
  20: "M7 2h18q3 0 3 3v18q0 3-3 3H7q-3 0-3-3V5q0-3 3-3Zm6 18V8h5a4 4 0 1 1 0 8h-5",
  21: "m4 5 19 9-3 5L2 10ZM3 24h26m-15-4a4 4 0 1 0 .1 0M23 15l4-6 2 6-4 5",
  23: "M2 22q4-3 8 0t8 0q4-3 8 0M2 15q6-6 12 0 5 5 15-2M9 9a7 7 0 0 1 14 0M16 3V1",
  24: "M2 24 13 6l11 18Zm16-10 4-6 8 16h-6M9 14l4 2 4-2M23 4h1",
  26: "M16 23a10 10 0 1 0-.1 0ZM6 13h20M16 3v20M9 6l14 14m0-14L9 20M8 26l8-13 8 13",
  27: "M16 8V2l7 2-7 2M3 16Q11 14 16 7q5 7 13 9ZM6 16v9h20v-9m-15 9 5-9 5 9",
  28: "M16 2Q7 13 7 17a9 9 0 0 0 18 0q0-4-9-15Zm-5 14q-1 4 4 6",
  29: "M5 7Q9-1 23 11t4 10Q17 24 5 7ZM27 7Q23-1 9 11T5 21Q15 24 27 7ZM16 12v3",
  30: "M16 26a10 10 0 1 0-.1 0ZM4 8l5-5m14 0 5 5M16 9v7l5 2",
  31: "M12 25Q0 20 15 15T17 4M20 25q-12-5 3-10t2-11M3 8h7M4 8q1-6 5 0",
  32: "M4 25q12-5 24 0m-9-2q0-8-6-14Q4 9 2 15q1-9 9-9m2 3q-1-6-7-7 7-2 9 4 8-7 14 2-9-2-13 1 9-2 10 7-5-5-10-5",
  34: "M7 25h18M10 24l2-13h8l2 13M9 11h14M12 11V6l4-4 4 4v5M11 17h10M4 5l4 2M28 5l-4 2",
  37: "M2 24h28M5 23V12q8-10 24-7L12 12h15v11M9 15v6m6-6v6m6-6v6",
  39: "M3 25h27M5 25Q4 13 8 5q7 6 8 20m2 0q-2-13 2-23 9 10 8 23M9 9l2 15m10-16 3 16",
  railroad: "M2 23q4-3 7 0t7 0q4-3 7 0t7 0M6 20l-3-7 13-4 13 4-3 7M8 11V5h16v6M13 5V2h6v3M16 9v9",
  chance: "M10 9a6 6 0 1 1 9 5q-3 1-3 4m0 5h.3",
  chest: "M5 10q0-6 6-6h10q6 0 6 6v13H5Zm0 3h8m6 0h8m-14-2h6v6h-6zM11 5v5m10-5v5",
  tax: "M7 25V3h18v22l-5-3-4 3-4-3ZM12 8l4 5 4-5m-8 5h8m-8 3h8m-4-3v6",
};

export const landmark = (cell) =>
  svg(`<path stroke-width="${cell.type === "chance" ? 4 : 2.2}" d="${places[cell.index] || places[cell.type]}"/>`, "0 0 32 28", "m-place");

const faces = {
  red: `<path fill="#ed614c" d="M9 28 7 9Q7 2 13 5l12 8h14l12-8q6-3 6 4l-2 19Q67 58 32 58T9 28Z"/>
        <path fill="#ff9c79" stroke="none" d="M13 11l9 7-9 5zm38 0-9 7 9 5Z"/>
        <path fill="#ffbc79" d="M23 14l3 7m6-7v8m9-8-3 7" stroke="#af3e32" stroke-width="3"/>
        <path fill="#fff4d9" stroke="none" d="M7 39Q8 31 16 33q9 4 16-2 7 6 16 2 8-2 9 6Q55 54 32 55T7 39"/>
        <path d="M4 37l10 2M3 45l11-2m46-6-10 2m11 6-11-2M30 38h4l-2 2zm2 2q-4 6-7 1m7-1q4 6 7 1"/>`,
  blue: `<path fill="#3c87de" d="M6 36Q7 7 32 9q24-1 26 27 4 23-26 23T6 36Z"/>
         <path fill="#fff6dc" stroke="none" d="M10 39q1-25 22-16 21-9 22 16 0 16-22 16T10 39"/>
         <path fill="#ffb22c" d="M24 39q8-9 16 0l-8 6Z"/>
         <path fill="#fff6dc" d="M18 14Q11 3 23 4q9-5 18 0 12-1 5 10Z"/>
         <path d="M18 14q14-3 28 0" stroke-width="4" stroke="#194578"/>`,
  green: `<path fill="#39b886" d="M8 25Q3 5 18 5q10 0 13 10h2Q36 5 46 5q15 0 10 20 15 33-24 33T8 25Z"/>
          <circle cx="18" cy="19" r="10" fill="#fffbe7"/><circle cx="46" cy="19" r="10" fill="#fffbe7"/>
          <path stroke="none" fill="#d3edaa" d="M8 40Q32 26 56 40q-2 15-24 15T8 40"/>
          <path d="M20 38q12 10 24 0m-15-8h.1m6 0h.1"/>`,
  yellow: `<g fill="#efac3d"><circle cx="14" cy="16" r="12"/><circle cx="50" cy="16" r="12"/>
           <circle cx="14" cy="16" r="6" fill="#be733a"/><circle cx="50" cy="16" r="6" fill="#be733a"/>
           <path d="M6 36Q6 10 32 10t26 26Q60 58 32 58T6 36Z"/></g>
           <ellipse cx="32" cy="42" rx="13" ry="12" fill="#fff0c2" stroke="none"/>
           <path d="M28 38q4-3 8 0l-4 4Zm4 4v2m-5 2q5 3 10 0" fill="#382b27"/>`,
};

export function mascot(color) {
  const eyes = (color === "green" ? [[19, 20], [45, 20]] : [[21, 32], [43, 32]]).map(([x, y]) =>
    `<ellipse cx="${x}" cy="${y}" rx="3" ry="4"/><circle fill="white" cx="${x - 1}" cy="${y - 1}" r="1.2"/>`).join("");
  return svg(`<g stroke="#182132" stroke-width="2.7">${faces[color]}</g>
    <g stroke="none" fill="#192134">${eyes}<g fill="#ff8872" opacity=".8" transform="translate(0 ${color === "green" ? -5 : 0})">
      <ellipse cx="16" cy="38" rx="4" ry="2.5"/><ellipse cx="48" cy="38" rx="4" ry="2.5"/></g></g>`,
    "0 0 64 64", "m-face");
}

const pips = [[], [5], [1, 9], [1, 5, 9], [1, 3, 7, 9], [1, 3, 5, 7, 9], [1, 3, 4, 6, 7, 9]];
export function die(n) {
  return `<span class="m-die d${n}">${pips[n].map((v) =>
    `<i style="grid-area:${Math.ceil(v / 3)} / ${(v - 1) % 3 + 1}"></i>`).join("")}</span>`;
}
