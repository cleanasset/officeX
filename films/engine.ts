import * as THREE from "three";
import { bakeSurfaces, type SurfaceMaps } from "./textures";

/**
 * The studio camera for the hero films. It is never sent to visitors: scripts/render-films.mjs
 * uses it to shoot every frame at full quality and encode the videos the pages play.
 *
 * Each frame averages many slightly shifted exposures spread over the time the shutter is
 * open (clean edges, true motion blur). Each exposure is: planar reflection, HDR scene,
 * bloom, colour grade.
 */

/** Edges of the picture as tangents from the lens axis. Lets the lens shift instead of tilting. */
export interface Window {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Viewport {
  width: number;
  height: number;
  /** Width that stays visible on the narrowest screens; the rest may be cropped. */
  safe?: number;
}

export interface Grade {
  exposure: number;
  bloom: number;
  /** Added to shadows and multiplied into highlights, linear RGB. */
  shadows: [number, number, number];
  highlights: [number, number, number];
  saturation: number;
  contrast: number;
  vignette: number;
  /** How far colours shift at the lens edge. */
  fringe: number;
  grain: number;
}

export interface Film {
  scene: THREE.Scene;
  /** Seconds. Everything in the film is a function of time, so it can be paused anywhere. */
  duration: number;
  /** When the page copy may appear. */
  copyAt: number;
  /** Seconds of seamless background loop that follow the end, if any. */
  loop?: number;
  /** How far the lens sees, metres. */
  far?: number;
  /** Places everything for time t and returns what the lens sees. */
  pose(t: number, camera: THREE.PerspectiveCamera, view: Viewport): Window;
  /** Height of the reflecting floor, and things not worth reflecting. */
  mirror?: { y: number; hide: THREE.Object3D[] };
  grade: Grade;
}

export interface FilmContext {
  renderer: THREE.WebGLRenderer;
  surfaces: Record<string, SurfaceMaps>;
  mirror: MirrorUniforms;
  /** Lets the page breathe between heavy steps. */
  breathe(): Promise<void>;
  load(url: string): Promise<THREE.Texture>;
}

/** Builds a film, and names the procedural surfaces it uses so no others are drawn. */
export type FilmBuilder = ((context: FilmContext) => Promise<Film>) & { surfaces: readonly string[] };

export interface MirrorUniforms {
  tMirror: { value: THREE.Texture | null };
  uMirrorMatrix: { value: THREE.Matrix4 };
  uMirrorLods: { value: number };
}

const QUAD_VERTEX = `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/* ── Full-screen passes ──────────────────────────────────────────────────── */

const DOWN = /* glsl */ `
  varying vec2 vUv; uniform sampler2D tColor; uniform vec2 uTexel; uniform float uFirst;
  vec3 tap(vec2 o){ vec3 c = min(texture2D(tColor, vUv + o * uTexel).rgb, vec3(40.0));
    return uFirst > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b)) * 0.18) : c; }
  void main(){
    vec3 a = tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1));
    vec3 b = tap(vec2(-2, 0)) + tap(vec2(2, 0)) + tap(vec2(0, 2)) + tap(vec2(0, -2));
    vec3 c = a * 0.155 + b * 0.065 + tap(vec2(0.0)) * 0.12;
    if (uFirst > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(0.55, 1.9, l); }
    gl_FragColor = vec4(c, 1.0);
  }`;

const UP = /* glsl */ `
  varying vec2 vUv; uniform sampler2D tColor, tBase; uniform vec2 uTexel; uniform float uSpread;
  void main(){
    vec3 s = texture2D(tColor, vUv).rgb * 4.0;
    s += (texture2D(tColor, vUv + uTexel * vec2(1, 0)).rgb + texture2D(tColor, vUv - uTexel * vec2(1, 0)).rgb
        + texture2D(tColor, vUv + uTexel * vec2(0, 1)).rgb + texture2D(tColor, vUv - uTexel * vec2(0, 1)).rgb) * 2.0;
    s += texture2D(tColor, vUv + uTexel).rgb + texture2D(tColor, vUv - uTexel).rgb
       + texture2D(tColor, vUv + uTexel * vec2(1, -1)).rgb + texture2D(tColor, vUv + uTexel * vec2(-1, 1)).rgb;
    gl_FragColor = vec4(texture2D(tBase, vUv).rgb + s / 16.0 * uSpread, 1.0);
  }`;

const GRADE = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tColor, tBloom; uniform vec2 uSize;
  uniform float uExposure, uBloom, uSaturation, uContrast, uVignette, uFringe;
  uniform vec3 uShadows, uHighlights;
  // ACES fitted curve (Stephen Hill)
  vec3 film(vec3 c){
    const mat3 i = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
    const mat3 o = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
    c = i * c;
    c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
    return clamp(o * c, 0.0, 1.0);
  }
  void main(){
    vec2 c = vUv - 0.5;
    vec2 f = c * dot(c, c) * uFringe;
    vec3 col = vec3(texture2D(tColor, vUv - f).r, texture2D(tColor, vUv).g, texture2D(tColor, vUv + f).b);
    col += texture2D(tBloom, vUv).rgb * uBloom;
    col *= uExposure * (1.0 - uVignette * smoothstep(0.1, 0.75, dot(c, c) * 1.9));
    col = film(col);
    float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(l), col, uSaturation);
    col = mix(vec3(0.18), col, uContrast);
    col = col * mix(vec3(1.0), uHighlights, smoothstep(0.2, 0.9, l)) + uShadows * (1.0 - smoothstep(0.0, 0.4, l));
    col = pow(max(col, 0.0), vec3(1.0 / 2.2));
    gl_FragColor = vec4(col, 1.0);
  }`;

const AVERAGE = /* glsl */ `
  varying vec2 vUv; uniform sampler2D tColor; uniform float uWeight;
  void main(){ gl_FragColor = vec4(texture2D(tColor, vUv).rgb, uWeight); }`;

/** Grain goes on last, so averaging does not remove it; it also hides banding in dark skies. */
const DEVELOP = /* glsl */ `
  varying vec2 vUv; uniform sampler2D tColor; uniform float uGrain, uSeed;
  float h(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  void main(){
    vec3 c = texture2D(tColor, vUv).rgb;
    float g = h(gl_FragCoord.xy + uSeed) + h(gl_FragCoord.xy + uSeed + 57.0) - 1.0;
    gl_FragColor = vec4(c + g * uGrain * (1.0 - 0.7 * dot(c, vec3(0.3, 0.55, 0.15))), 1.0);
  }`;

class Pass {
  readonly material: THREE.ShaderMaterial;
  constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.NoBlending) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERTEX,
      fragmentShader,
      uniforms,
      blending,
      transparent: blending !== THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
  }
  get u() {
    return this.material.uniforms;
  }
}

/* ── Engine ──────────────────────────────────────────────────────────────── */

const BLOOM_LEVELS = 6;

export interface Exposure {
  /** Images averaged into the frame. */
  samples: number;
  /** Seconds the shutter stays open. */
  shutter: number;
  /** Second moment to dissolve into, and how far (0 to 1), for seamless loops. */
  blend?: { t: number; amount: number };
  seed?: number;
}

export interface Studio {
  film: Film;
  /** Shoots one finished frame onto the canvas. */
  shoot(t: number, exposure: Exposure): void;
}

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

export async function openStudio(canvas: HTMLCanvasElement, build: FilmBuilder, view: Viewport, ratio: number): Promise<Studio> {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: true });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;

  const mirrorUniforms: MirrorUniforms = { tMirror: { value: null }, uMirrorMatrix: { value: new THREE.Matrix4() }, uMirrorLods: { value: 6 } };
  const surfaces = await bakeSurfaces(renderer, build.surfaces);
  const loader = new THREE.TextureLoader();
  const film = await build({
    renderer,
    surfaces: surfaces.maps,
    mirror: mirrorUniforms,
    breathe: async () => void (await nextFrame()),
    load: (url) => loader.loadAsync(url),
  });

  const far = film.far ?? 160;
  const camera = new THREE.PerspectiveCamera(40, 1, far > 400 ? 0.5 : 0.08, far);
  const mirrorCamera = new THREE.PerspectiveCamera(40, 1, 0.08, far);

  const quadGeometry = new THREE.BufferGeometry();
  quadGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const quad = new THREE.Mesh(quadGeometry);
  quad.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  const quadCamera = new THREE.Camera();

  const size = { w: 1, h: 1 };
  const hdr = (samples = 0, depthBuffer = false) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer, samples });
  const sceneTarget = hdr(4, true);
  const graded = hdr();
  const gathered = new THREE.WebGLRenderTarget(4, 4, { type: THREE.FloatType, depthBuffer: false });
  const down = Array.from({ length: BLOOM_LEVELS }, () => hdr());
  const up = Array.from({ length: BLOOM_LEVELS - 1 }, () => hdr());
  const mirrorTarget = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  mirrorUniforms.tMirror.value = mirrorTarget.texture;

  const shrink = new Pass(DOWN, { tColor: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
  const grow = new Pass(UP, { tColor: { value: null }, tBase: { value: null }, uTexel: { value: new THREE.Vector2() }, uSpread: { value: 1 } });
  const g = film.grade;
  const grade = new Pass(GRADE, {
    tColor: { value: null }, tBloom: { value: null }, uSize: { value: new THREE.Vector2() },
    uExposure: { value: g.exposure }, uBloom: { value: g.bloom }, uSaturation: { value: g.saturation }, uContrast: { value: g.contrast },
    uVignette: { value: g.vignette }, uFringe: { value: g.fringe },
    uShadows: { value: new THREE.Vector3(...g.shadows) }, uHighlights: { value: new THREE.Vector3(...g.highlights) },
  });
  const gather = new Pass(AVERAGE, { tColor: { value: null }, uWeight: { value: 1 } }, THREE.NormalBlending);
  const develop = new Pass(DEVELOP, { tColor: { value: null }, uGrain: { value: g.grain }, uSeed: { value: 0 } });

  const draw = (pass: Pass, target: THREE.WebGLRenderTarget | null) => {
    quad.material = pass.material;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCamera);
  };

  /* Sizes */
  size.w = Math.round(view.width * ratio);
  size.h = Math.round(view.height * ratio);
  renderer.setSize(size.w, size.h, false);
  for (const t of [sceneTarget, graded, gathered, mirrorTarget]) t.setSize(size.w, size.h);
  down.forEach((t, i) => t.setSize(Math.max(2, size.w >> (i + 1)), Math.max(2, size.h >> (i + 1))));
  up.forEach((t, i) => t.setSize(Math.max(2, size.w >> (i + 1)), Math.max(2, size.h >> (i + 1))));
  mirrorUniforms.uMirrorLods.value = Math.log2(Math.max(size.w, size.h)) - 1;

  /* Lens */
  const setLens = (target: THREE.PerspectiveCamera, w: Window) => {
    target.projectionMatrix.makePerspective(w.left * target.near, w.right * target.near, w.top * target.near, w.bottom * target.near, target.near, target.far);
    target.projectionMatrixInverse.copy(target.projectionMatrix).invert();
  };

  /* Planar reflection */
  const clip = new THREE.Plane();
  const clipVector = new THREE.Vector4();
  const q = new THREE.Vector4();
  const forward = new THREE.Vector3();
  const upward = new THREE.Vector3();
  const reflect = (w: Window) => {
    if (!film.mirror) return;
    const { y, hide } = film.mirror;
    camera.getWorldDirection(forward);
    upward.set(0, 1, 0).applyQuaternion(camera.quaternion);
    mirrorCamera.position.set(camera.position.x, 2 * y - camera.position.y, camera.position.z);
    mirrorCamera.up.set(upward.x, -upward.y, upward.z);
    mirrorCamera.lookAt(mirrorCamera.position.x + forward.x, mirrorCamera.position.y - forward.y, mirrorCamera.position.z + forward.z);
    mirrorCamera.updateMatrixWorld();
    setLens(mirrorCamera, { left: -w.right, right: -w.left, top: w.top, bottom: w.bottom });
    mirrorUniforms.uMirrorMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(mirrorCamera.projectionMatrix)
      .multiply(mirrorCamera.matrixWorldInverse);
    // Cut everything below the floor by bending the near plane onto it (Lengyel)
    clip.set(new THREE.Vector3(0, 1, 0), -(y + 0.002)).applyMatrix4(mirrorCamera.matrixWorldInverse);
    clipVector.set(clip.normal.x, clip.normal.y, clip.normal.z, clip.constant);
    const p = mirrorCamera.projectionMatrix.elements;
    q.set((Math.sign(clipVector.x) + p[8]) / p[0], (Math.sign(clipVector.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    clipVector.multiplyScalar(2 / clipVector.dot(q));
    p[2] = clipVector.x;
    p[6] = clipVector.y;
    p[10] = clipVector.z + 1;
    p[14] = clipVector.w;
    const shown = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(mirrorTarget);
    renderer.clear();
    renderer.render(film.scene, mirrorCamera);
    renderer.shadowMap.autoUpdate = shadows;
    hide.forEach((o, i) => (o.visible = shown[i]));
  };

  /* One exposure, left in `graded` */
  const expose = (t: number, dx: number, dy: number) => {
    const w = film.pose(t, camera, view);
    camera.updateMatrixWorld();
    const sx = ((w.right - w.left) / size.w) * dx;
    const sy = ((w.top - w.bottom) / size.h) * dy;
    w.left += sx;
    w.right += sx;
    w.top += sy;
    w.bottom += sy;
    setLens(camera, w);
    reflect(w);
    renderer.setRenderTarget(sceneTarget);
    renderer.clear();
    renderer.render(film.scene, camera);

    let from = sceneTarget.texture;
    let fw = size.w;
    let fh = size.h;
    down.forEach((level, i) => {
      shrink.u.tColor.value = from;
      shrink.u.uTexel.value.set(1 / fw, 1 / fh);
      shrink.u.uFirst.value = i === 0 ? 1 : 0;
      draw(shrink, level);
      from = level.texture;
      fw = level.width;
      fh = level.height;
    });
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
      grow.u.tColor.value = from;
      grow.u.tBase.value = down[i].texture;
      grow.u.uTexel.value.set(1 / fw, 1 / fh);
      grow.u.uSpread.value = 0.92;
      draw(grow, up[i]);
      from = up[i].texture;
      fw = up[i].width;
      fh = up[i].height;
    }
    grade.u.tColor.value = sceneTarget.texture;
    grade.u.tBloom.value = from;
    draw(grade, graded);
    renderer.info.reset();
  };

  const halton = (i: number, b: number) => {
    let f = 1;
    let r = 0;
    for (let n = i; n > 0; n = Math.floor(n / b)) {
      f /= b;
      r += f * (n % b);
    }
    return r;
  };

  const shoot: Studio["shoot"] = (t, { samples, shutter, blend, seed = 0 }) => {
    let weight = 0;
    const add = (share: number) => {
      weight += share;
      gather.u.tColor.value = graded.texture;
      gather.u.uWeight.value = share / weight;
      renderer.autoClear = false;
      draw(gather, gathered);
      renderer.autoClear = true;
    };
    const mix = blend?.amount ?? 0;
    for (let i = 0; i < samples; i++) {
      const open = ((i + 0.5) / samples - 0.5) * shutter;
      const dx = halton(i + 1, 2) - 0.5;
      const dy = halton(i + 1, 3) - 0.5;
      if (mix < 1) {
        expose(Math.max(0, t + open), dx, dy);
        add(1 - mix);
      }
      if (blend && mix > 0) {
        expose(blend.t + open, dx, dy);
        add(mix);
      }
    }
    develop.u.tColor.value = gathered.texture;
    develop.u.uSeed.value = seed;
    draw(develop, null);
  };

  film.pose(0, camera, view);
  await renderer.compileAsync(film.scene, camera);
  return { film, shoot };
}
