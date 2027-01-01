import { box, type Box, type Vec3 } from "../boxes";

/**
 * Visitor film: the lobby of an office tower. Metres; visitors walk towards -z, the speed
 * gates stand around z = -3 and the lifts are on the back wall.
 */

export const HALL = { x: 9, back: -12, front: 12, height: 5 };
/** Centre line of each gate cabinet; visitors pass between them. */
export const CABINETS = [-1.83, -0.61, 0.61, 1.83];
export const GATE = { z0: -3.85, z1: -2.15, height: 0.98, half: 0.12, wing: -3.0 };
export const LIFTS = [-3.6, -1.2, 1.2, 3.6];
export const DESK = { x0: -7.9, x1: -4.3, z0: -4.5, z1: -3.7, height: 1.08 };
/** Hanging light rings: x, y, z, radius. */
export const RINGS: Array<[number, number, number, number]> = [[0.2, 3.75, -6.9, 1.45], [1.9, 3.25, -8.3, 0.95], [-1.9, 4.1, -5.4, 0.8]];

const WHITE: Vec3 = [0.7, 0.68, 0.645];
const STONE: Vec3 = [0.5, 0.455, 0.4];
const WALNUT: Vec3 = [0.3, 0.175, 0.1];
const DARK: Vec3 = [0.04, 0.042, 0.046];
const STEEL: Vec3 = [0.36, 0.355, 0.35];
const LINE: Vec3 = [15, 12.4, 9.4];

const { x: X, back: ZB, front: ZF, height: H } = HALL;

const slats = Array.from({ length: 34 }, (_, i) => {
  const x = DESK.x0 - 0.7 + i * 0.145;
  return box([x, 0.02, -6.42], [x + 0.075, 3.5, -6.34], "walnut", WALNUT, { faces: "ZXx", density: 7 });
});

const rings = RINGS.flatMap(([x, y, z, r]) =>
  Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * Math.PI * 2;
    const px = x + Math.cos(a) * r;
    const pz = z + Math.sin(a) * r;
    const s = r * 0.19;
    return box([px - s / 2, y - 0.02, pz - s / 2], [px + s / 2, y + 0.02, pz + s / 2], "plain", [0, 0, 0], { emit: [10, 8.1, 5.9], proxy: true });
  })
);

export const boxes: Box[] = [
  // Shell
  box([-X, -0.3, ZB], [X, 0, ZF], "marble", WHITE, { faces: "Y", density: 15 }),
  box([-X, H, ZB], [X, H + 0.2, ZF], "plaster", [0.62, 0.61, 0.59], { faces: "y", density: 7 }),
  box([-X - 0.2, 0, ZB], [-X, H, ZF], "travertine", STONE, { faces: "X", density: 8 }),
  box([-X, 0, ZB - 0.2], [X, H, ZB], "travertine", STONE, { faces: "Z", density: 13 }),
  box([-X, 0, ZF], [X, H, ZF + 0.2], "plaster", STONE, { faces: "z", density: 2 }),
  box([-X, 0, ZB], [X, 0.12, ZB + 0.03], "plain", DARK, { faces: "ZY", density: 5 }),
  // Glazed side: sill and columns, evening light comes in between
  box([X - 0.25, 0, ZB], [X, 0.3, ZF], "marble", WHITE, { faces: "xY", density: 7 }),
  ...[-11.8, -8.4, -5, -1.6, 1.8, 5.2, 8.6].map((z) => box([X - 0.3, 0, z - 0.16], [X, H, z + 0.16], "metal", DARK, { faces: "xZz", density: 6 })),
  // Free-standing columns
  ...[[-3.55, -7.6], [5.1, -7.6], [-3.55, 3.4], [5.1, 3.4]].map(([x, z]) => box([x - 0.36, 0, z - 0.36], [x + 0.36, H, z + 0.36], "travertine", [0.52, 0.49, 0.45], { faces: "XxZz", density: 12 })),
  // Long ceiling lights
  ...[-2.7, 2.7].map((x) => box([x - 0.06, H - 0.05, ZB + 0.6], [x + 0.06, H - 0.01, ZF - 1], "plain", [0, 0, 0], { emit: LINE })),
  ...[-6.3, 6.6].map((x) => box([x - 0.05, H - 0.05, ZB + 1.5], [x + 0.05, H - 0.01, ZF - 2], "plain", [0, 0, 0], { emit: [11, 9.1, 6.9] })),
  // Light washing the lift wall from above
  box([-5.2, H - 0.16, ZB + 0.16], [5.2, H - 0.12, ZB + 0.24], "plain", [0, 0, 0], { emit: [30, 20, 11.5] }),
  // Lifts
  ...LIFTS.flatMap((x) => [
    box([x - 0.68, 0, ZB], [x + 0.68, 2.52, ZB + 0.07], "metal", DARK, { faces: "ZXxY", density: 9 }),
    box([x - 0.58, 0.01, ZB + 0.05], [x - 0.006, 2.42, ZB + 0.085], "metal", STEEL, { faces: "ZXx", density: 14 }),
    box([x + 0.006, 0.01, ZB + 0.05], [x + 0.58, 2.42, ZB + 0.085], "metal", STEEL, { faces: "ZXx", density: 14 }),
  ]),
  // Reception: timber wall, stone desk, glow along the floor
  box([DESK.x0 - 0.8, 0, -6.62], [DESK.x1 + 0.3, 3.55, -6.42], "plain", [0.07, 0.05, 0.035], { faces: "ZXY", density: 8 }),
  ...slats,
  box([DESK.x0 - 0.6, 3.56, -6.55], [DESK.x1 + 0.1, 3.59, -6.5], "plain", [0, 0, 0], { emit: [34, 22, 12] }),
  box([DESK.x0, 0.09, DESK.z0], [DESK.x1, DESK.height - 0.05, DESK.z1], "marble", [0.66, 0.64, 0.6], { faces: "ZXx", density: 18 }),
  box([DESK.x0 - 0.05, DESK.height - 0.05, DESK.z0 - 0.3], [DESK.x1 + 0.05, DESK.height, DESK.z1 + 0.06], "walnut", WALNUT, { faces: "ZXxYy", density: 16 }),
  box([DESK.x0 + 0.1, 0.03, DESK.z1 - 0.06], [DESK.x1 - 0.1, 0.06, DESK.z1 - 0.02], "plain", [0, 0, 0], { emit: [70, 46, 26] }),
  // Gate cabinets
  ...CABINETS.map((x) => box([x - GATE.half, 0.02, GATE.z0], [x + GATE.half, GATE.height, GATE.z1], "plain", [0.085, 0.09, 0.1], { faces: "XxZzY", density: 15 })),
  // Planters and a seat by the windows
  ...[-9.6, -4.9, 0.4].map((z) => box([6.9, 0, z - 0.55], [8.3, 0.5, z + 0.55], "stone", [0.3, 0.29, 0.275], { faces: "xXZzY", density: 12 })),
  box([6.3, 0.16, -3.2], [8.2, 0.42, -2.3], "carpet", [0.16, 0.22, 0.21], { faces: "xXZzY", density: 14 }),
  box([7.95, 0.42, -3.2], [8.2, 0.82, -2.3], "carpet", [0.16, 0.22, 0.21], { faces: "xZzY", density: 12 }),
  // People, for their shade on the floor
  box([-0.2, 0, -5.55], [0.2, 1.7, -5.25], "plain", [0.05, 0.06, 0.08], { proxy: true }),
  box([1.3, 0, -7.3], [1.66, 1.62, -7.05], "plain", [0.3, 0.28, 0.25], { proxy: true }),
  ...rings,
];
