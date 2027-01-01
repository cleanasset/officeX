/**
 * The fixed parts of a film set, described as boxes. Both the browser scene and
 * scripts/bake-film-light.ts read them: the script ray-traces the light falling on every
 * visible face into films/light/<name>.webp. After changing a layout, bake again.
 */

export type Vec3 = [number, number, number];
export type Surface = "paving" | "stone" | "plaster" | "panel" | "oak" | "walnut" | "carpet" | "marble" | "travertine" | "metal" | "plain";
/** X = +x face, x = -x face, and so on. */
type Face = "X" | "x" | "Y" | "y" | "Z" | "z";

export interface Box {
  min: Vec3;
  max: Vec3;
  surface: Surface;
  /** Linear albedo. */
  tint: Vec3;
  /** Radiance. Emitters light the bake and are drawn glowing. */
  emit?: Vec3;
  /** Only blocks light in the bake (people, chairs); drawn separately. */
  proxy?: boolean;
  /** Faces that are ever seen. Others get no light texels. */
  faces?: string;
  /** Closed-off area. Lamps with a zone only light boxes of the same zone, or of none. */
  zone?: number;
  /** Light texels per metre. */
  density?: number;
}

export const LIGHTMAP_SIZE = 1024;
/** Brightest irradiance the 8-bit light map can hold. */
export const LIGHTMAP_RANGE = 9;

export const box = (min: Vec3, max: Vec3, surface: Surface, tint: Vec3, rest: Partial<Box> = {}): Box => ({
  min,
  max,
  surface,
  tint,
  ...rest,
});

/** Mirrors a box across x = 0. */
export const mirror = (b: Box): Box => ({
  ...b,
  min: [-b.max[0], b.min[1], b.min[2]],
  max: [-b.min[0], b.max[1], b.max[2]],
  faces: b.faces?.replace(/[Xx]/g, (f) => (f === "X" ? "x" : "X")),
});

/** Small deterministic random so the bake and the browser agree. */
export function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ── Light map packing ───────────────────────────────────────────────────── */

export interface Patch {
  box: number;
  face: Face;
  /** Texel rectangle, without its one-texel border. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/** In-plane axes (u, v) and normal axis for a face. */
export const FACE_AXES: Record<Face, { u: 0 | 1 | 2; v: 0 | 1 | 2; n: 0 | 1 | 2; sign: 1 | -1 }> = {
  X: { u: 2, v: 1, n: 0, sign: 1 },
  x: { u: 2, v: 1, n: 0, sign: -1 },
  Y: { u: 0, v: 2, n: 1, sign: 1 },
  y: { u: 0, v: 2, n: 1, sign: -1 },
  Z: { u: 0, v: 1, n: 2, sign: 1 },
  z: { u: 0, v: 1, n: 2, sign: -1 },
};

export function packLightmap(boxes: Box[], size = LIGHTMAP_SIZE): Patch[] {
  const patches: Patch[] = [];
  boxes.forEach((b, i) => {
    if (b.proxy || b.emit) return;
    for (const face of (b.faces ?? "XxYyZz") as Iterable<string>) {
      const a = FACE_AXES[face as Face];
      const d = b.density ?? 16;
      patches.push({
        box: i,
        face: face as Face,
        x: 0,
        y: 0,
        w: Math.max(2, Math.ceil((b.max[a.u] - b.min[a.u]) * d)),
        h: Math.max(2, Math.ceil((b.max[a.v] - b.min[a.v]) * d)),
      });
    }
  });
  // Shelf packing, tallest first
  let x = 0;
  let y = 0;
  let row = 0;
  for (const p of [...patches].sort((a, b) => b.h - a.h || b.w - a.w)) {
    if (x + p.w + 2 > size) {
      x = 0;
      y += row;
      row = 0;
    }
    p.x = x + 1;
    p.y = y + 1;
    x += p.w + 2;
    row = Math.max(row, p.h + 2);
  }
  if (y + row > size) throw new Error(`Light map is full: needs ${y + row} of ${size} rows`);
  return patches;
}
