import * as THREE from "three";

/** Procedural surfaces, drawn once on the GPU into tiling colour, normal and roughness maps. */

export interface SurfaceMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  /** Metres covered by one tile. */
  tile: number;
}

const NOISE = /* glsl */ `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float grid(vec2 p){ uvec2 q = uvec2(ivec2(p)) * uvec2(1597334673u, 3812015801u); uint n = (q.x ^ q.y) * 1597334673u; n ^= n >> 15; return float(n & 0xffffffu) / 16777215.0; }
vec2 hash2(vec2 p){ return vec2(hash(p), hash(p + 17.13)); }
// Value noise that repeats every "per" cells, so textures tile
float vnoise(vec2 p, float per){
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = grid(mod(i, per)), b = grid(mod(i + vec2(1, 0), per));
  float c = grid(mod(i + vec2(0, 1), per)), d = grid(mod(i + vec2(1, 1), per));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p, float per){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p, per); p *= 2.0; per *= 2.0; a *= 0.5; }
  return s;
}
// Distance to the joints of a running bond; id identifies the unit
float bond(vec2 uv, vec2 n, float offset, out vec2 id){
  vec2 p = uv * n;
  float row = floor(p.y);
  p.x += offset * mod(row, 2.0);
  id = vec2(mod(floor(p.x), n.x), row);
  vec2 f = fract(p);
  vec2 d = min(f, 1.0 - f) / n;
  return min(d.x, d.y);
}
`;

interface Recipe {
  size: number;
  tile: number;
  /** How strongly height turns into slope. */
  relief: number;
  /** GLSL body writing c (linear colour multiplier around 1), h (height) and r (roughness) from uv. */
  code: string;
}

const RECIPES: Record<string, Recipe> = {
  paving: {
    size: 1024,
    tile: 2.4,
    relief: 5,
    code: /* glsl */ `
      vec2 id; float d = bond(uv, vec2(4.0, 4.0), 0.5, id);
      float joint = smoothstep(0.0008, 0.0035, d);
      float grain = vnoise(uv * 420.0, 420.0), grit = vnoise(uv * 180.0, 180.0);
      float cloud = fbm(uv * 5.0, 5.0);
      float tone = 0.86 + 0.28 * hash(id + 3.0);
      c = vec3(tone) * (0.72 + 0.5 * cloud) * (0.86 + 0.28 * grain) * mix(0.42, 1.0, joint);
      c *= mix(vec3(1.0, 0.985, 0.96), vec3(0.96, 0.985, 1.02), hash(id + 9.0));
      h = joint * 0.55 + 0.045 * grit + 0.03 * grain + 0.1 * hash(id) + 0.1 * cloud;
      r = mix(0.9, 0.5 + 0.22 * cloud + 0.1 * grain, joint);
    `,
  },
  stone: {
    size: 1024,
    tile: 2.4,
    relief: 7,
    code: /* glsl */ `
      vec2 id; float d = bond(uv, vec2(3.0, 6.0), 0.5, id);
      float joint = smoothstep(0.001, 0.005, d);
      vec2 q = uv * 7.0 + hash2(id) * 7.0;
      float rough = fbm(q, 1e5);
      float veins = pow(1.0 - abs(2.0 * fbm(uv * 6.0 + rough * 0.7, 1e5) - 1.0), 7.0);
      float pits = smoothstep(0.66, 0.9, vnoise(uv * 110.0, 110.0));
      float tone = 0.84 + 0.32 * hash(id + 1.7);
      c = vec3(tone) * (0.74 + 0.5 * rough) * (1.0 - 0.14 * veins) * (1.0 - 0.25 * pits) * mix(0.4, 1.0, joint);
      c *= mix(vec3(1.05, 1.0, 0.93), vec3(0.97, 0.99, 1.02), hash(id + 5.0));
      h = joint * 0.6 + 0.5 * rough - 0.08 * pits + 0.12 * hash(id + 2.0);
      r = mix(0.95, 0.62 + 0.3 * rough, joint);
    `,
  },
  oak: {
    size: 1024,
    tile: 1.5,
    relief: 1.6,
    code: /* glsl */ `
      vec2 id; float d = bond(uv.yx, vec2(1.0, 10.0), 0.37, id);
      float joint = smoothstep(0.0003, 0.0014, d);
      vec2 o = hash2(id) * 40.0;
      float warp = fbm(vec2(uv.x * 14.0, uv.y * 1.6) + o, 1e5);
      float rings = 0.5 + 0.5 * sin((uv.x * 130.0 + warp * 26.0) + o.x);
      float fibre = vnoise(vec2(uv.x * 620.0, uv.y * 16.0) + o, 1e5);
      float tone = 0.72 + 0.5 * hash(id + 4.0);
      c = vec3(tone) * mix(vec3(0.74, 0.68, 0.6), vec3(1.12, 1.08, 1.02), rings * 0.55 + 0.45 * warp) * (0.86 + 0.24 * fibre) * mix(0.25, 1.0, joint);
      h = joint * 0.5 + 0.05 * fibre + 0.04 * rings;
      r = 0.34 + 0.2 * fibre + 0.1 * warp;
    `,
  },
  walnut: {
    size: 512,
    tile: 1.2,
    relief: 1.0,
    code: /* glsl */ `
      float warp = fbm(vec2(uv.x * 2.0, uv.y * 9.0), 1e5);
      float rings = 0.5 + 0.5 * sin(uv.y * 92.0 + warp * 30.0);
      float fibre = vnoise(vec2(uv.x * 14.0, uv.y * 460.0), 1e5);
      c = mix(vec3(0.62, 0.55, 0.5), vec3(1.25, 1.18, 1.08), rings * 0.5 + 0.5 * warp) * (0.84 + 0.3 * fibre);
      h = 0.06 * fibre + 0.03 * rings;
      r = 0.36 + 0.18 * fibre;
    `,
  },
  carpet: {
    size: 512,
    tile: 0.8,
    relief: 4,
    code: /* glsl */ `
      float loops = vnoise(uv * 190.0, 190.0), tuft = vnoise(uv * 64.0, 64.0);
      float cloud = fbm(uv * 4.0, 4.0);
      c = vec3(0.62 + 0.5 * loops + 0.16 * tuft) * (0.86 + 0.28 * cloud);
      h = 0.5 * loops + 0.2 * tuft;
      r = 0.95;
    `,
  },
  travertine: {
    size: 1024,
    tile: 2.4,
    relief: 1.6,
    code: /* glsl */ `
      vec2 id; float d = bond(uv, vec2(2.0, 4.0), 0.5, id);
      float joint = smoothstep(0.0004, 0.0018, d);
      vec2 q = vec2(uv.x * 1.6, uv.y * 15.0) + hash2(id) * 13.0;
      float band = fbm(q + fbm(uv * 4.0, 1e5) * 1.4, 1e5);
      float streak = smoothstep(0.62, 0.8, fbm(q * vec2(2.2, 3.4), 1e5));
      float grain = vnoise(uv * 300.0, 300.0);
      c = mix(vec3(0.84, 0.8, 0.74), vec3(1.12, 1.09, 1.04), band) * (1.0 - 0.13 * streak) * (0.97 + 0.05 * grain);
      c *= mix(0.5, 1.0, joint) * (0.94 + 0.12 * hash(id + 2.0));
      h = joint * 0.4 - 0.12 * streak + 0.05 * band;
      r = mix(0.8, 0.4 + 0.2 * streak, joint);
    `,
  },
  marble: {
    size: 1024,
    tile: 2.4,
    relief: 0.5,
    code: /* glsl */ `
      vec2 id; float d = bond(uv, vec2(2.0, 2.0), 0.0, id);
      float joint = smoothstep(0.0002, 0.0009, d);
      vec2 q = uv * 2.4 + hash2(id) * 9.0;
      float warp = fbm(q * 1.7, 1e5), cloud = fbm(q + warp * 1.4, 1e5);
      float broad = pow(1.0 - abs(2.0 * fbm(q * 0.9 + warp * 1.5 + 3.1, 1e5) - 1.0), 16.0);
      float fine = pow(1.0 - abs(2.0 * vnoise(q * 5.1 + warp * 5.0, 1e5) - 1.0), 22.0);
      c = mix(vec3(0.92, 0.91, 0.895), vec3(1.05, 1.045, 1.03), cloud);
      c = mix(c, vec3(0.5, 0.48, 0.46), broad * 0.62 + fine * 0.28);
      c *= mix(0.55, 1.0, joint) * (0.97 + 0.06 * hash(id + 2.0));
      h = joint * 0.3;
      r = mix(0.5, 0.075 + 0.05 * cloud, joint);
    `,
  },
  plaster: {
    size: 512,
    tile: 2.0,
    relief: 1.2,
    code: /* glsl */ `
      float a = fbm(uv * 6.0, 6.0), b = vnoise(uv * 150.0, 150.0);
      c = vec3(0.93 + 0.12 * a + 0.03 * b);
      h = 0.25 * a + 0.05 * b;
      r = 0.9;
    `,
  },
  fabric: {
    size: 512,
    tile: 0.16,
    relief: 3,
    code: /* glsl */ `
      vec2 p = uv * 64.0; float over = mod(floor(p.x) + floor(p.y), 2.0);
      vec2 f = fract(p) - 0.5;
      float yarn = over > 0.5 ? cos(f.y * 3.0) : cos(f.x * 3.0);
      float fuzz = vnoise(uv * 300.0, 300.0), cloud = fbm(uv * 8.0, 8.0);
      c = vec3(0.78 + 0.2 * yarn + 0.14 * fuzz) * (0.88 + 0.24 * cloud);
      h = 0.6 * yarn + 0.2 * fuzz;
      r = 0.9;
    `,
  },
};

export type SurfaceName = keyof typeof RECIPES;

export async function bakeSurfaces(renderer: THREE.WebGLRenderer, names: readonly string[]) {
  const camera = new THREE.Camera();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geometry);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());

  const draw = (material: THREE.ShaderMaterial, size: number, mode: number, type: THREE.TextureDataType) => {
    const target = new THREE.WebGLRenderTarget(size, size, {
      type,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      anisotropy,
    });
    material.uniforms.uMode.value = mode;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    return target.texture;
  };

  const jobs = names.map((name) => {
    const recipe = RECIPES[name];
    const size = recipe.size * 2;
    const material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: { uMode: { value: 0 }, uTexel: { value: 1 / size }, uRelief: { value: recipe.relief } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform float uMode, uTexel, uRelief;
        ${NOISE}
        void surface(vec2 uv, out vec3 c, out float h, out float r){ ${recipe.code} }
        void main(){
          vec3 c; float h, r;
          surface(vUv, c, h, r);
          if (uMode < 0.5) { gl_FragColor = vec4(c, 1.0); return; }
          if (uMode > 1.5) { gl_FragColor = vec4(1.0, r, 0.0, 1.0); return; }
          vec3 t; float hx, hy, q;
          surface(fract(vUv + vec2(uTexel, 0.0)), t, hx, q);
          surface(fract(vUv + vec2(0.0, uTexel)), t, hy, q);
          gl_FragColor = vec4(normalize(vec3((h - hx) * uRelief, (h - hy) * uRelief, 1.0)) * 0.5 + 0.5, 1.0);
        }`,
    });
    return { name, recipe, size, material };
  });
  // Let the driver compile every recipe at the same time
  if (jobs.length === 0) return { maps: {} as Record<string, SurfaceMaps> };
  const all = new THREE.Scene();
  for (const job of jobs) all.add(new THREE.Mesh(geometry, job.material));
  await renderer.compileAsync(all, camera);

  const maps = {} as Record<string, SurfaceMaps>;
  for (const { name, recipe, size, material } of jobs) {
    mesh.material = material;
    maps[name] = {
      map: draw(material, size, 0, THREE.HalfFloatType),
      normalMap: draw(material, size, 1, THREE.UnsignedByteType),
      roughnessMap: draw(material, size, 2, THREE.UnsignedByteType),
      tile: recipe.tile,
    };
    material.dispose();
  }
  renderer.setRenderTarget(null);
  geometry.dispose();
  return { maps };
}

/** Canvas helper for signs and screens. */
export function paint(width: number, height: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 16;
  return texture;
}
