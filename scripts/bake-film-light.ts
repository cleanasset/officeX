/**
 * Ray-traces the light on the fixed parts of a hero film into one light map.
 *
 *   node --experimental-strip-types scripts/bake-film-light.ts <film> [samples]
 *   e.g. rent-roll 300
 *
 * Path tracing with light sampling over axis-aligned boxes, three bounces, spread over
 * most CPU cores. Reads films/<film>/layout.ts and writes
 * films/light/<film>.webp (sRGB-encoded irradiance / LIGHTMAP_RANGE).
 */
import { registerHooks } from "node:module";
import { availableParallelism } from "node:os";
import { mkdirSync, statSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

// The app imports without file extensions; Node needs them
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith(".")) return next(`${specifier}.ts`, context);
      throw error;
    }
  },
});

const film: string = isMainThread ? process.argv[2] : workerData.film;
if (!film) throw new Error("Which film? For example: rent-roll");
const root = new URL("../films/", import.meta.url);
const { FACE_AXES, LIGHTMAP_RANGE, LIGHTMAP_SIZE, packLightmap, random } = await import(new URL("boxes.ts", root).href);
const { boxes: BOXES } = await import(new URL(`${film}/layout.ts`, root).href);

const SIZE = LIGHTMAP_SIZE;
const N = BOXES.length;
const B = new Float64Array(N * 6);
BOXES.forEach((b, i) => {
  for (let k = 0; k < 3; k++) {
    B[i * 6 + k] = b.min[k];
    B[i * 6 + 3 + k] = b.max[k];
  }
});

// Each emitter: pick a face by area, then a point on it
const lights = BOXES.flatMap((b, i) => {
  if (!b.emit) return [];
  const s = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
  const areas = [s[1] * s[2], s[1] * s[2], s[0] * s[2], s[0] * s[2], s[0] * s[1], s[0] * s[1]];
  const area = areas.reduce((a, c) => a + c, 0);
  const centre = [0, 1, 2].map((k) => (b.max[k] + b.min[k]) / 2);
  return [{ i, b, s, areas, area, centre, power: area * (b.emit[0] + b.emit[1] + b.emit[2]) }];
});
const weights = new Float64Array(lights.length);

// Evening sky: deep blue overhead, a warm band low on one side
function sky(x: number, y: number, z: number): [number, number, number] {
  if (y < 0) return [0, 0, 0];
  const up = Math.sqrt(y);
  const warm = Math.pow(1 - up, 3) * (0.55 - 0.45 * x + 0.2 * z);
  return [0.045 + 0.09 * (1 - up) + 0.4 * warm, 0.085 + 0.11 * (1 - up) + 0.19 * warm, 0.175 + 0.15 * (1 - up) + 0.08 * warm];
}

const hit = { i: -1, t: 0, axis: 0, sign: 0 };
function trace(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number, any: boolean) {
  const ix = 1 / dx;
  const iy = 1 / dy;
  const iz = 1 / dz;
  let best = far;
  hit.i = -1;
  for (let i = 0, k = 0; i < N; i++, k += 6) {
    const x1 = (B[k] - ox) * ix;
    const x2 = (B[k + 3] - ox) * ix;
    const y1 = (B[k + 1] - oy) * iy;
    const y2 = (B[k + 4] - oy) * iy;
    const z1 = (B[k + 2] - oz) * iz;
    const z2 = (B[k + 5] - oz) * iz;
    const nx = x1 < x2 ? x1 : x2;
    const ny = y1 < y2 ? y1 : y2;
    const nz = z1 < z2 ? z1 : z2;
    const near = Math.max(nx, ny, nz);
    const exit = Math.min(x1 > x2 ? x1 : x2, y1 > y2 ? y1 : y2, z1 > z2 ? z1 : z2);
    if (near < exit && near > 1e-4 && near < best) {
      best = near;
      hit.i = i;
      hit.t = near;
      hit.axis = near === nx ? 0 : near === ny ? 1 : 2;
      if (any) return true;
    }
  }
  if (hit.i >= 0) hit.sign = (hit.axis === 0 ? dx : hit.axis === 1 ? dy : dz) < 0 ? 1 : -1;
  return hit.i >= 0;
}

/** Irradiance at a point. Recursion carries the bounces. */
function irradiance(p: number[], n: number, sign: number, rnd: () => number, depth: number, out: number[], zone?: number) {
  // Direct light from one emitter, mostly picked among those that matter here
  let total = 0;
  for (let i = 0; i < lights.length; i++) {
    const c = lights[i].centre;
    const d2 = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2;
    const lamp = lights[i].b.zone;
    total += weights[i] = zone !== undefined && lamp !== undefined && lamp !== zone ? 0 : lights[i].power / (d2 + 0.15);
  }
  let pick = rnd() * total;
  let at = 0;
  while (at < lights.length - 1 && (pick -= weights[at]) > 0) at++;
  const l = lights[at];
  const chance = weights[at] / total;
  let a = rnd() * l.area;
  let f = 0;
  while (f < 5 && a > l.areas[f]) a -= l.areas[f++];
  const la = f >> 1;
  const q = [0, 1, 2].map((k) => l.b.min[k] + rnd() * l.s[k]);
  const ls = f % 2 === 0 ? 1 : -1;
  q[la] = ls > 0 ? l.b.max[la] + 1e-3 : l.b.min[la] - 1e-3;
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const r2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const r = Math.sqrt(r2);
  const cosP = (d[n] * sign) / r;
  const cosL = (-d[la] * ls) / r;
  if (cosP > 0 && cosL > 0 && !trace(p[0], p[1], p[2], d[0] / r, d[1] / r, d[2] / r, r - 2e-3, true)) {
    const g = (cosP * cosL * l.area) / (Math.max(r2, 0.004) * chance);
    for (let k = 0; k < 3; k++) out[k] += l.b.emit![k] * g;
  }
  // One bounce in a cosine-weighted direction
  const phi = rnd() * Math.PI * 2;
  const u = rnd();
  const s = Math.sqrt(u);
  const v = [0, 0, 0];
  v[n] = Math.sqrt(1 - u) * sign;
  v[(n + 1) % 3] = Math.cos(phi) * s;
  v[(n + 2) % 3] = Math.sin(phi) * s;
  if (!trace(p[0], p[1], p[2], v[0], v[1], v[2], 1e9, false)) {
    const e = sky(v[0], v[1], v[2]);
    for (let k = 0; k < 3; k++) out[k] += e[k] * Math.PI;
    return;
  }
  const b = BOXES[hit.i];
  if (b.emit || depth >= 3) return; // emitters were already counted by light sampling
  const t = hit.t;
  const axis = hit.axis;
  const side = hit.sign;
  const h = [p[0] + v[0] * t, p[1] + v[1] * t, p[2] + v[2] * t];
  h[axis] += side * 1e-3;
  const e = [0, 0, 0];
  irradiance(h, axis, side, rnd, depth + 1, e, b.zone);
  for (let k = 0; k < 3; k++) out[k] += e[k] * b.tint[k];
}

const patches = packLightmap(BOXES);

if (!isMainThread) {
  const { id, count, samples } = workerData as { id: number; count: number; samples: number };
  const rnd = random(1000 + id);
  const texels: number[] = [];
  let index = 0;
  for (const p of patches) {
    const b = BOXES[p.box];
    const a = FACE_AXES[p.face];
    const side = a.sign;
    for (let y = 0; y < p.h; y++) {
      for (let x = 0; x < p.w; x++) {
        if (index++ % count !== id) continue;
        const sum = [0, 0, 0];
        for (let s = 0; s < samples; s++) {
          const pos = [0, 0, 0];
          pos[a.u] = b.min[a.u] + ((x + rnd()) / p.w) * (b.max[a.u] - b.min[a.u]);
          pos[a.v] = b.min[a.v] + ((y + rnd()) / p.h) * (b.max[a.v] - b.min[a.v]);
          pos[a.n] = side > 0 ? b.max[a.n] + 1e-3 : b.min[a.n] - 1e-3;
          const e = [0, 0, 0];
          irradiance(pos, a.n, side, rnd, 0, e, BOXES[p.box].zone);
          for (let k = 0; k < 3; k++) sum[k] += Math.min(e[k], 14);
        }
        texels.push(p.x + x, p.y + y, sum[0] / samples, sum[1] / samples, sum[2] / samples);
      }
    }
  }
  parentPort!.postMessage(new Float32Array(texels));
} else {
  const samples = Number(process.argv[3] ?? 300);
  const count = Math.max(1, availableParallelism() - 6);
  const started = Date.now();
  const used = patches.reduce((a, p) => a + p.w * p.h, 0);
  console.log(`${N} boxes, ${patches.length} faces, ${used} texels (${Math.round((used / SIZE / SIZE) * 100)}% of map), ${samples} samples, ${count} workers`);
  const image = new Float32Array(SIZE * SIZE * 3);
  await Promise.all(
    Array.from(
      { length: count },
      (_, id) =>
        new Promise<void>((resolve, reject) => {
          const w = new Worker(fileURLToPath(import.meta.url), { workerData: { film, id, count, samples }, execArgv: ["--experimental-strip-types", "--no-warnings"] });
          w.on("error", reject);
          w.on("message", (t: Float32Array) => {
            for (let i = 0; i < t.length; i += 5) image.set(t.subarray(i + 2, i + 5), (t[i + 1] * SIZE + t[i]) * 3);
            resolve();
          });
        })
    )
  );
  // Edge-keeping smoothing inside each face, three rounds reaching further each time
  let out = image;
  for (const step of [1, 2, 4]) {
    const from = out;
    out = new Float32Array(from);
    for (const p of patches) {
      if (p.w < 7 || p.h < 7) continue;
      const at = (x: number, y: number, k: number) =>
        from[((p.y + Math.min(p.h - 1, Math.max(0, y))) * SIZE + p.x + Math.min(p.w - 1, Math.max(0, x))) * 3 + k];
      const lum = (x: number, y: number) => Math.log(at(x, y, 0) * 0.3 + at(x, y, 1) * 0.55 + at(x, y, 2) * 0.15 + 0.01);
      for (let y = 0; y < p.h; y++) {
        for (let x = 0; x < p.w; x++) {
          const here = lum(x, y);
          const sum = [0, 0, 0];
          let weight = 0;
          for (let j = -2; j <= 2; j++) {
            for (let i = -2; i <= 2; i++) {
              const xx = x + i * step;
              const yy = y + j * step;
              if (xx < 0 || yy < 0 || xx >= p.w || yy >= p.h) continue;
              const w = Math.exp(-(i * i + j * j) / 2.6 - ((lum(xx, yy) - here) / (0.42 / step ** 0.5)) ** 2);
              for (let k = 0; k < 3; k++) sum[k] += at(xx, yy, k) * w;
              weight += w;
            }
          }
          for (let k = 0; k < 3; k++) out[((p.y + y) * SIZE + p.x + x) * 3 + k] = sum[k] / weight;
        }
      }
    }
  }
  // A border round every face, so bilinear filtering never picks up a neighbour
  for (const p of patches) {
    for (let y = -1; y <= p.h; y++) {
      for (let x = -1; x <= p.w; x++) {
        if (x >= 0 && y >= 0 && x < p.w && y < p.h) continue;
        const src = ((p.y + Math.min(p.h - 1, Math.max(0, y))) * SIZE + p.x + Math.min(p.w - 1, Math.max(0, x))) * 3;
        const dst = ((p.y + y) * SIZE + p.x + x) * 3;
        for (let k = 0; k < 3; k++) out[dst + k] = out[src + k];
      }
    }
  }
  const rnd = random(5);
  const bytes = new Uint8Array(SIZE * SIZE * 3);
  let peak = 0;
  for (let i = 0; i < bytes.length; i++) {
    peak = Math.max(peak, out[i]);
    const v = Math.min(1, out[i] / LIGHTMAP_RANGE);
    const srgb = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    bytes[i] = Math.min(255, Math.floor(srgb * 255 + rnd()));
  }
  const dir = fileURLToPath(new URL("../films/light/", import.meta.url));
  mkdirSync(dir, { recursive: true });
  const file = `${dir}${film}.webp`;
  await sharp(bytes, { raw: { width: SIZE, height: SIZE, channels: 3 } }).webp({ quality: 92, smartSubsample: true, effort: 6 }).toFile(file);
  console.log(`peak ${peak.toFixed(1)}, ${Math.round(statSync(file).size / 1024)} KB, ${((Date.now() - started) / 1000).toFixed(1)} s`);
}
