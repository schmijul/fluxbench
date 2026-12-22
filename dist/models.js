/*
 * Physical component models for the projected 3-D lab renderer.
 *
 * Coordinates are deliberately kept in board-local world units. Boxes use
 * their north-west corner for x/y and their bottom face for z; all fine detail
 * sits just above the PCB so even a very small isometric view remains legible.
 */

export const sizes = Object.freeze({
  resistor: [76, 22],
  capacitor: [48, 34],
  dcSource: [78, 48],
  arduino: [130, 82],
  esp32: [80, 44],
  usrp: [126, 76],
  amp: [80, 52],
  rfFilter: [78, 32],
  splitter: [72, 48],
  antenna: [70, 35],
  led: [28, 22],
  button: [32, 32],
  levelShifter: [58, 42],
  fpga: [116, 78],
  iqSource: [82, 52],
  iqMonitor: [88, 58],
  tmp36: [28, 29],
  ldr: [35, 38],
  potentiometer: [35, 38],
  ntc: [35, 38],
  soilMoisture: [38, 70],
  pir: [43, 45],
  tilt: [35, 38],
  hall: [35, 38],
  joystick: [48, 47],
  buzzer: [36, 39],
});

const C = Object.freeze({
  pcbBlue: "#087e9a",
  pcbBlueDark: "#07576e",
  pcbGreen: "#176b4b",
  pcbGreenDark: "#0d4936",
  pcbBlack: "#172027",
  pcbBlackEdge: "#0a1015",
  copper: "#c98225",
  copperBright: "#e4a640",
  gold: "#d9a932",
  goldBright: "#f6cf62",
  silver: "#b9c4c9",
  steel: "#89969d",
  metalDark: "#536068",
  plastic: "#171b1e",
  plasticHi: "#2b3135",
  chip: "#202529",
  chipTop: "#2c3338",
  silk: "#d9edf0",
  traceBlue: "#55b6c3",
  traceGreen: "#59a87d",
  red: "#e9483f",
  amber: "#ffb32c",
  ledGreen: "#54e08d",
  white: "#edf5f3",
});

function board(g, w, d, color, edge, inset = 2) {
  g.box(inset, inset, 0, w - inset * 2, d - inset * 2, 2.2, edge);
  g.box(inset + 0.7, inset + 0.7, 1.7, w - inset * 2 - 1.4, d - inset * 2 - 1.4, 1.0, color);
}

function mountingHole(g, x, y) {
  g.disc(x, y, 2.72, 3.5, C.silver);
  g.disc(x, y, 2.79, 2.15, "#172126");
  g.disc(x - 0.35, y - 0.35, 2.82, 1.1, "#080d10");
}

function smd(g, x, y, w = 4.2, d = 2.0, body = "#4b4740") {
  g.box(x - 0.7, y + 0.35, 2.7, w + 1.4, Math.max(0.65, d - 0.7), 0.35, C.silver);
  g.box(x, y, 2.85, w, d, 0.9, body);
}

function capacitor(g, x, y, w = 3.3, d = 2.5) {
  smd(g, x, y, w, d, "#d7c7a0");
  g.line(x + 0.7, y + 0.25, 3.79, x + 0.7, y + d - 0.25, 3.79, "#f1e5c4", 0.35);
}

function chip(g, x, y, w, d, text = "") {
  const pins = Math.max(2, Math.floor(Math.max(w, d) / 3.2));
  for (let i = 0; i < pins; i += 1) {
    const tx = x + 1.1 + (i * (w - 2.2)) / Math.max(1, pins - 1);
    const ty = y + 1.1 + (i * (d - 2.2)) / Math.max(1, pins - 1);
    g.box(tx - 0.45, y - 1.0, 2.75, 0.9, 1.6, 0.35, C.silver);
    g.box(tx - 0.45, y + d - 0.6, 2.75, 0.9, 1.6, 0.35, C.silver);
    g.box(x - 1.0, ty - 0.45, 2.75, 1.6, 0.9, 0.35, C.silver);
    g.box(x + w - 0.6, ty - 0.45, 2.75, 1.6, 0.9, 0.35, C.silver);
  }
  g.box(x, y, 2.9, w, d, 2.2, C.chip);
  g.box(x + 0.6, y + 0.6, 5.08, w - 1.2, d - 1.2, 0.22, C.chipTop);
  g.disc(x + 1.7, y + 1.7, 5.34, 0.65, "#7b858a");
  if (text) g.label(x + w / 2, y + d / 2, 5.42, text, "#aeb9bd", Math.min(3.2, Math.max(1.6, w / text.length)));
}

function header(g, x, y, count, horizontal = true, pitch = 4.0) {
  const w = horizontal ? (count - 1) * pitch + 3.2 : 3.2;
  const d = horizontal ? 3.2 : (count - 1) * pitch + 3.2;
  g.box(x, y, 2.7, w, d, 3.1, C.plastic);
  g.box(x + 0.45, y + 0.45, 5.75, Math.max(0.3, w - 0.9), Math.max(0.3, d - 0.9), 0.32, C.plasticHi);
  for (let i = 0; i < count; i += 1) {
    const px = x + 1.6 + (horizontal ? i * pitch : 0);
    const py = y + 1.6 + (horizontal ? 0 : i * pitch);
    g.box(px - 0.48, py - 0.48, 3.0, 0.96, 0.96, 5.5, C.gold);
    g.box(px - 0.28, py - 0.28, 7.9, 0.56, 0.56, 1.7, C.goldBright);
  }
}

function usb(g, x, y, w = 20, d = 16, h = 8) {
  g.box(x, y, 2.1, w, d, h, C.metalDark);
  g.box(x + 0.55, y + 0.7, 2.65, w - 1.1, d - 1.4, h - 1.0, C.silver);
  g.box(x - 0.15, y + 3.1, 4.1, 2.5, d - 6.2, h - 3.0, "#161d22");
  g.box(x + 0.05, y + 4.7, 4.8, 3.2, d - 9.4, h - 4.2, "#d5d9cc");
  g.line(x + w - 2.0, y + 2, 10.15, x + w - 2.0, y + d - 2, 10.15, "#e5eaec", 0.6);
}

function microUsb(g, x, y, w = 10, d = 8) {
  g.box(x, y, 2.2, w, d, 3.6, C.metalDark);
  g.box(x + 0.35, y + 0.6, 2.65, w - 0.7, d - 1.2, 3.15, C.silver);
  g.box(x - 0.2, y + 1.8, 3.0, 2.0, d - 3.6, 2.0, "#151b1f");
}

function sma(g, x, y, angle = "left") {
  const horizontal = angle === "left" || angle === "right";
  const bx = horizontal ? x - 4.6 : x - 3.1;
  const by = horizontal ? y - 3.1 : y - 4.6;
  const bw = horizontal ? 9.2 : 6.2;
  const bd = horizontal ? 6.2 : 9.2;
  g.box(bx, by, 2.2, bw, bd, 5.5, C.gold);
  g.disc(x, y, 7.72, 3.05, C.goldBright);
  g.disc(x, y, 7.79, 1.55, "#f5e0a0");
  g.disc(x, y, 7.84, 0.62, "#6e4f14");
  const dx = angle === "left" ? -7 : angle === "right" ? 7 : 0;
  const dy = angle === "top" ? -7 : angle === "bottom" ? 7 : 0;
  g.line(x, y, 6.2, x + dx, y + dy, 6.2, C.goldBright, 3.0);
}

function crystal(g, x, y, w = 8.5, d = 4.2) {
  g.box(x, y, 2.8, w, d, 2.0, C.steel);
  g.box(x + 0.5, y + 0.45, 4.76, w - 1.0, d - 0.9, 0.32, "#cbd2d4");
}

function trace(g, points, z = 2.84, color = C.traceBlue, width = 0.45) {
  for (let i = 1; i < points.length; i += 1) {
    g.line(points[i - 1][0], points[i - 1][1], z, points[i][0], points[i][1], z, color, width);
  }
}

function via(g, x, y, color = C.copperBright) {
  g.disc(x, y, 2.9, 0.8, color);
  g.disc(x, y, 2.94, 0.32, "#18313a");
}

function statusLed(g, x, y, color) {
  g.box(x, y, 2.9, 2.6, 1.8, 0.75, "#e5e2d3");
  g.box(x + 0.55, y + 0.25, 3.66, 1.5, 1.3, 0.42, color);
}

function arduino(g) {
  board(g, 130, 82, C.pcbBlue, C.pcbBlueDark, 2);
  mountingHole(g, 7, 7);
  mountingHole(g, 123, 8);
  mountingHole(g, 7, 75);
  mountingHole(g, 119, 72);

  // Dense, deliberately asymmetric Uno-style routing.
  trace(g, [[25, 18], [44, 18], [52, 26], [74, 26]], 2.86, C.traceBlue, 0.55);
  trace(g, [[25, 20], [42, 20], [50, 28], [74, 28]], 2.86, "#3ea3b3", 0.42);
  trace(g, [[29, 64], [45, 64], [54, 55], [82, 55]], 2.86, C.traceBlue, 0.5);
  trace(g, [[35, 68], [47, 68], [57, 58], [90, 58], [102, 47]], 2.86, "#4aa9ba", 0.42);
  trace(g, [[87, 22], [96, 31], [112, 31]], 2.86, "#48adbd", 0.45);
  trace(g, [[88, 45], [101, 45], [110, 54], [121, 54]], 2.86, C.traceBlue, 0.45);
  for (const [x, y] of [[41, 18], [50, 28], [54, 55], [96, 31], [101, 45], [110, 54], [72, 64]]) via(g, x, y);

  usb(g, 0, 10, 25, 26, 10);
  g.box(0, 53, 2.2, 19, 19, 10, "#1b1d1e");
  g.box(1.0, 55, 3.2, 17, 15, 8.2, "#2a2d2f");
  g.disc(2.2, 62.5, 7.6, 5.2, "#111517");
  g.disc(1.9, 62.5, 7.7, 2.65, "#b9bfc0");

  header(g, 36, 3.7, 8, true, 4.2);
  header(g, 74, 3.7, 10, true, 4.2);
  header(g, 31, 74.6, 8, true, 4.2);
  header(g, 70, 74.6, 10, true, 4.2);

  chip(g, 56, 31, 29, 13, "ATMEGA328P");
  crystal(g, 47, 35, 7.8, 4.1);
  chip(g, 29, 29, 11, 11, "16U2");
  crystal(g, 31, 44, 7.5, 3.7);
  chip(g, 97, 48, 9, 8, "5V");
  g.box(104, 20, 2.85, 13, 11, 3.8, "#1c2022");
  g.box(106, 22, 6.62, 9, 7, 0.35, "#333a3e");

  for (const p of [[44, 29], [46, 50], [91, 20], [92, 25], [110, 37], [115, 41], [102, 62]]) capacitor(g, p[0], p[1]);
  for (const p of [[37, 52], [42, 56], [89, 63], [93, 63], [109, 62], [113, 62]]) smd(g, p[0], p[1], 3.8, 1.8);
  statusLed(g, 31, 22, C.ledGreen);
  statusLed(g, 35, 22, C.amber);
  statusLed(g, 39, 22, C.red);
  g.disc(119, 37, 2.9, 4.2, C.silver);
  g.disc(119, 37, 3.0, 3.25, C.red);
  g.disc(119, 37, 3.05, 2.15, "#a91f23");

  // Arduino's infinity mark is drawn as two crossed, faceted loops.
  const logo = "#e4f4f5";
  trace(g, [[76, 65], [80, 61], [85, 61], [91, 67], [96, 67], [100, 63], [100, 60]], 2.98, logo, 1.05);
  trace(g, [[76, 65], [80, 69], [85, 69], [91, 63], [96, 63], [100, 67], [100, 70]], 2.98, logo, 1.05);
  g.label(107, 68, 3.02, "ARDUINO", C.silk, 4.1);
  g.label(63, 10, 3.03, "DIGITAL  PWM~", C.silk, 2.0);
  g.label(63, 72, 3.03, "POWER     ANALOG IN", C.silk, 1.8);
}

function esp32(g) {
  board(g, 80, 44, "#183e55", "#102a39", 1.5);
  mountingHole(g, 5, 5);
  mountingHole(g, 75, 39);
  microUsb(g, -0.5, 18, 12, 8);
  header(g, 5, 3.1, 18, true, 3.85);
  header(g, 5, 37.7, 18, true, 3.85);

  // ESP-WROOM module and its RF keep-out/antenna.
  g.box(31, 9, 2.75, 36, 25, 1.2, "#29424d");
  g.box(34, 12, 3.9, 27, 19, 2.25, C.steel);
  g.box(34.6, 12.6, 6.14, 25.8, 17.8, 0.25, "#c4ced1");
  g.label(47.5, 20.3, 6.44, "ESP-WROOM-32", "#536269", 2.25);
  g.label(47.5, 24.3, 6.44, "2.4 GHz Wi-Fi + BT", "#65737a", 1.25);
  g.line(31.5, 10, 4.04, 31.5, 33, 4.04, C.gold, 0.8);
  for (let i = 0; i < 10; i += 1) {
    const yy = 11 + i * 2.25;
    g.box(29.8, yy, 3.4, 2.8, 0.8, 0.35, C.gold);
    g.box(66.4, yy, 3.4, 2.8, 0.8, 0.35, C.gold);
  }
  const ant = [[67, 13], [76, 13], [76, 16], [69, 16], [69, 19], [76, 19], [76, 22], [69, 22], [69, 25], [76, 25], [76, 28], [67, 28]];
  trace(g, ant, 3.08, C.copperBright, 1.25);
  g.line(64, 10, 3.02, 78, 10, 3.02, C.silk, 0.4);
  g.line(78, 10, 3.02, 78, 33, 3.02, C.silk, 0.4);
  g.line(78, 33, 3.02, 64, 33, 3.02, C.silk, 0.4);

  chip(g, 15, 15, 9, 9, "CP2102");
  chip(g, 15, 27, 8, 6, "LDO");
  crystal(g, 25, 17, 5.5, 3.4);
  for (const p of [[13, 9], [18, 11], [25, 28], [27, 32], [23, 12]]) capacitor(g, p[0], p[1], 2.8, 1.8);
  statusLed(g, 12, 33, C.red);
  g.disc(27, 8.6, 2.9, 2.5, C.silver);
  g.disc(27, 8.6, 3.0, 1.65, C.plastic);
  g.label(26, 5.8, 3.08, "EN", C.silk, 1.4);
  g.label(40, 41, 3.08, "ESP32 DEVKIT", C.silk, 2.0);
}

function usrp(g) {
  board(g, 126, 76, "#205978", "#123b53", 2);
  for (const p of [[7, 7], [119, 7], [7, 69], [119, 69]]) mountingHole(g, p[0], p[1]);

  // RF connectors across the front, digital I/O at the rear.
  sma(g, 9, 20, "left");
  sma(g, 9, 55, "left");
  sma(g, 117, 20, "right");
  sma(g, 117, 55, "right");
  usb(g, 49, -0.5, 23, 17, 8.5);
  header(g, 31, 68.8, 16, true, 4.0);

  // Central FPGA, SDR transceiver, clock tree and power stages.
  chip(g, 49, 28, 27, 24, "XC7A35T");
  chip(g, 84, 27, 17, 16, "AD9364");
  chip(g, 25, 27, 13, 13, "FX3 USB");
  crystal(g, 80, 48, 12, 5.5);
  crystal(g, 104, 45, 8, 4.2);
  g.box(102, 27, 2.8, 11, 12, 4.2, C.metalDark);
  g.box(104, 29, 6.96, 7, 8, 0.3, C.steel);

  for (let i = 0; i < 4; i += 1) {
    const y = 18 + i * 12;
    g.box(15, y, 2.8, 7, 7, 2.0, "#314047");
    g.box(104, y + 1, 2.8, 7, 7, 2.0, "#314047");
    capacitor(g, 41, y + 2, 3.2, 2.1);
    capacitor(g, 78, y + 2, 3.2, 2.1);
  }
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 5; col += 1) smd(g, 29 + col * 4.2, 48 + row * 4.2, 2.9, 1.8);
  }
  for (const p of [[20, 20], [23, 52], [42, 23], [80, 23], [102, 18], [113, 42], [93, 58]]) via(g, p[0], p[1]);
  trace(g, [[9, 20], [20, 20], [26, 26]], 3.0, C.copperBright, 0.85);
  trace(g, [[9, 55], [23, 55], [33, 43]], 3.0, C.copperBright, 0.85);
  trace(g, [[101, 35], [110, 35], [117, 20]], 3.0, C.copperBright, 0.85);
  trace(g, [[99, 42], [109, 48], [117, 55]], 3.0, C.copperBright, 0.85);
  trace(g, [[38, 34], [47, 34]], 3.0, C.traceBlue, 0.55);
  trace(g, [[76, 37], [83, 37]], 3.0, C.traceBlue, 0.55);
  statusLed(g, 19, 65, C.ledGreen);
  statusLed(g, 23, 65, C.amber);
  g.label(63, 61, 3.05, "USRP SOFTWARE DEFINED RADIO", C.silk, 3.0);
  g.label(16, 14, 3.05, "RX2", C.silk, 1.8);
  g.label(109, 14, 3.05, "TX/RX", C.silk, 1.8);
}

function amplifier(g) {
  board(g, 80, 52, C.pcbGreen, C.pcbGreenDark, 2);
  for (const p of [[7, 7], [73, 7], [7, 45], [73, 45]]) mountingHole(g, p[0], p[1]);
  sma(g, 6, 26, "left");
  sma(g, 74, 26, "right");
  chip(g, 35, 20, 11, 11, "LNA");
  g.box(31, 16, 2.82, 19, 19, 0.45, "#d6dce0");
  g.box(32, 17, 3.26, 17, 17, 0.25, C.silver);
  chip(g, 36.5, 21.5, 8, 8, "RF");
  trace(g, [[6, 26], [21, 26], [26, 23], [31, 23], [36, 25]], 3.58, C.goldBright, 1.45);
  trace(g, [[44, 25], [51, 25], [56, 28], [74, 28]], 3.58, C.goldBright, 1.45);
  g.line(12, 22, 3.0, 68, 22, 3.0, C.copper, 0.4);
  g.line(12, 31, 3.0, 68, 31, 3.0, C.copper, 0.4);
  for (const p of [[18, 18], [23, 20], [25, 31], [29, 33], [52, 18], [56, 20], [55, 32], [62, 31]]) capacitor(g, p[0], p[1], 3.1, 2.1);
  for (const p of [[19, 34], [24, 36], [53, 35], [58, 37]]) smd(g, p[0], p[1], 4.0, 2.0, "#202a2a");
  header(g, 31, 42.5, 4, true, 4.2);
  statusLed(g, 20, 41, C.ledGreen);
  g.label(40, 9.5, 3.05, "WIDEBAND LOW NOISE AMPLIFIER", C.silk, 2.35);
  g.label(14, 29, 3.08, "RF IN", C.silk, 1.5);
  g.label(66, 29, 3.08, "RF OUT", C.silk, 1.5);
}

function rfFilter(g) {
  // A sealed inline module rather than another exposed PCB.
  sma(g, 6, 16, "left");
  sma(g, 72, 16, "right");
  g.box(13, 3, 0, 52, 26, 6, "#354352");
  g.box(14, 4, 6, 50, 24, 1, "#c8d7e1");
  g.box(17, 7, 7, 44, 18, 0.3, "#e0eaf0");
  trace(g, [[23, 16], [27, 16], [31, 12], [46, 12], [50, 16], [54, 16]], 7.4, "#087e9a", 1.15);
  g.label(39, 21, 7.45, "BANDPASS", "#263447", 2.8);
}

function splitter(g) {
  // A shielded Wilkinson splitter: black carrier PCB under a machined lid.
  board(g, 72, 48, C.pcbBlack, C.pcbBlackEdge, 2);
  sma(g, 6, 24, "left");
  sma(g, 66, 13, "right");
  sma(g, 66, 35, "right");
  g.box(15, 7, 2.75, 43, 34, 4.0, "#79858a");
  g.box(16, 8, 6.72, 41, 32, 0.45, "#b8c1c4");
  g.box(20, 12, 7.18, 33, 24, 0.24, "#8e999d");
  for (const [x, y] of [[18, 10], [55, 10], [18, 38], [55, 38]]) {
    g.disc(x, y, 7.48, 1.45, "#d5dcde");
    g.line(x - 0.8, y, 7.52, x + 0.8, y, 7.52, "#687276", 0.4);
  }
  // The exposed topology is engraved into the lid.
  trace(g, [[20, 24], [32, 24], [40, 15], [52, 15]], 7.51, "#58656a", 1.2);
  trace(g, [[32, 24], [40, 33], [52, 33]], 7.51, "#58656a", 1.2);
  g.box(40, 22.2, 7.48, 7, 3.6, 0.55, "#3c4448");
  g.label(36, 29.7, 7.57, "2-WAY  0°", "#e1e6e6", 2.25);
  g.label(36, 34, 7.57, "50 Ω  2.4 GHz", "#d4dcdd", 1.65);
}

function antenna(g) {
  board(g, 70, 35, "#184e43", "#0d342d", 1.4);
  mountingHole(g, 65, 6);
  mountingHole(g, 65, 29);
  sma(g, 6, 17.5, "left");
  g.box(13, 11.5, 2.84, 10, 12, 0.42, C.gold);
  trace(g, [[6, 17.5], [17, 17.5], [25, 17.5], [25, 7], [55, 7], [55, 11], [31, 11], [31, 15], [55, 15], [55, 19], [31, 19], [31, 23], [55, 23], [55, 27], [25, 27], [25, 17.5]], 3.31, C.copperBright, 2.1);
  // Ground stitching around feed and keep-out boundary.
  for (let i = 0; i < 5; i += 1) {
    via(g, 14 + i * 2.4, 10.4, C.gold);
    via(g, 14 + i * 2.4, 24.6, C.gold);
  }
  g.line(23, 4, 3.08, 58, 4, 3.08, C.silk, 0.45);
  g.line(58, 4, 3.08, 58, 31, 3.08, C.silk, 0.45);
  g.line(58, 31, 3.08, 23, 31, 3.08, C.silk, 0.45);
  g.label(43, 31.8, 3.12, "2.4 GHz PCB ANTENNA", C.silk, 1.7);
}

function ledModule(g) {
  board(g, 28, 22, "#175a42", "#0c3b2b", 1);
  mountingHole(g, 24, 4);
  header(g, 1.6, 5.0, 3, false, 4.2);
  // Bezel and dark unlit lens. The scene overlays a glow only when active.
  g.disc(17, 11, 2.75, 6.6, "#d6e0dc");
  g.disc(17, 11, 2.9, 5.8, "#18653d");
  g.disc(17, 11, 4.4, 4.9, "#235f3e");
  g.disc(16.3, 10.1, 5.2, 2.6, "#438059");
  g.disc(15.7, 9.5, 5.32, 1.15, "#84b996");
  smd(g, 8.3, 3.1, 5.0, 2.0, "#71634b");
  trace(g, [[7, 6], [11, 6], [14, 8]], 2.9, C.traceGreen, 0.48);
  trace(g, [[7, 14], [11, 14], [14, 12]], 2.9, C.traceGreen, 0.48);
  g.label(9, 18.7, 3.02, "S  +  -", C.silk, 1.45);
}

function buttonModule(g) {
  board(g, 32, 32, "#174f42", "#0b352c", 1.2);
  for (const p of [[5, 5], [27, 5], [5, 27], [27, 27]]) mountingHole(g, p[0], p[1]);
  header(g, 10, 26.2, 3, true, 4.1);
  trace(g, [[11, 26], [11, 22], [8, 19]], 2.9, C.traceGreen, 0.55);
  trace(g, [[15, 26], [15, 22], [16, 20]], 2.9, C.traceGreen, 0.55);
  trace(g, [[19, 26], [19, 22], [24, 19]], 2.9, C.traceGreen, 0.55);
  // Four-leg tactile switch with a stepped cap.
  for (const p of [[7, 10], [23, 10], [7, 19], [23, 19]]) g.box(p[0], p[1], 2.8, 4, 2, 0.55, C.silver);
  g.box(8, 7, 3.0, 16, 16, 3.8, C.steel);
  g.box(9, 8, 6.78, 14, 14, 0.45, "#c7d0d2");
  g.disc(16, 15, 7.25, 5.2, C.plastic);
  g.disc(16, 15, 8.6, 3.9, "#30363a");
  g.disc(15.2, 14.2, 8.72, 1.5, "#535b60");
  g.label(16, 3.2, 3.04, "PUSH", C.silk, 1.8);
  g.label(16, 29.6, 3.04, "SIG   VCC   GND", C.silk, 1.0);
}

function levelShifter(g) {
  board(g, 58, 42, "#373275", "#211d50", 1.4);
  for (const p of [[5, 5], [53, 5], [5, 37], [53, 37]]) mountingHole(g, p[0], p[1]);

  // Low-voltage pins are on the left; high-voltage pins are on the right.
  header(g, 2, 12, 2, false, 12);
  header(g, 52.8, 12, 2, false, 12);
  header(g, 27.4, 35, 1, true);

  chip(g, 19, 9, 20, 20, "LEVEL");
  trace(g, [[3.6, 13.6], [14, 13.6], [19, 16], [39, 16], [54.4, 13.6]], 3.0, "#6cd4ed", 0.8);
  trace(g, [[54.4, 25.6], [43, 25.6], [39, 22], [19, 22], [3.6, 25.6]], 3.0, "#ff9b72", 0.8);
  trace(g, [[29, 36.6], [29, 29]], 3.0, C.copperBright, 0.7);
  for (const p of [[13, 9], [42, 9], [13, 29], [42, 29]]) capacitor(g, p[0], p[1], 3.0, 1.8);

  g.label(9, 20, 3.08, "3.3 V", "#9be9f5", 1.55);
  g.label(48, 20, 3.08, "5 V", "#ffc0a5", 1.55);
  g.label(29, 32.5, 3.08, "LV/HV SHIFTER", C.silk, 1.8);
}

function fpgaBoard(g) {
  board(g, 116, 78, "#173e63", "#0b263e", 2);
  for (const p of [[7, 7], [109, 7], [7, 71], [109, 71]]) mountingHole(g, p[0], p[1]);

  // Stream connectors sit opposite one another; GPIO banks line the long edges.
  sma(g, 6, 25, "left");
  sma(g, 110, 25, "right");
  header(g, 37, 2.8, 8, true, 5.2);
  header(g, 37, 72.0, 8, true, 5.2);
  header(g, 15, 72.0, 2, true, 4.2);
  microUsb(g, 91, 62, 16, 9);

  // A large BGA FPGA, configuration flash, oscillator and multi-rail supplies.
  g.box(35, 20, 2.82, 43, 38, 0.45, C.silver);
  chip(g, 39, 24, 35, 30, "XC7A35T");
  chip(g, 83, 22, 12, 12, "FLASH");
  chip(g, 17, 25, 11, 10, "JTAG");
  crystal(g, 82, 42, 13, 6);
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      capacitor(g, 18 + col * 5.0, 43 + row * 4.2, 3.1, 2.0);
      smd(g, 81 + col * 5.0, 51 + row * 4.2, 3.2, 1.8);
    }
  }
  for (const p of [[31, 25], [31, 50], [80, 26], [80, 48], [101, 42], [18, 60]]) via(g, p[0], p[1]);
  trace(g, [[6, 25], [24, 25], [31, 32], [35, 32]], 3.05, C.copperBright, 0.95);
  trace(g, [[78, 35], [91, 35], [99, 27], [110, 27]], 3.05, C.copperBright, 0.95);
  trace(g, [[47, 20], [47, 13], [39, 8]], 3.0, C.traceBlue, 0.5);
  trace(g, [[65, 58], [65, 66], [70, 73]], 3.0, C.traceBlue, 0.5);
  statusLed(g, 99, 13, C.ledGreen);
  statusLed(g, 103, 13, C.amber);
  statusLed(g, 107, 13, C.red);
  g.label(58, 64, 3.08, "FLUXBENCH FPGA", C.silk, 3.1);
  g.label(18, 19, 3.08, "I/Q IN", C.silk, 1.7);
  g.label(98, 19, 3.08, "I/Q OUT", C.silk, 1.7);
  g.label(58, 11, 3.08, "GPIO INPUT", C.silk, 1.45);
  g.label(58, 70, 3.08, "GPIO OUTPUT", C.silk, 1.45);
}

function iqSourceModule(g) {
  board(g, 82, 52, "#4a316c", "#2d1d43", 2);
  for (const p of [[6, 6], [76, 6], [6, 46], [76, 46]]) mountingHole(g, p[0], p[1]);
  sma(g, 76, 26, "right");
  usb(g, -0.5, 17, 18, 18, 8);
  chip(g, 31, 20, 18, 16, "DAC");
  chip(g, 56, 13, 10, 10, "CLK");
  crystal(g, 55, 37, 12, 5);
  for (const p of [[23, 12], [27, 15], [25, 38], [31, 40], [52, 29], [60, 29]]) capacitor(g, p[0], p[1], 3.0, 2.0);
  trace(g, [[17, 26], [27, 26], [31, 28]], 3.05, "#c58cff", 0.75);
  trace(g, [[49, 28], [59, 28], [67, 26], [76, 26]], 3.05, C.copperBright, 1.0);
  // A small silk-screened quadrature waveform makes the source recognizable.
  trace(g, [[22, 10], [25, 7], [28, 10], [31, 13], [34, 10], [37, 7], [40, 10]], 3.12, "#f0d7ff", 0.7);
  trace(g, [[22, 13], [25, 10], [28, 7], [31, 10], [34, 13], [37, 10], [40, 7]], 3.12, "#72e6dd", 0.7);
  statusLed(g, 20, 41, C.ledGreen);
  g.label(41, 47, 3.08, "I/Q VECTOR SOURCE", C.silk, 2.25);
  g.label(69, 19, 3.08, "OUT", C.silk, 1.5);
}

function iqMonitorModule(g) {
  board(g, 88, 58, "#26343a", "#101a1f", 2);
  for (const p of [[7, 7], [81, 7], [7, 51], [81, 51]]) mountingHole(g, p[0], p[1]);
  sma(g, 6, 29, "left");

  // Raised analyzer display with graticule and two quadrature traces.
  g.box(21, 8, 2.8, 53, 37, 4.0, "#11191d");
  g.box(23, 10, 6.78, 49, 33, 0.4, "#071417");
  for (let x = 31; x < 72; x += 8) g.line(x, 11, 7.22, x, 42, 7.22, "#1c4545", 0.35);
  for (let y = 18; y < 43; y += 8) g.line(23, y, 7.22, 72, y, 7.22, "#1c4545", 0.35);
  trace(g, [[24, 27], [30, 20], [36, 34], [42, 18], [48, 29], [54, 36], [60, 21], [66, 29], [71, 24]], 7.35, "#56f29a", 0.85);
  trace(g, [[24, 32], [30, 35], [36, 25], [42, 29], [48, 19], [54, 27], [60, 36], [66, 25], [71, 31]], 7.36, "#5ad8ff", 0.65);
  chip(g, 22, 47, 9, 6, "ADC");
  for (const p of [[36, 48], [41, 48], [58, 48], [63, 48]]) smd(g, p[0], p[1], 3.3, 1.8);
  statusLed(g, 75, 48, C.ledGreen);
  g.label(48, 54.5, 3.08, "I/Q SIGNAL MONITOR", C.silk, 2.15);
  g.label(14, 23, 3.08, "IN", C.silk, 1.5);
}

const sensorPins = Object.freeze({
  tmp36: ["VCC", "OUT", "GND"],
  ldr: ["VCC", "OUT", "GND"],
  potentiometer: ["VCC", "OUT", "GND"],
  ntc: ["VCC", "OUT", "GND"],
  soilMoisture: ["VCC", "OUT", "GND"],
  pir: ["VCC", "OUT", "GND"],
  tilt: ["VCC", "OUT", "GND"],
  hall: ["VCC", "OUT", "GND"],
  joystick: ["VCC", "X", "Y", "GND"],
  buzzer: ["IN", "GND"],
});

export function sensorPinLocal(type, name) {
  const pins = sensorPins[type];
  const index = pins?.indexOf(name) ?? -1;
  if (index < 0) return null;
  const [width, depth] = sizes[type];
  return [width / 2 + (index - (pins.length - 1) / 2) * 7, depth - 4.5, type === "tmp36" ? 1.8 : 9.6];
}

function sensorBoard(g, type, color, edge, title) {
  const [w, d] = sizes[type];
  board(g, w, d, color, edge, 1.2);
  mountingHole(g, 5.5, 5.5);
  mountingHole(g, w - 5.5, 5.5);
  g.label(w / 2, 6, 3.04, title, C.silk, 2.2);
  const pins = sensorPins[type];
  const [x, y] = sensorPinLocal(type, pins[0]);
  header(g, x - 1.6, y - 1.6, pins.length, true, 7);
  for (const pin of pins) {
    const [px] = sensorPinLocal(type, pin);
    g.label(px, y - 3.1, 3.1, pin, C.silk, 1.45);
    trace(g, [[px, y - 4.8], [px, y - 7.6], [w / 2 + (px - w / 2) * 0.75, y - 10]], 2.9, "#91b8a8", 0.5);
  }
}

function sensorTmp36(g) {
  for (const name of sensorPins.tmp36) {
    const [x, y, z] = sensorPinLocal("tmp36", name);
    const inner = 14 + (x - 14) * 0.58;
    g.line(inner, 11, 5, inner, 17, 3.2, C.steel, 1.3);
    g.line(inner, 17, 3.2, x, 20, z, C.silver, 1.3);
    g.line(x, 20, z, x, y, z, "#dce3e6", 1.3);
  }
  g.cylinder(14, 10.5, 1.4, 8.1, 10, "#252932", "#454c53");
  g.box(6.7, 9.5, 1.4, 14.6, 7, 10, "#272d33");
  g.label(14, 11, 11.6, "TMP36", "#e0e5e9", 2.5);
}

function lightSensor(g) {
  sensorBoard(g, "ldr", "#1a665a", "#0c4239", "LIGHT");
  smd(g, 23, 24, 5.2, 2.4, "#6a5039");
  for (const x of [10, 25]) g.line(x, 19, 3.1, 17.5, 19, 5, C.silver, 1.5);
  g.cylinder(17.5, 18.5, 3.3, 8.4, 2.2, "#a8652e", "#f7ba67");
  g.disc(17.5, 18.5, 5.55, 6.7, "#f5d485");
  trace(g, [[12.5, 18], [13.5, 15.5], [15, 15.5], [15, 21.5], [17, 21.5],
    [17, 15.5], [19, 15.5], [19, 21.5], [21, 21.5], [21, 16], [22.5, 18]], 5.7, "#9d3f27", 1.15);
}

function potentiometer(g) {
  sensorBoard(g, "potentiometer", "#29488e", "#172b60", "ROTARY");
  g.box(6.5, 10.8, 2.7, 22, 16, 5, "#294d9e");
  g.cylinder(17.5, 18.8, 7.7, 9, 2.2, "#7d878e", "#ccd1d1");
  g.cylinder(17.5, 18.8, 9.9, 6, 7.3, "#78716a", "#ddc19d");
  for (let i = 0; i < 12; i += 1) {
    const x = 17.5 + 6 * Math.cos(i * Math.PI / 6);
    const y = 18.8 + 6 * Math.sin(i * Math.PI / 6);
    g.line(x, y, 16.8, x, y, 13.5, "#76695c", 0.55);
  }
  g.line(14.5, 16, 17.3, 20.5, 21.6, 17.3, "#38353b", 1.7);
}

function thermistor(g) {
  sensorBoard(g, "ntc", "#852d3e", "#511927", "THERM");
  smd(g, 22, 22.5, 5, 2.4);
  smd(g, 8.5, 22.5, 4, 2.1, "#dfbfa1");
  for (const x of [15.1, 19.9]) g.line(x, 22, 3.1, x, 16, 8.7, C.silver, 1.4);
  g.cylinder(17.5, 15.4, 7.5, 5.3, 2.4, "#24323e", "#394958");
  g.disc(16.2, 14.1, 10, 2.1, "#63778c");
}

function moistureSensor(g) {
  const type = "soilMoisture";
  g.box(4, 16, 0, 30, 50, 2.1, "#0b3e31");
  for (const x of [6, 21]) {
    g.box(x, 3, 0.1, 11, 48, 2.2, "#176c51");
    g.box(x + 2, 5, 2.4, 7, 32, 0.25, "#ca903a");
    for (let y = 9; y <= 34; y += 5) g.line(x + 2, y, 2.8, x + 9, y, 2.8, "#f3ca69", 0.65);
    g.line(x + 5.5, 37, 2.9, x + 5.5, 52, 2.9, "#dfaa55", 1.25);
  }
  for (const [x, y] of [[6, 49], [32, 49]]) mountingHole(g, x, y);
  g.label(19, 47, 3.02, "MOISTURE", C.silk, 2.7);
  chip(g, 14, 51, 10, 5);
  const [x, y] = sensorPinLocal(type, "VCC");
  header(g, x - 1.6, y - 1.6, 3, true, 7);
  for (const pin of sensorPins[type]) {
    const [px] = sensorPinLocal(type, pin);
    g.label(px, y - 3.1, 3.1, pin, C.silk, 1.45);
  }
}

function motionSensor(g, active) {
  sensorBoard(g, "pir", "#226b4e", "#154630", "MOTION");
  g.cylinder(21.5, 21, 2.7, 15, 4, "#b8c2bb", "#e9eded");
  for (const [radius, z, thickness, top] of [[13.4, 6.7, 3.8, "#e1ece6"],
    [11.8, 10.5, 3.1, "#e9f1e9"], [8.8, 13.6, 2.3, "#f2f6ec"], [4.8, 15.9, 0.9, "#fbfbf0"]]) {
    g.cylinder(21.5, 21, z, radius, thickness, "#d2ddd3", top);
  }
  for (const [x, y, z] of [[14, 18, 14], [24, 15, 14], [25, 25, 16], [16, 24, 16]]) {
    g.disc(x, y, z, 1.3, "#c8d4cd");
  }
  statusLed(g, 32, 35, active ? C.ledGreen : "#25513e");
}

function tiltSensor(g, active) {
  sensorBoard(g, "tilt", "#413665", "#2a2047", "TILT");
  g.box(8, 13, 2.9, 20, 10, 7, "#38434b");
  g.box(8, 14, 9.9, 20, 8, 0.9, "#76858a");
  for (const x of [8, 25]) g.box(x, 13, 3, 3, 10, 8, "#aebac0");
  g.box(11, 15.3, 10.9, 14, 5.4, 0.3, "#17242e");
  g.disc(active ? 22 : 14, 18, 11.3, 2, "#c2ccd1");
  statusLed(g, 26, 26, active ? C.amber : "#593d26");
}

function hallSensor(g, active) {
  sensorBoard(g, "hall", "#254e74", "#172f49", "HALL");
  for (const x of [14.2, 17.5, 20.8]) g.line(x, 24, 2.9, x, 17, 7, C.silver, 1.25);
  g.box(10.3, 13, 3.3, 14.4, 9, 6.5, "#272d38");
  g.box(11.6, 13.8, 9.8, 11.8, 7.5, 0.5, "#414956");
  g.label(17.5, 17.6, 10.45, "3144", "#e0e5e9", 2.0);
  statusLed(g, 26, 26, active ? "#63dfff" : "#254863");
}

function joystick(g) {
  sensorBoard(g, "joystick", "#213638", "#102023", "X / Y");
  g.box(9, 10, 2.7, 30, 26, 5.8, "#7c8b8d");
  g.box(9, 14, 4, 4, 18, 4.8, "#2a5da4");
  g.box(35, 14, 4, 4, 18, 4.8, "#2a5da4");
  g.cylinder(24, 22, 8.6, 9.5, 4.1, "#202b32", "#303d46");
  g.cylinder(24, 22, 12.7, 4.6, 6, "#25313b", "#43515a");
  g.cylinder(24, 22, 18.7, 11.5, 3.4, "#242c34", "#4b5662");
  g.disc(24, 22, 22.2, 9.4, "#38434d");
  for (const [x, y] of [[24, 16], [24, 28], [18, 22], [30, 22]]) g.disc(x, y, 22.4, 0.9, "#768692");
}

function buzzer(g, active) {
  sensorBoard(g, "buzzer", "#503772", "#301e48", "BUZZER");
  g.cylinder(18, 19, 2.8, 11.4, 10.5, "#222532", "#404353");
  g.disc(18, 19, 13.4, 9.8, "#313544");
  g.disc(18, 19, 13.6, 3.1, active ? "#efa953" : "#10141c");
  g.disc(18, 19, 13.8, 1.7, active ? "#73492c" : "#171d25");
  g.label(18, 11.7, 13.65, "+", "#d0d5e0", 3);
  statusLed(g, 26, 29, active ? C.amber : "#533b2c");
}

function dcResistor(g) {
  g.line(0,11,6,76,11,6,C.silver,2);
  g.box(17,5,2,42,12,9,'#cfb993');
  for(const [x,color] of [[22,'#81512b'],[29,'#28292a'],[37,'#a84437'],[49,'#b99b52']]) g.box(x,4.6,2.1,3,12.8,9.4,color);
}
function dcCapacitor(g) {
  g.line(0,17,6,48,17,6,C.silver,2);
  g.box(13,6,1,22,22,16,'#30445b');
  g.disc(24,17,17.1,12,'#bac5cb');
  g.line(16,17,17.2,32,17,17.2,'#536672',1.2);
}
function dcVoltageSource(g) {
  g.box(2,2,0,74,44,15,'#2e3945');
  g.box(7,7,15,64,34,1.3,'#e1e6eb');
  g.box(17,10,16.3,44,16,1.3,'#1b2b31');
  g.label(39,18,17.8,'DC SOURCE','#d7eccd',4);
  g.disc(0,24,6,4.2,'#b83c3b'); g.disc(78,24,6,4.2,'#202830');
  g.label(12,37,16.4,'+','#b83c3b',5); g.label(66,37,16.4,'−','#202830',5);
}
const drawers = Object.freeze({
  resistor:dcResistor, capacitor:dcCapacitor, dcSource:dcVoltageSource,
  arduino,
  esp32,
  usrp,
  amp: amplifier,
  rfFilter,
  splitter,
  antenna,
  led: ledModule,
  button: buttonModule,
  levelShifter,
  fpga: fpgaBoard,
  iqSource: iqSourceModule,
  iqMonitor: iqMonitorModule,
  tmp36: sensorTmp36,
  ldr: lightSensor,
  potentiometer,
  ntc: thermistor,
  soilMoisture: moistureSensor,
  pir: motionSensor,
  tilt: tiltSensor,
  hall: hallSensor,
  joystick,
  buzzer,
});

/** Draw one component into the supplied projected-primitive collector. */
export function drawModel(type, g, active = false) {
  const draw = drawers[type];
  if (draw) draw(g, active);
}
