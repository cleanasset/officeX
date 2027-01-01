import * as THREE from "three";
import type { SurfaceMaps } from "./textures";

/**
 * People modelled as implicit surfaces: each garment and body part is a smooth blend of
 * tapered capsules and ellipsoids, meshed once, shaded with its own occlusion, and
 * attached to a skeleton. They are only ever seen from behind or the side, at a distance.
 */

type V = readonly [number, number, number];
type Sdf = (x: number, y: number, z: number) => number;

/* ── Distance functions ──────────────────────────────────────────────────── */

// Much faster than Math.hypot, which matters for a few million calls
const len2 = (x: number, y: number) => Math.sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);

const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);

/** Capsule whose radius changes from r1 at a to r2 at b. */
function limb(a: V, b: V, r1: number, r2: number): Sdf {
  const bx = b[0] - a[0];
  const by = b[1] - a[1];
  const bz = b[2] - a[2];
  const l2 = bx * bx + by * by + bz * bz;
  return (x, y, z) => {
    const px = x - a[0];
    const py = y - a[1];
    const pz = z - a[2];
    const h = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / l2));
    return len3(px - bx * h, py - by * h, pz - bz * h) - (r1 + (r2 - r1) * h);
  };
}

function ball(c: V, r: V): Sdf {
  return (x, y, z) => {
    const px = (x - c[0]) / r[0];
    const py = (y - c[1]) / r[1];
    const pz = (z - c[2]) / r[2];
    const k0 = len3(px, py, pz);
    const k1 = len3(px / r[0], py / r[1], pz / r[2]);
    return k1 === 0 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
  };
}

const blend = (k: number, ...parts: Sdf[]): Sdf => (x, y, z) => {
  let d = parts[0](x, y, z);
  for (let i = 1; i < parts.length; i++) d = smin(d, parts[i](x, y, z), k);
  return d;
};

const mixV = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const add = (a: V, x: number, y: number, z: number): V => [a[0] + x, a[1] + y, a[2] + z];

/* ── Meshing (surface nets) ──────────────────────────────────────────────── */

function polygonise(sdf: Sdf, lo: V, hi: V, cell: number) {
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1;
  const ny = Math.ceil((hi[1] - lo[1]) / cell) + 1;
  const nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
  const field = new Float32Array(nx * ny * nz).fill(1);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  // Only evaluate blocks the surface can pass through
  const S = 4;
  const reach = S * cell * 1.35;
  for (let k = 0; k < nz; k += S)
    for (let j = 0; j < ny; j += S)
      for (let i = 0; i < nx; i += S) {
        const c = sdf(lo[0] + (i + S / 2) * cell, lo[1] + (j + S / 2) * cell, lo[2] + (k + S / 2) * cell);
        const far = Math.abs(c) > reach;
        for (let kk = k; kk < Math.min(nz, k + S); kk++)
          for (let jj = j; jj < Math.min(ny, j + S); jj++)
            for (let ii = i; ii < Math.min(nx, i + S); ii++)
              field[at(ii, jj, kk)] = far ? c : sdf(lo[0] + ii * cell, lo[1] + jj * cell, lo[2] + kk * cell);
      }

  const positions: number[] = [];
  const index: number[] = [];
  const vertex = new Int32Array(nx * ny * nz).fill(-1);
  const corner = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const o = at(i, j, k);
        let inside = 0;
        for (let c = 0; c < 8; c++) if (field[o + corner[c]] < 0) inside++;
        if (inside === 0 || inside === 8) continue;
        let px = 0;
        let py = 0;
        let pz = 0;
        let n = 0;
        for (const [a, b] of edges) {
          const fa = field[o + corner[a]];
          const fb = field[o + corner[b]];
          if (fa < 0 === fb < 0) continue;
          const t = fa / (fa - fb);
          px += (a & 1) + ((b & 1) - (a & 1)) * t;
          py += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          pz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
          n++;
        }
        vertex[o] = positions.length / 3;
        positions.push(lo[0] + (i + px / n) * cell, lo[1] + (j + py / n) * cell, lo[2] + (k + pz / n) * cell);
        const axes: Array<[number, number, number, boolean]> = [
          [1, nx, nx * ny, j > 0 && k > 0],
          [nx, nx * ny, 1, i > 0 && k > 0],
          [nx * ny, 1, nx, i > 0 && j > 0],
        ];
        for (const [e, u, v, ok] of axes) {
          if (!ok || field[o] < 0 === field[o + e] < 0) continue;
          const a = vertex[o];
          const b = vertex[o - u];
          const c = vertex[o - u - v];
          const d = vertex[o - v];
          if (b < 0 || c < 0 || d < 0) continue;
          if (field[o] < 0) index.push(a, b, c, a, c, d);
          else index.push(a, c, b, a, d, c);
        }
      }
  return { positions: new Float32Array(positions), index };
}

/* ── Skeleton ────────────────────────────────────────────────────────────── */

export const BONES = [
  "pelvis", "spine", "chest", "neck", "head",
  "armL", "foreL", "handL", "armR", "foreR", "handR",
  "legL", "shinL", "footL", "legR", "shinR", "footR",
] as const;
export type BoneName = (typeof BONES)[number];
const PARENT: Record<BoneName, BoneName | null> = {
  pelvis: null, spine: "pelvis", chest: "spine", neck: "chest", head: "neck",
  armL: "chest", foreL: "armL", handL: "foreL", armR: "chest", foreR: "armR", handR: "foreR",
  legL: "pelvis", shinL: "legL", footL: "shinL", legR: "pelvis", shinR: "legR", footR: "shinR",
};
export type Joints = Record<BoneName, V> & { top: V; tipL: V; tipR: V; toeL: V; toeR: V };

const flip = (v: V): V => [-v[0], v[1], v[2]];

export const STANDING: Joints = {
  pelvis: [0, 0.93, 0], spine: [0, 1.06, -0.005], chest: [0, 1.25, -0.01], neck: [0, 1.415, -0.02], head: [0, 1.5, 0.0], top: [0, 1.66, 0.0],
  armL: [0.158, 1.365, -0.015], foreL: [0.212, 1.11, -0.03], handL: [0.242, 0.885, 0.01], tipL: [0.25, 0.73, 0.03],
  armR: [-0.158, 1.365, -0.015], foreR: [-0.212, 1.11, -0.03], handR: [-0.242, 0.885, 0.01], tipR: [-0.25, 0.73, 0.03],
  legL: [0.082, 0.9, 0], shinL: [0.09, 0.49, 0.012], footL: [0.09, 0.085, -0.02], toeL: [0.1, 0.03, 0.15],
  legR: [-0.082, 0.9, 0], shinR: [-0.09, 0.49, 0.012], footR: [-0.09, 0.085, -0.02], toeR: [-0.1, 0.03, 0.15],
};

const SEAT = {
  pelvis: [0, 0.56, -0.1] as V, spine: [0, 0.7, -0.115] as V, chest: [0, 0.89, -0.075] as V, neck: [0, 1.06, -0.03] as V, head: [0, 1.15, 0.012] as V, top: [0, 1.32, 0.02] as V,
  armL: [0.19, 1.005, -0.065] as V, foreL: [0.262, 0.775, 0.05] as V, handL: [0.17, 0.775, 0.3] as V, tipL: [0.14, 0.765, 0.45] as V,
  legL: [0.095, 0.53, -0.04] as V, shinL: [0.135, 0.52, 0.4] as V, footL: [0.13, 0.085, 0.4] as V, toeL: [0.145, 0.03, 0.57] as V,
};
export const SEATED: Joints = {
  ...SEAT,
  armR: flip(SEAT.armL), foreR: flip(SEAT.foreL), handR: flip(SEAT.handL), tipR: flip(SEAT.tipL),
  legR: flip(SEAT.legL), shinR: flip(SEAT.shinL), footR: flip(SEAT.footL), toeR: flip(SEAT.toeL),
};

export interface Outfit {
  top: THREE.Color;
  trousers: THREE.Color;
  shoes: THREE.Color;
  skin: THREE.Color;
  hair: THREE.Color;
  collar?: THREE.Color;
  /** How far a coat or jacket falls below the hips, metres. */
  coat?: number;
  longHair?: boolean;
  /** Shoulder and torso width, 1 is slim. */
  build: number;
}

interface Part {
  sdf: Sdf;
  cell: number;
  bones: BoneName[];
  kind: "cloth" | "skin" | "hair" | "leather";
  color: THREE.Color;
}

function parts(j: Joints, o: Outfit): Part[] {
  const w = o.build;
  const out: Part[] = [];
  const sides = ["L", "R"] as const;
  const seated = j.shinL[2] > 0.2;

  // Torso: ribcage, waist, hips and shoulders in one garment
  const ribs = mixV(j.spine, j.chest, 0.75);
  const torso = blend(
    0.09,
    ball(add(ribs, 0, 0.03, 0.005), [0.148 * w, 0.18, 0.108 * w]),
    ball(add(j.spine, 0, 0.0, 0.005), [0.122 * w, 0.14, 0.092 * w]),
    ball(add(j.pelvis, 0, 0.0, -0.005), [0.158 * w, 0.13, 0.118 * w]),
    limb(add(j.armL, -0.02, 0.0, 0), add(j.armR, 0.02, 0.0, 0), 0.056 * w, 0.056 * w),
    limb(add(j.neck, 0, -0.035, 0), add(j.neck, 0, 0.0, 0.004), 0.062, 0.056)
  );
  // Cloth is never perfectly smooth: long soft folds that gather at the waist
  const fold = (x: number, y: number, z: number) => {
    const a = Math.atan2(x, z + 0.001);
    return 0.0019 * Math.sin(a * 5 + y * 9) * Math.sin(y * 17 + x * 7) + 0.0008 * Math.sin(x * 47 + y * 31 + z * 23);
  };
  if (o.coat) {
    const fall = o.coat;
    const hem = j.pelvis[1] - fall;
    const flare = Math.min(1, fall / 0.36);
    const skirt: Sdf = (x, y, z) => {
      const t = Math.min(1, Math.max(0, (j.pelvis[1] + 0.02 - y) / (fall + 0.02)));
      const a = Math.atan2(x, z);
      const r = 0.135 * w + flare * t * (0.075 + 0.0085 * Math.sin(a * 9 + 0.6) + 0.006 * Math.sin(a * 5));
      const d = len2(x * 0.9, z * 1.16) - r;
      return smax(d * 0.9, Math.max(hem - y, y - j.pelvis[1] - 0.06), 0.02);
    };
    const belted = fall > 0.25;
    const belt: Sdf = (x, y, z) => (belted ? smax(torso(x, y, z) - 0.018, Math.abs(y - j.spine[1] - 0.005) - 0.02, 0.008) : 1);
    const coat: Sdf = (x, y, z) => smin(smin(torso(x, y, z) - 0.014, skirt(x, y, z), 0.05) + fold(x, y, z), belt(x, y, z), 0.006);
    out.push({ sdf: coat, cell: 0.0155, bones: ["pelvis", "spine", "chest", "legL", "legR"], kind: "cloth", color: o.top });
    // Turned-up collar
    const n = j.neck;
    const collar: Sdf = (x, y, z) => {
      const ring = Math.abs(len2(x, (z - n[2]) * 1.05) - 0.07 - (y - n[1]) * 0.28) - 0.008;
      return smax(ring, Math.abs(y - n[1] - 0.012) - 0.038, 0.012);
    };
    out.push({ sdf: collar, cell: 0.011, bones: ["chest", "neck"], kind: "cloth", color: o.top });
  } else {
    const shirt: Sdf = (x, y, z) => torso(x, y, z) - 0.01 + fold(x, y, z);
    out.push({ sdf: shirt, cell: 0.016, bones: ["pelvis", "spine", "chest"], kind: "cloth", color: o.top });
    if (o.collar) {
      const n = j.neck;
      const band: Sdf = (x, y, z) => smax(Math.abs(len2(x, z - n[2]) - 0.064) - 0.006, Math.abs(y - n[1] - 0.022) - 0.02, 0.006);
      out.push({ sdf: band, cell: 0.01, bones: ["chest", "neck"], kind: "cloth", color: o.collar });
    }
  }

  for (const s of sides) {
    const arm = j[`arm${s}`];
    const elbow = j[`fore${s}`];
    const wrist = j[`hand${s}`];
    const tip = j[`tip${s}`];
    const sign = s === "L" ? 1 : -1;
    const loose = o.coat ? 0.007 : 0.003;
    const sleeveEnd = mixV(elbow, wrist, 0.94);
    const sleeve = blend(0.03, limb(arm, elbow, 0.058 * w + loose, 0.045 * w + loose), limb(elbow, sleeveEnd, 0.045 * w + loose, 0.034 * w + loose * 1.6));
    out.push({
      sdf: (x, y, z) => sleeve(x, y, z) + 0.0017 * Math.sin(y * 62 + x * 30 * sign + z * 26),
      cell: 0.0135,
      bones: ["chest", `arm${s}`, `fore${s}`],
      kind: "cloth",
      color: o.top,
    });
    // Hand: palm, four fingers held together, thumb
    const knuckles = mixV(wrist, tip, 0.5);
    const finger = (k: number) => {
      const spread = (k - 1.5) * 0.0165;
      const sideways: V = seated ? [spread, 0, 0] : [0, 0, spread];
      const a = add(knuckles, ...sideways);
      const b = add(tip, sideways[0] * 0.9, (seated ? -0.012 : 0.012) + Math.abs(k - 1.3) * 0.006, sideways[2] * 0.9);
      return limb(a, b, 0.0088, 0.0068);
    };
    const thumbSide: V = seated ? [-0.035 * sign, -0.004, 0.02] : [-0.012 * sign, -0.02, 0.034];
    const hand = blend(
      0.014,
      limb(mixV(wrist, tip, -0.12), mixV(wrist, tip, 0.14), 0.0235, 0.0235),
      limb(mixV(wrist, tip, 0.2), knuckles, 0.027, 0.0235),
      finger(0), finger(1), finger(2), finger(3),
      limb(mixV(wrist, tip, 0.16), add(mixV(wrist, tip, 0.42), ...thumbSide), 0.012, 0.0085)
    );
    out.push({ sdf: hand, cell: 0.0078, bones: [`hand${s}`], kind: "skin", color: o.skin });

    const hip = j[`leg${s}`];
    const knee = j[`shin${s}`];
    const ankle = j[`foot${s}`];
    const toe = j[`toe${s}`];
    const leg = blend(0.05, limb(hip, knee, 0.088 * w, 0.06 * w), limb(knee, mixV(knee, ankle, 0.96), 0.06 * w, 0.047 * w), ball(hip, [0.1 * w, 0.1, 0.1 * w]));
    out.push({
      sdf: (x, y, z) => leg(x, y, z) + 0.0034 * Math.sin(y * 52 + z * 46 + x * 20),
      cell: 0.0155,
      bones: ["pelvis", `leg${s}`, `shin${s}`],
      kind: "cloth",
      color: o.trousers,
    });
    const shoe = blend(0.03, limb(add(ankle, 0, 0.05, 0), add(ankle, 0, -0.03, -0.012), 0.046, 0.046), limb(add(ankle, 0, -0.035, 0), toe, 0.044, 0.034));
    out.push({
      sdf: (x, y, z) => smax(shoe(x, y, z), 0.004 - y, 0.006),
      cell: 0.0115,
      bones: [`foot${s}`, `shin${s}`],
      kind: "leather",
      color: o.shoes,
    });
  }

  // Head
  const c = add(j.head, 0, 0.07, 0.008);
  const cranium = ball(add(c, 0, 0.012, -0.012), [0.0755, 0.094, 0.094]);
  const skull = blend(0.045, cranium, ball(add(c, 0, -0.052, 0.026), [0.053, 0.056, 0.062]), ball(add(c, 0, -0.01, 0.05), [0.055, 0.06, 0.042]));
  const face = blend(
    0.012,
    skull,
    limb(add(c, 0, -0.002, 0.088), add(c, 0, -0.033, 0.106), 0.0075, 0.0125),
    ball(add(c, 0, -0.064, 0.08), [0.022, 0.011, 0.012]),
    ball(add(c, 0, -0.09, 0.073), [0.02, 0.016, 0.016])
  );
  const sockets = blend(0.01, ball(add(c, 0.03, 0.002, 0.094), [0.018, 0.012, 0.016]), ball(add(c, -0.03, 0.002, 0.094), [0.018, 0.012, 0.016]));
  const ears = (side: number) => ball(add(c, 0.077 * side, -0.014, -0.006), [0.011, 0.03, 0.019]);
  const neck = limb(add(j.neck, 0, -0.03, -0.002), add(c, 0, -0.06, -0.018), 0.053 * (0.9 + 0.1 * w), 0.05);
  const head = blend(0.02, face, neck);
  out.push({
    sdf: (x, y, z) => Math.min(smax(head(x, y, z), -sockets(x, y, z), 0.014), ears(1)(x, y, z), ears(-1)(x, y, z)),
    cell: 0.0098,
    bones: ["head", "neck"],
    kind: "skin",
    color: o.skin,
  });

  // Hair follows the skull, cut away from the face
  const strands = (x: number, y: number, z: number) => 0.0011 * Math.sin(x * 150 + Math.sin(y * 16) * 1.6) + 0.0005 * Math.sin(x * 330 + z * 300);
  const hairline: Sdf = (x, y, z) => (z - c[2] - 0.052) * 0.86 - (y - c[1] - 0.05) * 0.95;
  if (o.longHair) {
    const fall = blend(
      0.06,
      ball(add(c, 0, 0.016, -0.018), [0.091, 0.104, 0.105]),
      limb(add(c, 0, -0.02, -0.06), add(j.neck, 0, 0.0, -0.085), 0.078, 0.072),
      limb(add(j.neck, 0, 0.0, -0.085), add(j.chest, 0, -0.01, -0.125), 0.07, 0.034),
      limb(add(c, 0.055, -0.01, -0.03), add(j.neck, 0.075, -0.02, -0.045), 0.04, 0.028),
      limb(add(c, -0.055, -0.01, -0.03), add(j.neck, -0.075, -0.02, -0.045), 0.04, 0.028)
    );
    out.push({
      sdf: (x, y, z) => smax(fall(x, y, z) + strands(x, y, z) * 1.3, hairline(x, y, z), 0.02),
      cell: 0.0105,
      bones: ["head", "neck", "chest"],
      kind: "hair",
      color: o.hair,
    });
  } else {
    const cap = blend(0.03, ball(add(c, 0, 0.02, -0.014), [0.0835, 0.1, 0.1]), ball(add(c, 0, -0.035, -0.06), [0.06, 0.05, 0.042]));
    const nape: Sdf = (_x, y, z) => c[1] - 0.088 - y + Math.max(0, z - c[2] + 0.02) * 0.95;
    out.push({
      sdf: (x, y, z) => smax(smax(cap(x, y, z) + strands(x, y, z) * 1.5, hairline(x, y, z), 0.014), nape(x, y, z), 0.016),
      cell: 0.0092,
      bones: ["head"],
      kind: "hair",
      color: o.hair,
    });
  }
  return out;
}

/* ── Assembly ────────────────────────────────────────────────────────────── */

function segment(j: Joints, b: BoneName): [V, V] {
  const end: Record<BoneName, V> = {
    pelvis: j.spine, spine: j.chest, chest: j.neck, neck: j.head, head: j.top,
    armL: j.foreL, foreL: j.handL, handL: j.tipL, armR: j.foreR, foreR: j.handR, handR: j.tipR,
    legL: j.shinL, shinL: j.footL, footL: j.toeL, legR: j.shinR, shinR: j.footR, footR: j.toeR,
  };
  return [j[b], end[b]];
}

export interface Figure {
  group: THREE.Group;
  bones: Record<BoneName, THREE.Bone>;
  rest: Record<BoneName, THREE.Vector3>;
}

export function buildFigure(joints: Joints, outfit: Outfit, fabric: SurfaceMaps): Figure {
  const group = new THREE.Group();
  const bones = {} as Record<BoneName, THREE.Bone>;
  const rest = {} as Record<BoneName, THREE.Vector3>;
  for (const name of BONES) {
    const bone = new THREE.Bone();
    const parent = PARENT[name];
    const p = joints[name];
    bone.position.set(p[0], p[1], p[2]);
    if (parent) {
      const q = joints[parent];
      bone.position.sub(new THREE.Vector3(q[0], q[1], q[2]));
      bones[parent].add(bone);
    } else group.add(bone);
    bones[name] = bone;
    rest[name] = bone.position.clone();
  }
  group.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(BONES.map((n) => bones[n]));

  // Mesh every part first, so each one knows its real extent
  const meshed = parts(joints, outfit).map((part) => {
    const lo: [number, number, number] = [9, 9, 9];
    const hi: [number, number, number] = [-9, -9, -9];
    for (const b of part.bones) {
      for (const p of segment(joints, b)) {
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], p[k] - 0.24);
          hi[k] = Math.max(hi[k], p[k] + 0.24);
        }
      }
    }
    const mesh = polygonise(part.sdf, lo, hi, part.cell);
    const box = [9, 9, 9, -9, -9, -9];
    for (let i = 0; i < mesh.positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        box[k] = Math.min(box[k], mesh.positions[i + k]);
        box[k + 3] = Math.max(box[k + 3], mesh.positions[i + k]);
      }
    }
    return { part, mesh, box };
  });
  const body = (x: number, y: number, z: number, within: number) => {
    let d = within;
    for (const { part, box: b } of meshed) {
      if (x < b[0] - d || y < b[1] - d || z < b[2] - d || x > b[3] + d || y > b[4] + d || z > b[5] + d) continue;
      d = Math.min(d, part.sdf(x, y, z));
    }
    return d;
  };

  for (const { part, mesh: shape } of meshed) {
    const { positions, index } = shape;
    const n = positions.length / 3;
    const normals = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const uvs = new Float32Array(n * 2);
    const skinIndex = new Uint16Array(n * 4);
    const skinWeight = new Float32Array(n * 4);
    const segments = part.bones.map((b) => ({ id: BONES.indexOf(b), d: limb(...segment(joints, b), 0, 0) }));
    const e = part.cell * 0.55;
    for (let i = 0; i < n; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      const z = positions[i * 3 + 2];
      let gx = part.sdf(x + e, y, z) - part.sdf(x - e, y, z);
      let gy = part.sdf(x, y + e, z) - part.sdf(x, y - e, z);
      let gz = part.sdf(x, y, z + e) - part.sdf(x, y, z - e);
      const l = len3(gx, gy, gz) || 1;
      gx /= l;
      gy /= l;
      gz /= l;
      normals.set([gx, gy, gz], i * 3);
      // Occlusion from the whole body, baked per vertex
      let ao = 1;
      for (const s of [0.03, 0.08, 0.16]) ao -= Math.max(0, s - body(x + gx * s, y + gy * s, z + gz * s, s)) * (s < 0.05 ? 6 : 2.1);
      ao = Math.min(1, Math.max(0.16, ao));
      colors.set([ao, ao, ao], i * 3);
      uvs.set([(Math.abs(gx) > 0.7 ? z : x) / fabric.tile, y / fabric.tile], i * 2);
      const near = segments.map((s) => ({ id: s.id, w: Math.pow(1 / (s.d(x, y, z) + 0.012), 5) })).sort((a, b) => b.w - a.w).slice(0, 4);
      const sum = near.reduce((a, b) => a + b.w, 0);
      near.forEach((b, k) => {
        skinIndex[i * 4 + k] = b.id;
        skinWeight[i * 4 + k] = b.w / sum;
      });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
    geometry.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
    geometry.setIndex(index);

    const material = new THREE.MeshStandardMaterial({ color: part.color, vertexColors: true });
    if (part.kind === "cloth") {
      material.map = fabric.map;
      material.normalMap = fabric.normalMap;
      material.normalScale.setScalar(0.5);
      material.roughness = 0.88;
    } else if (part.kind === "skin") {
      material.roughness = 0.52;
    } else if (part.kind === "leather") {
      material.roughness = 0.34;
    } else {
      // Hair: fine streaks of light and dark running down the strands
      material.roughness = 0.46;
      material.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vRest;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = position;");
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
            varying vec3 vRest;
            float hh(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
            float hn(vec2 p){ vec2 i = floor(p), f = fract(p); f *= f * (3.0 - 2.0 * f);
              return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }`
          )
          .replace(
            "#include <color_fragment>",
            `#include <color_fragment>
            float around = atan(vRest.x, -vRest.z + 0.02);
            float s1 = hn(vec2(around * 90.0 + sin(vRest.y * 11.0) * 1.6, vRest.y * 3.5));
            float s2 = hn(vec2(around * 260.0 + sin(vRest.y * 9.0) * 2.4, vRest.y * 5.0));
            float strand = s1 * 0.45 + s2 * 0.55;
            diffuseColor.rgb *= 0.62 + 0.76 * strand;`
          )
          .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(0.38, 0.62, strand);");
      };
    }
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.bind(skeleton, new THREE.Matrix4());
    group.add(mesh);
  }
  return { group, bones, rest };
}

/** Poses a standing figure mid-stride after walking `distance` metres; `amount` fades the gait in and out. */
export function walk(f: Figure, distance: number, amount: number) {
  const p = distance / 1.32;
  const swing = (phase: number) => {
    const c = ((phase % 1) + 1) % 1;
    const near = (at: number, w: number) => Math.exp(-((((c - at + 1.5) % 1) - 0.5) ** 2) / (w * w));
    return { hip: 0.42 * Math.cos(c * Math.PI * 2) + 0.05, knee: 0.1 + 1.05 * near(0.73, 0.13) + 0.16 * near(0.13, 0.08), foot: 0.5 * near(0.55, 0.09) - 0.22 * near(0.98, 0.07) };
  };
  for (const [side, offset] of [["L", 0], ["R", 0.5]] as const) {
    const s = swing(p + offset);
    f.bones[`leg${side}`].rotation.x = -s.hip * amount;
    f.bones[`shin${side}`].rotation.x = s.knee * amount;
    f.bones[`foot${side}`].rotation.x = (s.hip * 0.55 - s.knee * 0.35 + s.foot) * amount;
    const arm = Math.cos((p + offset + 0.5) * Math.PI * 2);
    f.bones[`arm${side}`].rotation.x = -(0.36 * arm + 0.04) * amount;
    f.bones[`fore${side}`].rotation.x = -(0.3 + 0.16 * arm) * amount - 0.12 * (1 - amount);
  }
  const sway = Math.cos(p * Math.PI * 2);
  f.bones.pelvis.position.y = f.rest.pelvis.y - (0.022 - 0.022 * Math.cos(p * Math.PI * 4)) * amount - 0.006 * amount;
  f.bones.pelvis.rotation.set(0.03 * amount, 0.1 * sway * amount, 0.03 * Math.sin(p * Math.PI * 2) * amount);
  f.bones.chest.rotation.set(0.03 * amount, -0.17 * sway * amount, 0);
  f.bones.head.rotation.y = 0.06 * sway * amount;
}
