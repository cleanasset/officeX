import { box, mirror, random, type Box, type Vec3 } from "../boxes";

/** Rent Roll film: an office building behind a gate. Metres; the gate is at z = 0, the building front at z = -9. */

export const FRONT = -9;
export const BACK = -13;
export const FLOOR = 0.12;
export const CEILING = 2.92;
const STONE: Vec3 = [0.4, 0.37, 0.33];
const DARK_METAL: Vec3 = [0.035, 0.037, 0.04];
const WARM_LIGHT: Vec3 = [30, 20.5, 11.5];
const NEUTRAL_LIGHT: Vec3 = [25, 22, 17.5];
/** Left hedge; the right one is its mirror image. */
export const HEDGE = { x0: -4.35, x1: -3.3, z0: -8.0, z1: -1.0, top: 0.78 };
export const SCREEN_LIGHT: Vec3 = [1.5, 1.9, 2.1];

/** Where things stand, for the parts that are not boxes. Owner side is mirrored. */
export const DESK = { seatX: -2.42, seatZ: -9.98, screenX: -1.2, screenY: 1.33, screenZ: -10.82, screenW: 1.54, screenH: 0.72, top: 0.86 };

export function books(x0: number, x1: number, y: number, z0: number, seed: number, palette: Vec3[]): Box[] {
  const rnd = random(seed);
  const out: Box[] = [];
  let x = x0 + 0.02;
  while (x < x1 - 0.05) {
    if (rnd() < 0.09) {
      x += 0.05 + rnd() * 0.16;
      continue;
    }
    const w = 0.022 + rnd() * 0.032;
    const h = 0.19 + rnd() * 0.11;
    const d = 0.15 + rnd() * 0.06;
    const c = palette[Math.floor(rnd() * palette.length)];
    const k = 0.7 + rnd() * 0.5;
    out.push(box([x, y, z0], [x + w, y + h, z0 + d], "plain", [c[0] * k, c[1] * k, c[2] * k], { faces: "ZYXx", density: 1 }));
    x += w + 0.002;
  }
  return out;
}

function shelving(x0: number, x1: number, rows: number[], tint: Vec3, seed: number, palette: Vec3[]): Box[] {
  const z0 = BACK + 0.02;
  const z1 = BACK + 0.34;
  const top = rows[rows.length - 1] + 0.42;
  const out: Box[] = [
    box([x0 - 0.03, FLOOR, z0], [x0, top, z1], "walnut", tint, { faces: "XxZY", density: 14 }),
    box([x1, FLOOR, z0], [x1 + 0.03, top, z1], "walnut", tint, { faces: "XxZY", density: 14 }),
    box([x0, top - 0.03, z0], [x1, top, z1], "walnut", tint, { faces: "ZYy", density: 14 }),
  ];
  rows.forEach((y, i) => {
    out.push(box([x0, y - 0.03, z0], [x1, y, z1], "walnut", tint, { faces: "ZYy", density: 14 }));
    out.push(...books(x0, x1, y, z0 + 0.06, seed + i * 31, palette));
  });
  return out;
}

const tenantSide: Box[] = [
  // Shell
  box([-3.35, 0, BACK], [-0.16, FLOOR, FRONT], "oak", [0.36, 0.22, 0.13], { faces: "YZ", density: 34 }),
  box([-3.5, FLOOR, BACK], [-3.35, CEILING, FRONT], "plaster", [0.66, 0.55, 0.44], { faces: "X", density: 26 }),
  box([-3.5, FLOOR, BACK - 0.15], [-0.16, CEILING, BACK], "plaster", [0.66, 0.53, 0.41], { faces: "Z", density: 30 }),
  box([-3.35, CEILING, BACK], [-0.16, CEILING + 0.1, FRONT], "plaster", [0.74, 0.7, 0.64], { faces: "y", density: 20 }),
  box([-3.35, FLOOR, BACK], [-0.16, FLOOR + 0.1, BACK + 0.018], "plain", [0.6, 0.56, 0.5], { faces: "ZY", density: 12 }),
  // Ceiling lights
  box([-2.75, CEILING - 0.03, -11.9], [-2.62, CEILING - 0.005, -9.8], "plain", [0, 0, 0], { emit: WARM_LIGHT }),
  box([-0.95, CEILING - 0.03, -11.9], [-0.82, CEILING - 0.005, -9.8], "plain", [0, 0, 0], { emit: WARM_LIGHT }),
  // Desk
  box([-3.05, DESK.top - 0.045, -11.12], [-0.42, DESK.top, -10.34], "oak", [0.43, 0.27, 0.15], { faces: "XxYyZ", density: 40 }),
  box([-3.02, FLOOR, -11.06], [-2.97, DESK.top - 0.045, -10.4], "metal", DARK_METAL, { faces: "XxZ", density: 10 }),
  box([-0.5, FLOOR, -11.06], [-0.45, DESK.top - 0.045, -10.4], "metal", DARK_METAL, { faces: "XxZ", density: 10 }),
  box([-1.0, FLOOR + 0.02, -11.02], [-0.56, DESK.top - 0.1, -10.45], "plain", [0.62, 0.57, 0.5], { faces: "XxZY", density: 24 }),
  // On the desk
  box([-2.66, DESK.top, -10.62], [-2.22, DESK.top + 0.018, -10.48], "plain", [0.62, 0.63, 0.63], { faces: "YZXx", density: 20 }),
  box([-0.84, DESK.top, -10.72], [-0.6, DESK.top + 0.03, -10.42], "plain", [0.5, 0.17, 0.09], { faces: "YZXx", density: 16 }),
  box([-0.82, DESK.top + 0.03, -10.7], [-0.61, DESK.top + 0.055, -10.44], "plain", [0.72, 0.68, 0.6], { faces: "YZXx", density: 16 }),
  box([-3.0, DESK.top, -11.0], [-2.78, DESK.top + 0.3, -10.72], "plain", [0.58, 0.5, 0.38], { faces: "YZXx", density: 16 }),
  // Shelf, picture and low cabinet on the back wall
  ...shelving(-3.2, -1.75, [0.5, 0.94, 1.38, 1.82], [0.34, 0.2, 0.11], 11, [
    [0.52, 0.16, 0.1],
    [0.6, 0.5, 0.34],
    [0.13, 0.22, 0.3],
    [0.64, 0.6, 0.54],
    [0.42, 0.26, 0.08],
    [0.1, 0.12, 0.13],
  ]),
  box([-1.45, 1.28, BACK], [-0.5, 2.02, BACK + 0.035], "metal", DARK_METAL, { faces: "ZYyXx", density: 8 }),
  box([-1.5, FLOOR, BACK + 0.02], [-0.45, 0.72, BACK + 0.44], "walnut", [0.33, 0.19, 0.1], { faces: "ZYXx", density: 22 }),
  // Rug
  box([-3.0, FLOOR, -11.9], [-0.9, FLOOR + 0.014, -9.25], "carpet", [0.46, 0.33, 0.25], { faces: "YZ", density: 30 }),
  // Person and chair, so they shade the desk and floor
  box([DESK.seatX - 0.2, 0.5, DESK.seatZ - 0.16], [DESK.seatX + 0.22, 1.42, DESK.seatZ + 0.16], "plain", [0.2, 0.25, 0.35], { proxy: true }),
  box([DESK.seatX - 0.25, FLOOR + 0.06, DESK.seatZ - 0.3], [DESK.seatX + 0.25, 0.56, DESK.seatZ + 0.24], "plain", [0.05, 0.05, 0.05], { proxy: true }),
  // Screen glow
  box(
    [DESK.screenX - DESK.screenW / 2, DESK.screenY - DESK.screenH / 2, DESK.screenZ - 0.02],
    [DESK.screenX + DESK.screenW / 2, DESK.screenY + DESK.screenH / 2, DESK.screenZ],
    "plain",
    [0, 0, 0],
    { emit: SCREEN_LIGHT, proxy: true }
  ),
];

const ownerSide: Box[] = [
  box([0.16, 0, BACK], [3.35, FLOOR, FRONT], "carpet", [0.16, 0.19, 0.19], { faces: "YZ", density: 34 }),
  box([3.35, FLOOR, BACK], [3.5, CEILING, FRONT], "plaster", [0.3, 0.42, 0.39], { faces: "x", density: 26 }),
  box([0.16, FLOOR, BACK - 0.15], [3.5, CEILING, BACK], "plaster", [0.22, 0.33, 0.31], { faces: "Z", density: 30 }),
  box([0.16, CEILING, BACK], [3.35, CEILING + 0.1, FRONT], "plaster", [0.72, 0.73, 0.7], { faces: "y", density: 20 }),
  box([0.16, FLOOR, BACK], [3.35, FLOOR + 0.1, BACK + 0.018], "plain", [0.1, 0.12, 0.12], { faces: "ZY", density: 12 }),
  box([2.62, CEILING - 0.03, -11.9], [2.75, CEILING - 0.005, -9.8], "plain", [0, 0, 0], { emit: NEUTRAL_LIGHT }),
  box([0.82, CEILING - 0.03, -11.9], [0.95, CEILING - 0.005, -9.8], "plain", [0, 0, 0], { emit: NEUTRAL_LIGHT }),
  // Executive desk
  box([0.42, DESK.top - 0.06, -11.16], [3.05, DESK.top, -10.3], "walnut", [0.24, 0.13, 0.075], { faces: "XxYyZ", density: 40 }),
  box([2.93, FLOOR, -11.1], [3.02, DESK.top - 0.06, -10.36], "walnut", [0.24, 0.13, 0.075], { faces: "XxZ", density: 16 }),
  box([0.45, FLOOR, -11.1], [0.54, DESK.top - 0.06, -10.36], "walnut", [0.24, 0.13, 0.075], { faces: "XxZ", density: 16 }),
  box([2.22, DESK.top, -10.62], [2.66, DESK.top + 0.018, -10.48], "plain", [0.06, 0.06, 0.065], { faces: "YZXx", density: 20 }),
  box([0.6, DESK.top, -10.78], [0.92, DESK.top + 0.02, -10.4], "plain", [0.07, 0.09, 0.09], { faces: "YZXx", density: 16 }),
  // Slatted wall behind, with a picture of the property
  ...Array.from({ length: 17 }, (_, i) =>
    box([1.92 + i * 0.084, FLOOR + 0.1, BACK], [1.965 + i * 0.084, CEILING, BACK + 0.045], "walnut", [0.33, 0.18, 0.1], {
      faces: "ZXx",
      density: 8,
    })
  ),
  box([0.48, 1.16, BACK], [1.66, 2.06, BACK + 0.04], "metal", [0.42, 0.3, 0.14], { faces: "ZYyXx", density: 8 }),
  box([0.45, FLOOR, BACK + 0.02], [1.7, 0.76, BACK + 0.46], "walnut", [0.24, 0.13, 0.075], { faces: "ZYXx", density: 22 }),
  box([0.62, 0.76, BACK + 0.14], [0.78, 1.0, BACK + 0.3], "plain", [0.55, 0.4, 0.16], { faces: "ZYXx", density: 14 }),
  box([0.88, 0.76, BACK + 0.14], [0.98, 0.92, BACK + 0.28], "plain", [0.62, 0.62, 0.6], { faces: "ZYXx", density: 14 }),
  ...[
    box([DESK.seatX - 0.2, 0.5, DESK.seatZ - 0.16], [DESK.seatX + 0.22, 1.42, DESK.seatZ + 0.16], "plain", [0.05, 0.06, 0.08], { proxy: true }),
    box([DESK.seatX - 0.27, FLOOR + 0.06, DESK.seatZ - 0.3], [DESK.seatX + 0.27, 0.56, DESK.seatZ + 0.24], "plain", [0.05, 0.05, 0.05], { proxy: true }),
    box(
      [DESK.screenX - DESK.screenW / 2, DESK.screenY - DESK.screenH / 2, DESK.screenZ - 0.02],
      [DESK.screenX + DESK.screenW / 2, DESK.screenY + DESK.screenH / 2, DESK.screenZ],
      "plain",
      [0, 0, 0],
      { emit: SCREEN_LIGHT, proxy: true }
    ),
  ].map(mirror),
];

const outside: Box[] = [
  // Paving: fine light texels where the windows spill, coarse further out
  box([-13, -0.3, FRONT], [13, 0, 8], "paving", [0.13, 0.13, 0.135], { faces: "Y", density: 11 }),
  box([-60, -0.3, -20], [-13, 0, 24], "paving", [0.13, 0.13, 0.135], { faces: "Y", density: 1 }),
  box([13, -0.3, -20], [60, 0, 24], "paving", [0.13, 0.13, 0.135], { faces: "Y", density: 1 }),
  box([-13, -0.3, 8], [13, 0, 24], "paving", [0.13, 0.13, 0.135], { faces: "Y", density: 2 }),
  // Building front at street level
  box([-0.16, 0, BACK], [0.16, CEILING, FRONT + 0.1], "stone", STONE, { faces: "ZXx", density: 24 }),
  ...[
    box([-3.72, 0, BACK], [-3.35, CEILING, FRONT + 0.1], "stone", STONE, { faces: "ZXx", density: 24 }),
    box([-13, 0, FRONT - 0.3], [-3.72, CEILING, FRONT], "stone", STONE, { faces: "Z", density: 14 }),
    // Strip lights washing the stone from the ground
    box([-5.3, 0.01, FRONT + 0.07], [-4.3, 0.04, FRONT + 0.12], "plain", [0, 0, 0], { emit: [88, 54, 27] }),
    box([-8.1, 0.01, FRONT + 0.07], [-7.1, 0.04, FRONT + 0.12], "plain", [0, 0, 0], { emit: [88, 54, 27] }),
    box([-10.9, 0.01, FRONT + 0.07], [-9.9, 0.04, FRONT + 0.12], "plain", [0, 0, 0], { emit: [88, 54, 27] }),
    // Path lights and hedges
    ...[-2.1, -4.6, -7.1].flatMap((z) => [
      box([-2.84, 0, z - 0.07], [-2.7, 0.5, z + 0.07], "metal", DARK_METAL, { faces: "XxZzY", density: 9 }),
      box([-2.83, 0.5, z - 0.06], [-2.71, 0.57, z + 0.06], "plain", [0, 0, 0], { emit: [62, 38, 19] }),
      box([-2.85, 0.57, z - 0.08], [-2.69, 0.6, z + 0.08], "metal", DARK_METAL, { faces: "XxZzY", density: 9 }),
    ]),
    box([HEDGE.x0, 0, HEDGE.z0], [HEDGE.x1, HEDGE.top, HEDGE.z1], "plain", [0.05, 0.08, 0.03], { proxy: true }),
    // Uplights along the boundary wall
    ...[-4.6, -7.4, -10.2, -13, -15.8, -18.6, -21.4].map((x) => box([x - 0.16, 0.02, 0.27], [x + 0.16, 0.05, 0.36], "plain", [0, 0, 0], { emit: [150, 90, 44] })),
    // Boundary wall and gate pillars
    box([-26, 0, -0.17], [-2.7, 1.7, 0.17], "stone", STONE, { faces: "ZzY", density: 14 }),
    box([-26, 1.7, -0.23], [-2.72, 1.8, 0.23], "plain", [0.34, 0.32, 0.29], { faces: "ZzYy", density: 6 }),
    box([-2.72, 0, -0.33], [-2.06, 2.9, 0.33], "stone", STONE, { faces: "XxZz", density: 18 }),
    box([-2.8, 0, -0.41], [-1.98, 0.3, 0.41], "plain", [0.34, 0.32, 0.29], { faces: "XxZzY", density: 12 }),
    box([-2.82, 2.9, -0.43], [-1.96, 3.03, 0.43], "plain", [0.34, 0.32, 0.29], { faces: "XxZzYy", density: 12 }),
    box([-2.74, 3.03, -0.35], [-2.04, 3.1, 0.35], "plain", [0.34, 0.32, 0.29], { faces: "XxZzY", density: 12 }),
  ].flatMap((b) => [b, mirror(b)]),
  // Dark band above the offices, carries the two names
  box([-13, CEILING, FRONT - 0.3], [13, 3.62, FRONT + 0.16], "metal", [0.05, 0.053, 0.056], { faces: "ZyY", density: 9 }),
  // The building above and behind, only to block the sky
  box([-13, 3.62, -24], [13, 10.3, FRONT - 0.05], "plain", [0.05, 0.05, 0.05], { proxy: true }),
];

export const boxes: Box[] = [...tenantSide, ...ownerSide, ...outside];
