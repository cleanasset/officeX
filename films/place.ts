import * as THREE from "three";
import { FACE_AXES, LIGHTMAP_RANGE, LIGHTMAP_SIZE, packLightmap, random, type Box } from "./boxes";
import type { FilmContext } from "./engine";

/** Building kit shared by the films: sky, ray-traced surfaces, windows, wet ground, planting. */

/* ── Sky ─────────────────────────────────────────────────────────────────── */

export const GLSL_NOISE = /* glsl */ `
float n2h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
// Whole-number hash for noise grids: neighbouring cells always agree, on every graphics card
float n2i(vec2 p){ uvec2 q = uvec2(ivec2(p)) * uvec2(1597334673u, 3812015801u); uint n = (q.x ^ q.y) * 1597334673u; n ^= n >> 15; return float(n & 0xffffffu) / 16777215.0; }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(n2i(i), n2i(i + vec2(1, 0)), f.x), mix(n2i(i + vec2(0, 1)), n2i(i + vec2(1, 1)), f.x), f.y); }
float nfbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * n2(p); p = mat2(0.80, 0.60, -0.60, 0.80) * p * 2.03 + 11.7; a *= 0.5; } return s; }
`;

/** Blue hour: deep blue above, a last warm band low behind the building. */
export const GLSL_SKY = /* glsl */ `
vec3 duskSky(vec3 d){
  float h = max(d.y, 0.0);
  float back = 0.5 - 0.5 * d.z;
  vec3 zenith = vec3(0.030, 0.072, 0.165), mid = vec3(0.105, 0.195, 0.330), low = vec3(0.430, 0.370, 0.390), glow = vec3(1.55, 0.74, 0.32);
  vec3 c = mix(mid, zenith, smoothstep(0.05, 0.62, h));
  c = mix(low, c, smoothstep(0.0, 0.25, h));
  c += glow * pow(1.0 - h, 11.0) * (0.10 + 0.34 * back) * (0.72 + 0.28 * d.x);
  return c;
}
`;

/** `height` above 1 keeps the warm band closer to the horizon. */
export function makeSky(height = 1) {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(120, 32, 20),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p; }`,
      fragmentShader: /* glsl */ `
        varying vec3 vDir; ${GLSL_NOISE} ${GLSL_SKY}
        void main(){
          vec3 d = normalize(vDir);
          vec3 c = duskSky(normalize(vec3(d.x, d.y * ${height.toFixed(2)}, d.z)));
          vec2 p = d.xz / max(d.y + 0.16, 0.05);
          p += 0.55 * vec2(nfbm(p * 0.8 + 21.0), nfbm(p * 0.8 + 47.0));
          float cloud = smoothstep(0.44, 0.84, nfbm(p * vec2(0.5, 1.5) + 3.0)) * smoothstep(0.02, 0.2, d.y);
          vec3 lit = mix(vec3(0.13, 0.155, 0.23), vec3(1.05, 0.52, 0.34), pow(1.0 - max(d.y, 0.0), 5.0) * (0.35 + 0.65 * (0.5 - 0.5 * d.z)));
          c = mix(c, lit, cloud * 0.62);
          vec2 sp = d.xz / (d.y + 0.35) * 62.0, si = floor(sp), sf = fract(sp) - 0.3 - 0.4 * vec2(n2h(si + 3.0), n2h(si + 8.0));
          float star = step(0.955, n2h(si)) * smoothstep(0.075, 0.0, length(sf)) * smoothstep(0.12, 0.5, d.y) * (1.0 - cloud);
          gl_FragColor = vec4(c + star * (0.25 + 0.6 * n2h(si + 5.0)), 1.0);
        }`,
    })
  );
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  return sky;
}

/** Image-based light taken from a scene (usually the sky plus a few glowing cards). */
export function environmentFrom(renderer: THREE.WebGLRenderer, scene: THREE.Scene, position = new THREE.Vector3()) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0, 0.1, 200, { position });
  pmrem.dispose();
  return target.texture;
}

/* ── Surfaces with ray-traced light ──────────────────────────────────────── */

export async function loadLight(context: FilmContext, name: string) {
  const light = await context.load(`/light/${name}.webp`);
  light.flipY = false;
  light.colorSpace = THREE.SRGBColorSpace;
  light.channel = 1;
  light.generateMipmaps = false;
  light.minFilter = THREE.LinearFilter;
  return light;
}

/** Adds fine relief to baked light, and a soft mirror image of the ceiling lights on polished tops. */
function patchRoom(material: THREE.MeshBasicMaterial, normalMap: THREE.Texture, relief: number, gloss: number, strips: THREE.Vector4[], ceiling: number, stripColor: THREE.Color[]) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tRelief = { value: normalMap };
    shader.uniforms.uRelief = { value: relief };
    shader.uniforms.uGloss = { value: gloss };
    shader.uniforms.uCeiling = { value: ceiling };
    shader.uniforms.uStrips = { value: strips };
    shader.uniforms.uStripColor = { value: stripColor };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAt; varying vec3 vFace;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = (modelMatrix * vec4(position, 1.0)).xyz; vFace = normal;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vAt; varying vec3 vFace; uniform sampler2D tRelief; uniform float uRelief, uGloss, uCeiling;
        uniform vec4 uStrips[${strips.length}]; uniform vec3 uStripColor[${strips.length}];
        float soft(float v, float a, float b, float w){ return smoothstep(a - w, a + w, v) * (1.0 - smoothstep(b - w, b + w, v)); }`
      )
      .replace(
        "#include <opaque_fragment>",
        `vec3 relief = texture2D(tRelief, vMapUv).xyz * 2.0 - 1.0;
        outgoingLight *= 1.0 + uRelief * (relief.y * 0.7 + relief.x * 0.5);
        vec3 eye = normalize(vAt - cameraPosition);
        vec3 n = normalize(vFace + (abs(vFace.y) > 0.5 ? vec3(relief.x, 0.0, relief.y) : vec3(relief.x, relief.y, 0.0)) * 0.05);
        float fresnel = 0.035 + 0.965 * pow(1.0 - max(dot(-eye, n), 0.0), 5.0);
        if (uGloss > 0.0 && vFace.y > 0.5) {
          vec3 r = reflect(eye, n);
          float t = (uCeiling - vAt.y) / max(r.y, 0.02);
          vec3 q = vAt + r * t; float w = 0.03 + t * 0.055;
          vec3 s = vec3(0.0);
          for (int i = 0; i < ${strips.length}; i++) s += uStripColor[i] * soft(q.x, uStrips[i].x, uStrips[i].y, w) * soft(q.z, uStrips[i].z, uStrips[i].w, w * 1.6) / (1.0 + t * 0.9);
          outgoingLight += s * fresnel * uGloss;
        }
        #include <opaque_fragment>`
      );
  };
}

export interface PlaceOptions {
  light: THREE.Texture;
  /** True when moving lamps should also light this box; false for enclosed rooms. */
  open(box: Box): boolean;
  /** Ceiling height used for reflections of emitters in polished tops. */
  ceiling: number;
}

/** Turns layout boxes into a handful of meshes, one per surface. */
export function placeBoxes(context: FilmContext, boxes: Box[], options: PlaceOptions) {
  const group = new THREE.Group();
  const patches = packLightmap(boxes);
  const buckets = new Map<string, { position: number[]; normal: number[]; uv: number[]; uv1: number[]; color: number[]; index: number[] }>();
  const corner: Array<[number, number]> = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (const p of patches) {
    const b = boxes[p.box];
    const key = `${options.open(b) ? "open" : "room"}:${b.surface}`;
    let k = buckets.get(key);
    if (!k) buckets.set(key, (k = { position: [], normal: [], uv: [], uv1: [], color: [], index: [] }));
    const a = FACE_AXES[p.face];
    const tile = context.surfaces[b.surface]?.tile ?? 1;
    const base = k.position.length / 3;
    for (const [s, t] of corner) {
      const v = [0, 0, 0];
      v[a.u] = s ? b.max[a.u] : b.min[a.u];
      v[a.v] = t ? b.max[a.v] : b.min[a.v];
      v[a.n] = a.sign > 0 ? b.max[a.n] : b.min[a.n];
      const n = [0, 0, 0];
      n[a.n] = a.sign;
      k.position.push(...v);
      k.normal.push(...n);
      k.uv.push(v[a.u] / tile, v[a.v] / tile);
      k.uv1.push((p.x + s * p.w) / LIGHTMAP_SIZE, (p.y + t * p.h) / LIGHTMAP_SIZE);
      k.color.push(...b.tint);
    }
    // u x v points along +n for X? Work it out once per face instead of remembering
    const e = [0, 0, 0];
    const f = [0, 0, 0];
    e[a.u] = 1;
    f[a.v] = 1;
    const facing = (e[1] * f[2] - e[2] * f[1]) + (e[2] * f[0] - e[0] * f[2]) + (e[0] * f[1] - e[1] * f[0]);
    if (facing * a.sign > 0) k.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else k.index.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  const glowing = boxes.filter((b) => b.emit && !b.proxy);
  const overhead = glowing.filter((b) => Math.abs(b.max[1] - options.ceiling) < 0.1).slice(0, 8);
  const strips = overhead.map((b) => new THREE.Vector4(b.min[0], b.max[0], b.min[2], b.max[2]));
  const stripColor = overhead.map((b) => new THREE.Color(...b.emit!).multiplyScalar(0.5));
  while (strips.length < 1) {
    strips.push(new THREE.Vector4());
    stripColor.push(new THREE.Color(0));
  }

  const meshes: Record<string, THREE.Mesh> = {};
  for (const [key, k] of buckets) {
    const [where, surface] = key.split(":");
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(k.position, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(k.normal, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(k.uv, 2));
    geometry.setAttribute("uv1", new THREE.Float32BufferAttribute(k.uv1, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(k.color, 3));
    geometry.setIndex(k.index);
    const maps = context.surfaces[surface];
    let material: THREE.Material;
    if (where === "room") {
      const basic = new THREE.MeshBasicMaterial({ vertexColors: true, lightMap: options.light, lightMapIntensity: LIGHTMAP_RANGE, map: (maps ?? context.surfaces.plaster).map });
      const gloss = surface === "oak" || surface === "walnut" || surface === "marble" ? 1 : surface === "metal" || surface === "plain" ? 0.5 : 0;
      patchRoom(basic, (maps ?? context.surfaces.plaster).normalMap, surface === "plaster" || !maps ? 0.06 : surface === "stone" ? 0.5 : 0.3, gloss, strips, options.ceiling, stripColor);
      material = basic;
    } else {
      const standard = new THREE.MeshStandardMaterial({
        vertexColors: true,
        lightMap: options.light,
        lightMapIntensity: LIGHTMAP_RANGE,
        metalness: surface === "metal" ? 0.7 : 0,
        roughness: surface === "metal" ? 0.42 : maps ? 1 : 0.8,
        map: maps?.map ?? null,
        normalMap: maps?.normalMap ?? null,
        roughnessMap: maps?.roughnessMap ?? null,
      });
      // The light map already holds the sky, so only its mirror image is left to the environment
      standard.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <lights_fragment_maps>",
          "vec3 lamps = irradiance;\n#include <lights_fragment_maps>\nirradiance = lamps + lightMapIrradiance;"
        );
      };
      material = standard;
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = where === "open";
    mesh.castShadow = where === "open" && surface === "stone";
    meshes[key] = mesh;
    group.add(mesh);
  }

  // Lamps
  for (const b of glowing) {
    const s = new THREE.Vector3(...b.max).sub(new THREE.Vector3(...b.min));
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(s.x, s.y, s.z), new THREE.MeshBasicMaterial({ color: new THREE.Color(...b.emit!).multiplyScalar(0.28) }));
    mesh.position.set(b.min[0] + s.x / 2, b.min[1] + s.y / 2, b.min[2] + s.z / 2);
    group.add(mesh);
  }
  return { group, meshes };
}

/** Damp paving or polished stone that mirrors the scene, sharper where water stands. */
export function makeReflective(mesh: THREE.Mesh, context: FilmContext, options: { wet: number; strength: number; ripple: number }) {
  const material = mesh.material as THREE.MeshStandardMaterial;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, context.mirror);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vGround;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vGround; uniform sampler2D tMirror; uniform mat4 uMirrorMatrix; uniform float uMirrorLods;
        ${GLSL_NOISE}`
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float pool = smoothstep(0.47, 0.60, nfbm(vGround.xz * 0.46 + 7.3)) * ${options.wet.toFixed(2)};
        float damp = ${options.wet > 0 ? "0.45 + 0.35 * nfbm(vGround.xz * 1.7)" : "0.0"};
        roughnessFactor = mix(roughnessFactor * (1.0 - 0.72 * damp), 0.03, pool);
        diffuseColor.rgb *= mix(1.0 - 0.3 * damp, 0.5, pool);`
      )
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, pool * 0.96));")
      .replace(
        "#include <lights_fragment_maps>",
        "vec3 lamps = irradiance;\n#include <lights_fragment_maps>\nirradiance = lamps + lightMapIrradiance; radiance = vec3( 0.0 );"
      )
      .replace(
        "#include <opaque_fragment>",
        `vec3 up = inverseTransformDirection(normal, viewMatrix);
        float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        float mirrorFresnel = 0.022 + 0.978 * pow(1.0 - facing, 5.0);
        vec4 mp = uMirrorMatrix * vec4(vGround, 1.0);
        vec2 muv = mp.xy / mp.w + up.xz * vec2(-0.5, 1.0) * ${options.ripple.toFixed(3)};
        float lod = clamp(roughnessFactor * uMirrorLods * 1.05, 0.0, uMirrorLods - 1.5);
        vec2 spread = vec2(0.35, 1.0) * exp2(lod) / vec2(textureSize(tMirror, 0)) * 0.9;
        vec3 seen = textureLod(tMirror, muv, lod).rgb * 0.4
          + textureLod(tMirror, muv + spread, lod).rgb * 0.15 + textureLod(tMirror, muv - spread, lod).rgb * 0.15
          + textureLod(tMirror, muv + spread * vec2(-1, 1), lod).rgb * 0.15 + textureLod(tMirror, muv + spread * vec2(1, -1), lod).rgb * 0.15;
        outgoingLight += min(seen, vec3(12.0)) * mirrorFresnel * ${options.strength.toFixed(2)};
        #include <opaque_fragment>`
      );
  };
}

/* ── Windows with rooms behind them ──────────────────────────────────────── */

/**
 * A glass front where every pane looks into its own furnished room. The rooms are traced
 * in the shader, so they shift correctly as the camera moves, at the cost of one quad.
 */
export function windowsMaterial(options: { origin: [number, number]; room: [number, number, number]; lit: number; seed: number }) {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uOrigin: { value: new THREE.Vector2(...options.origin) },
        uRoom: { value: new THREE.Vector3(...options.room) },
        uLit: { value: options.lit },
        uSeed: { value: options.seed },
      },
    ]),
    vertexShader: /* glsl */ `
      varying vec3 vAt;
      #include <fog_pars_vertex>
      void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vAt = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vAt; uniform vec2 uOrigin; uniform vec3 uRoom; uniform float uLit, uSeed;
      #include <fog_pars_fragment>
      ${GLSL_NOISE} ${GLSL_SKY}
      void main(){
        vec3 d = normalize(vAt - cameraPosition);
        vec2 p = (vAt.xy - uOrigin) / uRoom.xy, id = floor(p) + uSeed;
        vec3 o = vec3(fract(p) * uRoom.xy, 0.0);
        vec3 inv = 1.0 / (abs(d) + 1e-4);
        float tx = (d.x > 0.0 ? uRoom.x - o.x : o.x) * inv.x;
        float ty = (d.y > 0.0 ? uRoom.y - o.y : o.y) * inv.y;
        float tz = uRoom.z * inv.z;
        float t = min(tx, min(ty, tz));
        vec3 h = o + d * t; float depth = -h.z;
        float r1 = n2h(id * 1.37), r2 = n2h(id * 2.71 + 4.0), r3 = n2h(id * 3.17 + 9.0);
        float on = step(1.0 - uLit, r1);
        vec3 lamp = mix(vec3(1.0, 0.66, 0.36), vec3(0.86, 0.94, 1.0), step(0.62, r2)) * (0.55 + 0.9 * r3);
        vec3 wall = mix(vec3(0.62, 0.55, 0.47), vec3(0.42, 0.47, 0.48), r3);
        // Light falls from two ceiling strips
        vec2 s1 = vec2(h.x - uRoom.x * 0.28, depth - uRoom.z * 0.45), s2 = vec2(h.x - uRoom.x * 0.72, depth - uRoom.z * 0.45);
        float fall = 1.0 / (0.6 + dot(s1, s1) * 0.35 + pow(uRoom.y - h.y, 2.0) * 0.3) + 1.0 / (0.6 + dot(s2, s2) * 0.35 + pow(uRoom.y - h.y, 2.0) * 0.3);
        vec3 c;
        if (t == ty) {
          if (d.y > 0.0) {
            float strip = (1.0 - smoothstep(0.05, 0.08, abs(h.x - uRoom.x * 0.28))) + (1.0 - smoothstep(0.05, 0.08, abs(h.x - uRoom.x * 0.72)));
            strip *= step(uRoom.z * 0.14, depth) * step(depth, uRoom.z * 0.84);
            c = vec3(0.55) * 0.55 + strip * 6.5;
          } else c = vec3(0.17, 0.15, 0.13) * fall;
        } else if (t == tx) c = wall * fall * 0.8;
        else {
          c = wall * fall;
          float picture = step(abs(h.x - uRoom.x * (0.3 + 0.4 * r1)), 0.42) * step(abs(h.y - 1.65), 0.3);
          c = mix(c, c * vec3(0.3, 0.4, 0.45), picture);
          float shelf = step(h.y, 2.1) * step(uRoom.x * 0.62, h.x) * step(0.5, r2);
          float spine = n2h(floor(vec2(h.x * 26.0, h.y * 2.6)) + id);
          c = mix(c, c * (0.25 + 0.9 * spine) * mix(vec3(1.0, 0.75, 0.55), vec3(0.6, 0.8, 0.9), spine), shelf * step(0.1, fract(h.y * 2.6)));
        }
        c *= lamp;
        // Desks and screens standing a little way in
        float td = (1.1 + r2 * 1.3) * inv.z;
        if (td < t) {
          vec3 f = o + d * td;
          float desk = step(f.y, 0.78) * step(abs(f.x - uRoom.x * 0.5), 0.95);
          float seat = step(f.y, 1.22) * step(abs(f.x - uRoom.x * (0.36 + 0.3 * r3)), 0.24);
          float screen = step(abs(f.y - 1.05), 0.19) * step(abs(f.x - uRoom.x * (0.62 - 0.3 * r3)), 0.31);
          c = mix(c, vec3(0.05, 0.045, 0.04) * lamp * 1.5, max(desk, seat));
          c = mix(c, vec3(0.35, 0.55, 0.62) * (0.7 + 0.6 * step(0.5, fract(f.y * 14.0))), screen * (1.0 - seat));
        }
        c = mix(vec3(0.010, 0.014, 0.020) * (0.6 + r3), c * 0.95, on);
        // Roller blind part-way down on some panes
        float blind = step(uRoom.y * (1.0 - 0.45 * r2 * step(0.55, r3)), o.y);
        c = mix(c, mix(vec3(0.02), lamp * vec3(0.55, 0.47, 0.38) * 0.8, on), blind * 0.92);
        // Each pane sits at a very slightly different angle, so the sky breaks up across them
        vec2 pane = floor(p * vec2(2.0, 1.0));
        vec3 n = normalize(vec3((n2h(pane) - 0.5) * 0.03, (n2h(pane + 7.0) - 0.5) * 0.035, 1.0));
        float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(-d, n), 0.0), 5.0);
        vec3 r = reflect(d, n);
        c = c * 0.82 * (1.0 - fresnel) + duskSky(normalize(vec3(r.x, abs(r.y) + 0.06, r.z))) * (fresnel + 0.05);
        gl_FragColor = vec4(c, 1.0);
        #include <fog_fragment>
      }`,
  });
}

/* ── Planting ────────────────────────────────────────────────────────────── */

/** A small spray of leaves, drawn once and shared by every instance. */
function leafTexture() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  const rnd = random(77);
  g.translate(size / 2, size / 2);
  for (let i = 0; i < 17; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * 78;
    const l = 30 + rnd() * 22;
    g.save();
    g.translate(Math.cos(a) * r, Math.sin(a) * r);
    g.rotate(a + (rnd() - 0.5) * 1.6);
    const tone = 130 + Math.floor(rnd() * 110);
    g.fillStyle = `rgb(${Math.floor(tone * 0.86)},${tone},${Math.floor(tone * 0.62)})`;
    g.beginPath();
    g.moveTo(-l / 2, 0);
    g.quadraticCurveTo(0, -l * 0.34, l / 2, 0);
    g.quadraticCurveTo(0, l * 0.34, -l / 2, 0);
    g.fill();
    g.strokeStyle = "rgba(40,60,25,0.5)";
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(-l / 2, 0);
    g.lineTo(l / 2, 0);
    g.stroke();
    g.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export interface Leaf {
  at: THREE.Vector3;
  /** Direction away from the plant, for soft shading. */
  out: THREE.Vector3;
  size: number;
  tone: number;
}

/** Thousands of leaves in one draw call. */
export function leaves(list: Leaf[], color: THREE.Color, time: { value: number }) {
  const geometry = new THREE.PlaneGeometry(1, 1);
  const out = new Float32Array(list.length * 3);
  const material = new THREE.MeshLambertMaterial({ map: leafTexture(), alphaTest: 0.42, side: THREE.DoubleSide, color });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 aOut; uniform float uTime;")
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = aOut;")
      .replace("#include <defaultnormal_vertex>", "vec3 transformedNormal = normalMatrix * objectNormal;")
      .replace(
        "#include <project_vertex>",
        `vec4 mvPosition = instanceMatrix * vec4(transformed, 1.0);
        float gust = sin(uTime * 1.7 + instanceMatrix[3].x * 1.3 + instanceMatrix[3].z) + 0.5 * sin(uTime * 3.1 + instanceMatrix[3].y * 4.0);
        mvPosition.xz += gust * 0.012 * uv.y;
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`
      );
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vUplight;")
      .replace("#include <fog_vertex>", "#include <fog_vertex>\nfloat above = instanceMatrix[3].y; vUplight = exp(-above * 0.42) * (0.55 - 0.45 * aOut.y) * step(1.0, above);");
    // Garden lights from below; leaves are lit from both sides and never flip black
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vUplight;")
      .replace("#include <opaque_fragment>", "outgoingLight += diffuseColor.rgb * vec3(1.0, 0.72, 0.4) * vUplight * 2.1;\n#include <opaque_fragment>")
      .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal; float faceDirection = 1.0;");
  };
  const mesh = new THREE.InstancedMesh(geometry, material, list.length);
  const rnd = random(list.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const c = new THREE.Color();
  list.forEach((leaf, i) => {
    e.set((rnd() - 0.5) * 2.4, rnd() * Math.PI * 2, rnd() * Math.PI * 2);
    m.compose(leaf.at, q.setFromEuler(e), s.setScalar(leaf.size));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.setScalar(leaf.tone));
    leaf.out.toArray(out, i * 3);
  });
  geometry.setAttribute("aOut", new THREE.InstancedBufferAttribute(out, 3));
  mesh.frustumCulled = false;
  return mesh;
}

/** A tree grown by splitting branches, with leaves gathered at the tips. */
export function growTree(seed: number, height: number, spread: number, count: number) {
  const rnd = random(seed);
  const parts: THREE.BufferGeometry[] = [];
  const tips: THREE.Vector3[] = [];
  const grow = (from: THREE.Vector3, dir: THREE.Vector3, length: number, radius: number, level: number) => {
    const bend = new THREE.Vector3((rnd() - 0.5) * 0.5, rnd() * 0.25, (rnd() - 0.5) * 0.5).multiplyScalar(length * 0.5);
    const to = from.clone().addScaledVector(dir, length);
    const mid = from.clone().lerp(to, 0.5).add(bend);
    const curve = new THREE.QuadraticBezierCurve3(from, mid, to);
    const tube = new THREE.TubeGeometry(curve, level === 0 ? 8 : 5, radius, level === 0 ? 9 : 5, false);
    // Taper towards the tip
    const p = tube.attributes.position as THREE.BufferAttribute;
    const rings = (level === 0 ? 8 : 5) + 1;
    const around = (level === 0 ? 9 : 5) + 1;
    const v = new THREE.Vector3();
    const centre = new THREE.Vector3();
    for (let i = 0; i < rings; i++) {
      curve.getPointAt(i / (rings - 1), centre);
      const k = 1 - 0.42 * (i / (rings - 1));
      for (let j = 0; j < around; j++) {
        v.fromBufferAttribute(p, i * around + j).sub(centre).multiplyScalar(k).add(centre);
        p.setXYZ(i * around + j, v.x, v.y, v.z);
      }
    }
    parts.push(tube);
    if (level >= 2) {
      tips.push(to, mid);
      if (level >= 3) return;
    }
    const n = level === 0 ? 5 : 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n + rnd() * 0.2) * Math.PI * 2;
      const out = new THREE.Vector3(Math.cos(a), 0.55 + rnd() * 0.7, Math.sin(a)).normalize();
      const at = curve.getPointAt(0.62 + 0.38 * (i / n));
      grow(at, dir.clone().multiplyScalar(0.45).addScaledVector(out, 0.85 * spread).normalize(), length * (0.56 + rnd() * 0.16), radius * 0.56, level + 1);
    }
  };
  grow(new THREE.Vector3(), new THREE.Vector3((rnd() - 0.5) * 0.08, 1, (rnd() - 0.5) * 0.08).normalize(), height * 0.4, height * 0.022, 0);
  const box = new THREE.Box3().setFromPoints(tips);
  const centre = box.getCenter(new THREE.Vector3());
  const list: Leaf[] = [];
  for (let i = 0; i < count; i++) {
    const tip = tips[Math.floor(rnd() * tips.length)];
    const at = tip.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.45, rnd() - 0.5).multiplyScalar(height * 0.17));
    const out = at.clone().sub(centre).normalize();
    const inner = at.distanceTo(centre) / (height * 0.34);
    list.push({ at, out, size: height * (0.05 + rnd() * 0.035), tone: Math.min(1.15, 0.35 + inner * 0.7) * (0.8 + rnd() * 0.35) });
  }
  return { wood: merge(parts), leaves: list };
}

/** Clipped hedge: leaves over the faces of a box, darker towards the ground. */
export function hedgeLeaves(min: THREE.Vector3, max: THREE.Vector3, count: number, seed: number): Leaf[] {
  const rnd = random(seed);
  const size = max.clone().sub(min);
  const areas = [size.x * size.z, size.y * size.z, size.y * size.z, size.x * size.y, size.x * size.y];
  const total = areas.reduce((a, b) => a + b, 0);
  return Array.from({ length: count }, () => {
    let pick = rnd() * total;
    let f = 0;
    while (f < 4 && pick > areas[f]) pick -= areas[f++];
    const at = new THREE.Vector3(min.x + rnd() * size.x, min.y + rnd() * size.y, min.z + rnd() * size.z);
    const out = new THREE.Vector3();
    if (f === 0) {
      at.y = max.y;
      out.set(0, 1, 0);
    } else if (f < 3) {
      at.x = f === 1 ? min.x : max.x;
      out.set(f === 1 ? -1 : 1, 0.25, 0);
    } else {
      at.z = f === 3 ? max.z : min.z;
      out.set(0, 0.25, f === 3 ? 1 : -1);
    }
    out.add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.3, rnd() - 0.5).multiplyScalar(0.9)).normalize();
    at.addScaledVector(out, (rnd() - 0.35) * 0.06);
    const low = (at.y - min.y) / size.y;
    return { at, out, size: 0.11 + rnd() * 0.07, tone: (0.4 + 0.6 * low) * (0.7 + rnd() * 0.5) };
  });
}

/* ── Small helpers ───────────────────────────────────────────────────────── */

/** Joins geometries that share the same attributes. */
export function merge(list: THREE.BufferGeometry[]) {
  const names = ["position", "normal", "uv"] as const;
  const out = new THREE.BufferGeometry();
  const index: number[] = [];
  const data: Record<string, number[]> = { position: [], normal: [], uv: [] };
  let base = 0;
  for (const g of list) {
    const count = g.attributes.position.count;
    for (const name of names) {
      const a = g.attributes[name];
      const n = name === "uv" ? 2 : 3;
      if (a) for (let i = 0; i < count * n; i++) data[name].push(a.array[i]);
      else for (let i = 0; i < count * n; i++) data[name].push(0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) index.push(g.index.getX(i) + base);
    else for (let i = 0; i < count; i++) index.push(i + base);
    base += count;
    g.dispose();
  }
  out.setAttribute("position", new THREE.Float32BufferAttribute(data.position, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(data.normal, 3));
  out.setAttribute("uv", new THREE.Float32BufferAttribute(data.uv, 2));
  out.setIndex(index);
  return out;
}

/** Many copies of one shape in a single draw call. */
export function instances(geometry: THREE.BufferGeometry, material: THREE.Material, matrices: THREE.Matrix4[]) {
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.frustumCulled = false;
  return mesh;
}

export const placed = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rotation?: THREE.Euler) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(rotation ?? new THREE.Euler()), new THREE.Vector3(sx, sy, sz));

/** Soft halo standing in for light scattered by damp air. */
export function halo(color: THREE.Color, size: number, strength: number) {
  const sprite = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      uniforms: { uColor: { value: color.clone().multiplyScalar(strength) } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); c.xy += position.xy; gl_Position = projectionMatrix * c; }`,
      fragmentShader: `varying vec2 vUv; uniform vec3 uColor; void main(){ float d = length(vUv); float a = pow(max(1.0 - d, 0.0), 2.6); gl_FragColor = vec4(uColor * a, 1.0); }`,
    })
  );
  sprite.frustumCulled = false;
  return sprite;
}

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** 0 before a, 1 after b, eased between. */
export const ease = (t: number, a: number, b: number) => {
  const x = clamp01((t - a) / (b - a));
  return x * x * x * (x * (x * 6 - 15) + 10);
};
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
