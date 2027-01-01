import { box, type Box, type Vec3 } from "../boxes";
import { books } from "../rent-roll/layout";

/**
 * Operate film: the five modules as open work areas, three across and two up, with OfficeX in
 * the middle of the lower row. Metres; the open fronts are at z = 0 and the back walls at z = -4.2.
 */

export const BACK = -4.2;
export const COLUMNS = [{ x0: -8.6, x1: -2.8 }, { x0: -2.6, x1: 2.6 }, { x0: 2.8, x1: 8.6 }];
export const ROWS = [{ y0: 0, y1: 2.85 }, { y0: 3.35, y1: 6.2 }];
/** Where the action is in a side area, so it stays clear of the page copy. */
export const SIDE = 5.7;
/** Seat, desk and screen of a side area; x is measured outwards from the middle. */
export const DESK = { seatX: 7.0, seatZ: -1.95, screenX: 5.35, screenZ: -2.79, screenY: 1.26, screenW: 1.72, screenH: 0.86, top: 0.74 };
export const LANES = [-7.53, -6.31, -5.09, -3.87];
export const GATE = { z0: -2.75, z1: -1.3, height: 0.98, half: 0.12, wing: -2.0 };
/** Front floor, which mirrors everything. */
export const GROUND = -0.14;

const DARK: Vec3 = [0.03, 0.034, 0.038];
const WARM: Vec3 = [33, 23, 13.5];
const NEUTRAL: Vec3 = [28, 24.5, 19.5];
const COOL: Vec3 = [24, 25, 24];

interface Look { floor: [Box["surface"], Vec3]; wall: [Box["surface"], Vec3]; side: Vec3; lamp: Vec3 }

function shell(column: number, row: number, look: Look): Box[] {
  const { x0, x1 } = COLUMNS[column];
  const { y0, y1 } = ROWS[row];
  const middle = (x0 + x1) / 2;
  const reach = (x1 - x0) * 0.27;
  return [
    box([x0, y0 - 0.14, BACK], [x1, y0, 0], look.floor[0], look.floor[1], { faces: "Y", density: 26 }),
    box([x0, y1, BACK], [x1, y1 + 0.14, 0], "plaster", [0.7, 0.68, 0.64], { faces: "y", density: 13 }),
    box([x0, y0, BACK - 0.15], [x1, y1, BACK], look.wall[0], look.wall[1], { faces: "Z", density: 32 }),
    box([x0 - 0.1, y0, BACK], [x0, y1, 0], "plaster", look.side, { faces: "X", density: 18 }),
    box([x1, y0, BACK], [x1 + 0.1, y1, 0], "plaster", look.side, { faces: "x", density: 18 }),
    box([x0, y0, BACK], [x1, y0 + 0.1, BACK + 0.02], "plain", DARK, { faces: "ZY", density: 6 }),
    ...[middle - reach, middle + reach].map((x) => box([x - 0.06, y1 - 0.03, BACK + 0.7], [x + 0.06, y1 - 0.005, -0.5], "plain", [0, 0, 0], { emit: look.lamp })),
  ];
}

/** Desk with a screen, drawers and small things on it. `s` is -1 for the left side, 1 for the right. */
function desk(s: 1 | -1, y: number, top: Vec3): Box[] {
  const span = (a: number, b: number): [number, number] => (s > 0 ? [a, b] : [-b, -a]);
  const part = (x: [number, number], h: [number, number], z: [number, number], surface: Box["surface"], tint: Vec3, faces: string, density: number, rest: Partial<Box> = {}) => {
    const [a, b] = span(...x);
    return box([a, y + h[0], z[0]], [b, y + h[1], z[1]], surface, tint, { faces, density, ...rest });
  };
  const far = DESK.seatZ - 1.14;
  const near = DESK.seatZ - 0.36;
  const t = DESK.top;
  return [
    part([4.2, 7.9], [t - 0.045, t], [far, near], "walnut", top, "XxYyZ", 30),
    part([4.24, 4.3], [0, t - 0.045], [far + 0.05, near - 0.05], "metal", DARK, "XxZ", 8),
    part([7.3, 7.84], [0.02, t - 0.1], [far + 0.06, near - 0.06], "plain", [0.56, 0.52, 0.46], "XxZ", 16),
    part([6.78, 7.22], [t, t + 0.018], [near - 0.28, near - 0.14], "plain", [0.6, 0.61, 0.61], "YZXx", 14),
    part([4.34, 4.62], [t, t + 0.05], [near - 0.5, near - 0.16], "plain", [0.62, 0.55, 0.42], "YZXx", 12),
    part([DESK.screenX - DESK.screenW / 2, DESK.screenX + DESK.screenW / 2], [DESK.screenY - DESK.screenH / 2, DESK.screenY + DESK.screenH / 2], [DESK.screenZ - 0.02, DESK.screenZ], "plain", [0, 0, 0], "Z", 1, { emit: [1.5, 1.9, 2.0], proxy: true }),
    part([DESK.seatX - 0.24, DESK.seatX + 0.24], [0.1, 1.3], [DESK.seatZ - 0.25, DESK.seatZ + 0.25], "plain", [0.12, 0.13, 0.15], "Z", 1, { proxy: true }),
  ];
}

const up = ROWS[1].y0;
const shelf = (x0: number, x1: number, y: number, rows: number[], tint: Vec3, seed: number): Box[] => {
  const z0 = BACK + 0.02;
  const z1 = BACK + 0.34;
  const top = y + rows[rows.length - 1] + 0.42;
  return [
    box([x0 - 0.03, y, z0], [x0, top, z1], "walnut", tint, { faces: "XxZY", density: 10 }),
    box([x1, y, z0], [x1 + 0.03, top, z1], "walnut", tint, { faces: "XxZY", density: 10 }),
    box([x0, top - 0.03, z0], [x1, top, z1], "walnut", tint, { faces: "ZYy", density: 10 }),
    ...rows.flatMap((r, i) => [
      box([x0, y + r - 0.03, z0], [x1, y + r, z1], "walnut", tint, { faces: "ZYy", density: 10 }),
      ...books(x0, x1, y + r, z0 + 0.06, seed + i * 31, [[0.52, 0.16, 0.1], [0.6, 0.5, 0.34], [0.13, 0.22, 0.3], [0.64, 0.6, 0.54], [0.1, 0.24, 0.22]]),
    ]),
  ];
};

const all: Box[] = [
  // Rent Roll, Visitor Flow, Compliance, OfficeX, 52-Week PPM, Helpdesk
  ...shell(0, 1, { floor: ["oak", [0.38, 0.24, 0.14]], wall: ["plaster", [0.68, 0.54, 0.41]], side: [0.66, 0.55, 0.44], lamp: WARM }),
  ...shell(0, 0, { floor: ["marble", [0.66, 0.64, 0.6]], wall: ["travertine", [0.52, 0.47, 0.41]], side: [0.5, 0.46, 0.41], lamp: WARM }),
  ...shell(1, 1, { floor: ["carpet", [0.2, 0.25, 0.3]], wall: ["plaster", [0.3, 0.4, 0.47]], side: [0.4, 0.48, 0.53], lamp: NEUTRAL }),
  ...shell(1, 0, { floor: ["marble", [0.62, 0.6, 0.56]], wall: ["plaster", [0.1, 0.075, 0.05]], side: [0.3, 0.24, 0.18], lamp: WARM }),
  ...shell(2, 1, { floor: ["plain", [0.3, 0.32, 0.33]], wall: ["stone", [0.52, 0.53, 0.52]], side: [0.58, 0.6, 0.6], lamp: COOL }),
  ...shell(2, 0, { floor: ["oak", [0.36, 0.25, 0.16]], wall: ["plaster", [0.18, 0.4, 0.35]], side: [0.28, 0.48, 0.43], lamp: NEUTRAL }),

  // Rent Roll
  ...desk(-1, up, [0.34, 0.2, 0.11]),
  ...shelf(-4.9, -3.1, up, [0.5, 0.94, 1.38, 1.82], [0.34, 0.2, 0.11], 11),
  box([-8.3, up, BACK + 0.02], [-5.5, up + 0.7, BACK + 0.45], "walnut", [0.33, 0.19, 0.1], { faces: "ZYXx", density: 16 }),

  // Visitor Flow: gate cabinets, lifts behind
  ...LANES.map((x) => box([x - GATE.half, 0.02, GATE.z0], [x + GATE.half, GATE.height, GATE.z1], "plain", [0.085, 0.09, 0.1], { faces: "XxZzY", density: 15 })),
  ...[-7.1, -4.3].flatMap((x) => [
    box([x - 0.68, 0, BACK], [x + 0.68, 2.3, BACK + 0.07], "metal", DARK, { faces: "ZXxY", density: 9 }),
    box([x - 0.58, 0.01, BACK + 0.05], [x - 0.006, 2.2, BACK + 0.085], "metal", [0.36, 0.355, 0.35], { faces: "ZXx", density: 14 }),
    box([x + 0.006, 0.01, BACK + 0.05], [x + 0.58, 2.2, BACK + 0.085], "metal", [0.36, 0.355, 0.35], { faces: "ZXx", density: 14 }),
  ]),

  // Compliance: the board's frame, and a cabinet of files
  box([-1.0, up + 0.72, BACK], [2.3, up + 2.5, BACK + 0.05], "metal", DARK, { faces: "ZYyXx", density: 8 }),
  box([-1.0, up, BACK + 0.02], [2.3, up + 0.6, BACK + 0.5], "walnut", [0.3, 0.18, 0.1], { faces: "ZYXx", density: 16 }),

  // OfficeX: timber slats lit from above, a stone desk
  ...Array.from({ length: 33 }, (_, i) => box([-2.4 + i * 0.147, 0.1, BACK], [-2.33 + i * 0.147, 2.8, BACK + 0.07], "walnut", [0.33, 0.19, 0.105], { faces: "ZXx", density: 7 })),
  box([-2.3, 2.76, BACK + 0.2], [2.3, 2.79, BACK + 0.27], "plain", [0, 0, 0], { emit: [40, 27, 15] }),
  box([-1.5, 0, -2.9], [1.5, 0.95, -2.2], "marble", [0.66, 0.64, 0.6], { faces: "ZXxY", density: 20 }),

  // PPM: a plinth under the chiller, pump base, floor marking
  box([4.7, up, -3.75], [8.3, up + 0.14, -2.35], "plain", [0.42, 0.43, 0.42], { faces: "YZXx", density: 16 }),
  box([4.45, up, -2.16], [8.5, up + 0.004, -2.1], "plain", [0.75, 0.5, 0.05], { faces: "Y", density: 10 }),
  box([4.95, up + 0.14, -3.5], [8.05, up + 1.75, -2.6], "plain", [0.35, 0.4, 0.42], { proxy: true }),

  // Helpdesk
  ...desk(1, 0, [0.4, 0.26, 0.15]),
  ...shelf(3.1, 4.3, 0, [0.5, 0.94, 1.38], [0.36, 0.23, 0.13], 57),

  // Dark frame around the areas, with room for the signs
  ...[[2.85, 3.35], [6.2, 6.85]].map(([a, b]) => box([-9.6, a, 0], [9.6, b, 0.07], "plain", DARK, { faces: "ZYy", density: 5 })),
  box([-9.6, GROUND, 0], [9.6, 0, 0.07], "plain", DARK, { faces: "ZY", density: 5 }),
  ...[[-9.6, -8.6], [-2.8, -2.6], [2.6, 2.8], [8.6, 9.6]].flatMap(([a, b]) => ROWS.map((r) => box([a, r.y0, 0], [b, r.y1, 0.07], "plain", DARK, { faces: "ZXx", density: 5 }))),
  box([-9.6, 6.85, -0.5], [9.6, 9.5, 0], "plain", [0.02, 0.025, 0.03], { faces: "Z", density: 2 }),
  box([-13, GROUND - 0.3, 0], [13, GROUND, 13], "marble", [0.1, 0.105, 0.11], { faces: "Y", density: 7 }),
];

/** Each area is closed to the others, which the light baker uses to waste no rays. */
export const boxes: Box[] = all.map((b) => {
  const [x, y, z] = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
  return z > -0.05 || y > 6.5 ? b : { ...b, zone: (x < -2.7 ? 0 : x > 2.7 ? 2 : 1) + (y > 3.1 ? 3 : 0) };
});
