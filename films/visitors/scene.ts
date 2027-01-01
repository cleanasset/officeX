import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { random } from "../boxes";
import type { Film, FilmContext, Viewport, Window } from "../engine";
import { buildFigure, STANDING, walk } from "../figure";
import { clamp01, ease, environmentFrom, GLSL_NOISE, GLSL_SKY, growTree, halo, instances, leaves, lerp, loadLight, makeReflective, merge, placeBoxes, placed, type Leaf } from "../place";
import { paint } from "../textures";
import { FONT, glowText, lettering, rounded, tick } from "../ui";
import { boxes, CABINETS, GATE, HALL, LIFTS, RINGS } from "./layout";

/**
 * Visitor management: an evening arrival in a tower lobby. The visitor's pass arrives on
 * the phone, is read at the speed gate, the glass opens and the host is told at once.
 */

/* Story beats, seconds */
const T = { pass: 0.55, scan: 2.45, read: 3.05, open: 3.1, go: 3.45, host: 4.45, end: 6.6, copy: 4.5, glide: 0.35, rest: 5.0 };

export const IDLE = new THREE.Color(0.9, 2.1, 2.3);
export const GO = new THREE.Color(0.25, 3.4, 1.35);

/* ── Cards ───────────────────────────────────────────────────────────────── */

/** A convincing (not scannable) QR pattern. */
function qr(g: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const n = 25;
  const m = size / n;
  const rnd = random(4021);
  g.fillStyle = "#0b2b30";
  const finder = (i: number, j: number) => (i < 8 && j < 8) || (i > n - 9 && j < 8) || (i < 8 && j > n - 9);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (!finder(i, j) && rnd() < 0.48) g.fillRect(x + i * m, y + j * m, m + 0.6, m + 0.6);
  for (const [i, j] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    g.fillStyle = "#0b2b30";
    g.fillRect(x + i * m, y + j * m, 7 * m, 7 * m);
    g.fillStyle = "#ffffff";
    g.fillRect(x + (i + 1) * m, y + (j + 1) * m, 5 * m, 5 * m);
    g.fillStyle = "#0b2b30";
    g.fillRect(x + (i + 2) * m, y + (j + 2) * m, 3 * m, 3 * m);
  }
}

const CARD_W = 640;
const CARD_H = 800;
function card(draw: (g: CanvasRenderingContext2D) => void) {
  return paint(CARD_W, CARD_H, (g) => {
    rounded(g, 0, 0, CARD_W, CARD_H, 54, "#eef6f3");
    draw(g);
  });
}
const messageTop = (g: CanvasRenderingContext2D) => {
  g.save();
  g.beginPath();
  g.roundRect(0, 0, CARD_W, CARD_H, 54);
  g.clip();
  g.fillStyle = "#0b6e57";
  g.fillRect(0, 0, CARD_W, 128);
  g.restore();
  g.fillStyle = "#ffffff";
  g.beginPath();
  g.arc(78, 64, 36, 0, 7);
  g.fill();
  g.fillStyle = "#0b6e57";
  g.font = `800 40px ${FONT}`;
  g.textAlign = "center";
  g.fillText("O", 78, 78);
  g.textAlign = "left";
  g.fillStyle = "#ffffff";
  g.font = `700 46px ${FONT}`;
  g.fillText("OfficeX Visitor", 134, 80);
};

/** Floating picture with its own glow and a little thickness at the edge. */
export function floating(a: THREE.Texture, b: THREE.Texture | null, width: number, height: number) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { tA: { value: a }, tB: { value: b ?? a }, uMix: { value: 0 }, uShow: { value: 1 }, uFlash: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform sampler2D tA, tB; uniform float uMix, uShow, uFlash;
      void main(){
        vec4 a = texture2D(tA, vUv), b = texture2D(tB, vUv);
        vec4 c = mix(a, b, smoothstep(0.0, 1.0, uMix));
        vec3 col = c.rgb * 0.86 + uFlash * vec3(0.5, 2.6, 1.4);
        float scan = smoothstep(0.03, 0.0, abs(vUv.y - fract(uFlash * 3.0))) * step(0.01, uFlash);
        gl_FragColor = vec4(col + scan * vec3(0.2, 1.6, 0.9), c.a * uShow);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  mesh.renderOrder = 5;
  return { mesh, u: material.uniforms };
}

/* ── Speed gates ─────────────────────────────────────────────────────────── */

export function wing(glass: THREE.Material) {
  const shape = new THREE.Shape();
  const w = 0.475;
  shape.moveTo(0, 0.16);
  shape.lineTo(w - 0.1, 0.16);
  shape.quadraticCurveTo(w, 0.16, w, 0.26);
  shape.lineTo(w, 0.78);
  shape.quadraticCurveTo(w, 1.0, w - 0.22, 1.02);
  shape.lineTo(0, 1.02);
  shape.closePath();
  const pane = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelEnabled: false, curveSegments: 10 }), glass);
  const points = shape.getPoints(12).slice(1, -1).map((p) => new THREE.Vector3(p.x, p.y, 0.006));
  const edge = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.05), 90, 0.0055, 5), new THREE.MeshBasicMaterial({ color: IDLE.clone() }));
  const group = new THREE.Group();
  group.add(pane, edge);
  return { group, edge: edge.material as THREE.MeshBasicMaterial };
}

/* ── The film ────────────────────────────────────────────────────────────── */

export async function visitorFilm(context: FilmContext): Promise<Film> {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.02, 0.03, 0.045);
  scene.fog = new THREE.FogExp2(new THREE.Color(0.1, 0.095, 0.09), 0.012);
  const time = { value: 0 };
  const light = await loadLight(context, "visitors");
  const set = placeBoxes(context, boxes, { light, ceiling: HALL.height, open: (b) => b.surface === "marble" && b.max[1] === 0 });
  scene.add(set.group);

  // The evening city through the glazed side
  const outside = new THREE.Mesh(
    new THREE.PlaneGeometry(HALL.front - HALL.back, HALL.height - 0.3),
    new THREE.ShaderMaterial({
      vertexShader: `varying vec3 vAt; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vAt = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        varying vec3 vAt; ${GLSL_NOISE} ${GLSL_SKY}
        vec3 row(vec3 d, float far, float tall, float seed, vec3 base){
          float x = (d.z / d.x) * far + vAt.z, y = (d.y / d.x) * far + vAt.y;
          float id = floor(x / 17.0) + seed, h = tall * (0.35 + 0.9 * n2h(vec2(id, seed)));
          if (y > h) return vec3(-1.0);
          vec2 c = vec2(x / 1.15, y / 2.0), f = fract(c);
          float on = step(0.68, n2h(floor(c) + seed)) * smoothstep(0.1, 0.25, f.x) * smoothstep(0.9, 0.75, f.x) * smoothstep(0.2, 0.35, f.y) * smoothstep(0.85, 0.7, f.y);
          return base + on * mix(vec3(1.0, 0.62, 0.3), vec3(0.6, 0.8, 1.0), step(0.7, n2h(floor(c) + seed + 5.0))) * 0.85;
        }
        void main(){
          vec3 d = normalize(vAt - cameraPosition);
          vec3 c = duskSky(normalize(vec3(d.z, d.y, -d.x)));
          vec3 b = row(d, 260.0, 92.0, 3.0, vec3(0.075, 0.1, 0.15)); if (b.x >= 0.0) c = b;
          vec3 a = row(d, 130.0, 40.0, 11.0, vec3(0.03, 0.043, 0.068)); if (a.x >= 0.0) c = a;
          gl_FragColor = vec4(c * 0.9, 1.0);
        }`,
    })
  );
  outside.rotation.y = -Math.PI / 2;
  outside.position.set(HALL.x - 0.02, HALL.height / 2 + 0.15, (HALL.front + HALL.back) / 2);
  scene.add(outside);

  // Ring lights
  const wire = new THREE.MeshBasicMaterial({ color: 0x0a0a0a });
  const ringLight = new THREE.MeshBasicMaterial({ color: new THREE.Color(7.4, 5.9, 4.2) });
  const ringShell = new THREE.MeshStandardMaterial({ color: 0x8f6f45, metalness: 0.9, roughness: 0.35 });
  for (const [x, y, z, r] of RINGS) {
    const lit = new THREE.Mesh(new THREE.TorusGeometry(r, 0.028, 10, 96).rotateX(Math.PI / 2), ringLight);
    const shell = new THREE.Mesh(new THREE.TorusGeometry(r, 0.04, 10, 96).rotateX(Math.PI / 2), ringShell);
    lit.position.set(x, y, z);
    shell.position.set(x, y + 0.032, z);
    scene.add(lit, shell);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + x;
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, HALL.height - y, 4), wire);
      w.position.set(x + Math.cos(a) * r, (HALL.height + y) / 2, z + Math.sin(a) * r);
      scene.add(w);
    }
  }
  await context.breathe();

  // What metal and glass reflect is the lobby itself
  scene.environment = environmentFrom(context.renderer, scene, new THREE.Vector3(0, 1.7, -1));
  scene.environmentIntensity = 1;
  makeReflective(set.meshes["open:marble"], context, { wet: 0, strength: 1.25, ripple: 0.012 });
  await context.breathe();

  /* Signs */
  const sign = glowText(lettering("OFFICEX", 150, "26px"), 3.0, new THREE.Color(3.4, 2.7, 1.9));
  sign.position.set(-6.1, 2.45, -6.3);
  scene.add(sign);
  const upArrow = paint(128, 128, (g) => {
    g.fillStyle = "#000";
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = "#fff";
    g.lineWidth = 15;
    g.lineCap = g.lineJoin = "round";
    g.beginPath();
    g.moveTo(30, 72);
    g.lineTo(64, 38);
    g.lineTo(98, 72);
    g.moveTo(64, 40);
    g.lineTo(64, 98);
    g.stroke();
  });
  const arrows = instances(new THREE.PlaneGeometry(0.17, 0.17), new THREE.MeshBasicMaterial({ map: upArrow, color: new THREE.Color(2.6, 1.9, 1.1), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }), LIFTS.map((x) => placed(x, 2.66, HALL.back + 0.05)));
  scene.add(arrows);

  /* Gates */
  const glass = new THREE.MeshStandardMaterial({ color: 0xbfe6e2, transparent: true, opacity: 0.13, roughness: 0.04, metalness: 0, side: THREE.DoubleSide, depthWrite: false });
  const capMaterial = new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.08, metalness: 0.2 });
  const trim = new THREE.MeshStandardMaterial({ color: 0xa9adb0, roughness: 0.28, metalness: 0.95 });
  const length = GATE.z1 - GATE.z0;
  const middle = (GATE.z0 + GATE.z1) / 2;
  const caps = instances(new RoundedBoxGeometry(GATE.half * 2 + 0.014, 0.03, length + 0.03, 3, 0.012), capMaterial, CABINETS.map((x) => placed(x, GATE.height + 0.012, middle)));
  const rails = instances(new THREE.BoxGeometry(1, 1, 1), trim, CABINETS.flatMap((x) => [placed(x, GATE.height - 0.02, middle, GATE.half * 2 + 0.008, 0.012, length + 0.012), placed(x, 0.03, middle, GATE.half * 2 + 0.01, 0.06, length + 0.014)]));
  scene.add(caps, rails);
  const strips = CABINETS.map((x, i) => {
    const material = new THREE.ShaderMaterial({
      uniforms: { uIdle: { value: IDLE }, uGo: { value: GO }, uWave: { value: 0 }, uTime: time },
      vertexShader: `varying float vZ; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vZ = w.z; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `varying float vZ; uniform vec3 uIdle, uGo; uniform float uWave, uTime;
        void main(){ float along = (${GATE.z1.toFixed(2)} - vZ) / ${length.toFixed(2)}; float on = smoothstep(along - 0.12, along + 0.02, uWave * 1.15);
          float breathe = 0.72 + 0.28 * sin(uTime * 2.0 - along * 3.0); float edge = exp(-pow((uWave * 1.15 - along) * 9.0, 2.0)) * step(0.01, uWave) * step(uWave, 0.99);
          gl_FragColor = vec4(mix(uIdle * breathe * 0.8, uGo, on) + edge * vec3(2.0, 6.0, 3.0), 1.0); }`,
    });
    const g = merge([
      new THREE.BoxGeometry(0.006, 0.018, length - 0.1).translate(GATE.half + 0.004, 0.8, 0),
      new THREE.BoxGeometry(0.006, 0.018, length - 0.1).translate(-GATE.half - 0.004, 0.8, 0),
      new THREE.BoxGeometry(0.018, 0.72, 0.006).translate(0, 0.46, length / 2 + 0.004),
    ]);
    const mesh = new THREE.Mesh(g, material);
    mesh.position.set(x, 0, middle);
    scene.add(mesh);
    return { material, lane: i };
  });
  // Readers on top, near the entry end
  const readers = CABINETS.map((x) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.043, 0.056, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: IDLE.clone() }));
    m.position.set(x, GATE.height + 0.0285, GATE.z1 - 0.26);
    scene.add(m);
    return m.material as THREE.MeshBasicMaterial;
  });
  const wings = CABINETS.slice(0, -1).flatMap((x, lane) =>
    [1, -1].map((side) => {
      const w = wing(glass);
      const from = side > 0 ? x + GATE.half : CABINETS[lane + 1] - GATE.half;
      w.group.position.set(from, 0, GATE.wing);
      w.group.scale.x = side;
      scene.add(w.group);
      return { ...w, lane, side, from };
    })
  );
  // Glass rails closing the line to the walls
  const fence = (x0: number, x1: number) => {
    const pane = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.98, 0.014), glass);
    pane.position.set((x0 + x1) / 2, 0.52, middle);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.03, 0.05), trim);
    rail.position.set((x0 + x1) / 2, 1.02, middle);
    scene.add(pane, rail);
  };
  fence(-8.95, CABINETS[0] - GATE.half);
  fence(CABINETS[3] + GATE.half, 8.7);
  await context.breathe();

  /* Trees by the window */
  const foliage: Leaf[] = [];
  const wood: THREE.BufferGeometry[] = [];
  for (const [z, h, seed] of [[-9.6, 3.1, 4], [-4.9, 3.0, 12], [0.4, 3.2, 19]]) {
    const t = growTree(seed, h, 1, 1900);
    wood.push(t.wood.translate(7.6, 0.45, z));
    t.leaves.forEach((l) => l.at.add(new THREE.Vector3(7.6, 0.45, z)));
    foliage.push(...t.leaves);
  }
  const plants = leaves(foliage, new THREE.Color(0.2, 0.34, 0.14), time);
  scene.add(plants, new THREE.Mesh(merge(wood), new THREE.MeshStandardMaterial({ color: 0x3a2c20, roughness: 0.95 })));

  /* Light on the people */
  const key = new THREE.SpotLight(new THREE.Color(1, 0.86, 0.68), 120, 16, 0.62, 0.8, 1.8);
  key.position.set(1.1, 4.7, -8.4);
  key.target.position.set(0, 0, -1.6);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(4096);
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 16;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.015;
  key.shadow.radius = 4;
  const back = new THREE.PointLight(new THREE.Color(1, 0.88, 0.72), 16, 12, 1.8);
  back.position.set(-1.6, 3.9, 1.2);
  const phoneLight = new THREE.PointLight(new THREE.Color(0.5, 1, 0.82), 0, 2.2, 1.8);
  scene.add(key, key.target, back, phoneLight);
  await context.breathe();

  /* People */
  const cloth = context.surfaces.fabric;
  const visitor = buildFigure(STANDING, {
    top: new THREE.Color(0.06, 0.078, 0.125), trousers: new THREE.Color(0.055, 0.07, 0.112), shoes: new THREE.Color(0.03, 0.018, 0.012),
    skin: new THREE.Color(0.44, 0.26, 0.17), hair: new THREE.Color(0.022, 0.014, 0.01), collar: new THREE.Color(0.76, 0.77, 0.78), coat: 0.13, build: 1.14,
  }, cloth);
  visitor.group.scale.setScalar(1.07);
  await context.breathe();
  const host = buildFigure(STANDING, {
    top: new THREE.Color(0.075, 0.3, 0.27), trousers: new THREE.Color(0.05, 0.05, 0.055), shoes: new THREE.Color(0.03, 0.02, 0.016),
    skin: new THREE.Color(0.5, 0.3, 0.2), hair: new THREE.Color(0.035, 0.02, 0.013), collar: new THREE.Color(0.72, 0.7, 0.66), coat: 0.1, longHair: true, build: 0.97,
  }, cloth);
  host.group.position.set(1.5, 0, -6.5);
  host.group.rotation.y = -1.22;
  scene.add(visitor.group, host.group);

  const phone = (bone: THREE.Bone, tip: [number, number, number]) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new RoundedBoxGeometry(0.075, 0.155, 0.009, 3, 0.004), capMaterial);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.068, 0.146), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.7, 1.7, 1.4) }));
    face.position.z = 0.0052;
    g.add(body, face);
    g.position.set(...tip);
    bone.add(g);
    return g;
  };
  const visitorPhone = phone(visitor.bones.handL, [0.0, -0.12, 0.035]);
  visitorPhone.rotation.set(-1.9, 0, 0);
  const hostPhone = phone(host.bones.handR, [0, -0.11, 0.03]);
  hostPhone.rotation.set(-2.1, 0, 0);
  // Laptop bag
  const bag = new THREE.Group();
  const leather = new THREE.MeshStandardMaterial({ color: 0x2b170c, roughness: 0.5 });
  const sack = new THREE.Mesh(new RoundedBoxGeometry(0.085, 0.29, 0.4, 4, 0.03), leather);
  sack.position.y = -0.33;
  const grip = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.009, 8, 20, Math.PI).rotateY(Math.PI / 2), leather);
  grip.position.y = -0.19;
  sack.castShadow = true;
  bag.add(sack, grip);
  visitor.bones.handR.add(bag);
  await context.breathe();

  /* The pass, and the message to the host */
  const pass = floating(
    card((g) => {
      messageTop(g);
      rounded(g, 40, 160, CARD_W - 80, 600, 34, "#ffffff");
      qr(g, 145, 190, 350);
      g.textAlign = "center";
      g.fillStyle = "#0b2b30";
      g.font = `800 58px ${FONT}`;
      g.fillText("Your visitor pass", CARD_W / 2, 625);
      g.fillStyle = "#4b666a";
      g.font = `600 42px ${FONT}`;
      g.fillText("Level 9, today 10:30", CARD_W / 2, 695);
      g.textAlign = "left";
    }),
    card((g) => {
      messageTop(g);
      rounded(g, 40, 160, CARD_W - 80, 600, 34, "#ffffff");
      tick(g, CARD_W / 2, 320, 108);
      g.textAlign = "center";
      g.fillStyle = "#0b2b30";
      g.font = `800 92px ${FONT}`;
      g.letterSpacing = "-3px";
      g.fillText("Checked in", CARD_W / 2, 555);
      g.letterSpacing = "0px";
      g.fillStyle = "#0a6a5c";
      g.font = `700 62px ${FONT}`;
      g.fillText("in 18 seconds", CARD_W / 2, 660);
      g.textAlign = "left";
    }),
    1.0,
    1.25
  );
  const alert = floating(
    paint(1000, 420, (g) => {
      rounded(g, 0, 0, 1000, 420, 54, "#eef6f3");
      g.fillStyle = "#ffc672";
      g.beginPath();
      g.arc(130, 130, 74, 0, 7);
      g.fill();
      // Bell
      g.fillStyle = "#3b2705";
      g.beginPath();
      g.moveTo(92, 156);
      g.quadraticCurveTo(106, 142, 106, 116);
      g.quadraticCurveTo(108, 88, 130, 86);
      g.quadraticCurveTo(152, 88, 154, 116);
      g.quadraticCurveTo(154, 142, 168, 156);
      g.closePath();
      g.fill();
      g.beginPath();
      g.arc(130, 166, 11, 0, Math.PI);
      g.fill();
      g.fillStyle = "#4b666a";
      g.font = `700 62px ${FONT}`;
      g.fillText("Host alert, just now", 232, 152);
      g.fillStyle = "#0b2b30";
      g.font = `800 82px ${FONT}`;
      g.letterSpacing = "-3px";
      g.fillText("Your visitor has", 56, 288);
      g.fillText("arrived", 56, 376);
    }),
    null,
    1.5,
    0.63
  );
  scene.add(pass.mesh, alert.mesh);
  const flare = halo(new THREE.Color(0.35, 1, 0.6), 1.5, 1.5);
  flare.position.set(CABINETS[1], GATE.height + 0.06, GATE.z1 - 0.26);
  scene.add(flare);

  /* Movement */
  const START = 3.1;
  const STOP = -1.62;
  const INSIDE = -5.4;
  const reader = new THREE.Vector3(CABINETS[1], GATE.height + 0.05, GATE.z1 - 0.26);
  const restPass = new THREE.Vector3(-1.72, 2.02, -2.3);
  const at = new THREE.Vector3();

  const pose = (t: number, camera: THREE.PerspectiveCamera, view: Viewport): Window => {
    time.value = t;

    /* Visitor: already walking, slows at the reader, goes on through */
    const u = clamp01(t / T.read);
    const first = u < 0.8 ? u / 0.9 : 0.8889 + 0.1111 * (1 - (1 - (u - 0.8) / 0.2) ** 2);
    const v = clamp01((t - T.go) / (T.end - 0.5 - T.go));
    const ramp = 0.22;
    const top = 1 / (1 - ramp);
    const second = v < ramp ? (top * v * v) / (2 * ramp) : v > 1 - ramp ? 1 - (top * (1 - v) ** 2) / (2 * ramp) : top * (v - ramp / 2);
    const z = t < T.go ? lerp(START, STOP, first) : lerp(STOP, INSIDE, second);
    const travelled = START - z;
    const pace = t < T.go ? 1 - ease(t, T.read - 0.55, T.read + 0.05) * 0.96 : ease(t, T.go, T.go + 0.4) * (1 - ease(t, T.end - 1.15, T.end - 0.55) * 0.97);
    walk(visitor, travelled, pace);
    const x = lerp(0.18, -0.06, ease(t, 0, 2.4)) + 0.1 * ease(t, T.go, T.end);
    visitor.group.position.set(x, 0, z);
    visitor.group.rotation.y = Math.PI - 0.12 * ease(t, T.end - 1.5, T.end - 0.4);

    // Phone hand: carried in view, held to the reader, lowered again
    const show = ease(t, 0.1, 0.8);
    const reach = ease(t, T.scan, T.read) * (1 - ease(t, T.go - 0.05, T.go + 0.6));
    const lower = ease(t, T.go + 0.1, T.go + 1.0);
    const held = show * (1 - lower);
    const arm = visitor.bones.armL;
    const fore = visitor.bones.foreL;
    arm.rotation.x = lerp(lerp(arm.rotation.x, -0.42, held), -0.92, reach);
    arm.rotation.z = lerp(0.02, 0.3, reach);
    fore.rotation.x = lerp(lerp(fore.rotation.x, -1.45, held), -0.62, reach);
    visitor.bones.armR.rotation.x *= 0.35;
    visitor.bones.foreR.rotation.x = -0.08;
    bag.rotation.x = -visitor.bones.armR.rotation.x - visitor.bones.chest.rotation.x;
    visitor.bones.head.rotation.x = 0.22 * held * (1 - reach) + 0.1 * reach;

    /* Gate */
    const wave = ease(t, T.read, T.read + 0.6);
    strips.forEach((s) => (s.material.uniforms.uWave.value = s.lane === 1 || s.lane === 2 ? wave : 0));
    readers[1].color.lerpColors(IDLE, GO, wave).multiplyScalar(1 + 2.5 * Math.exp(-(((t - T.read) / 0.16) ** 2)));
    const open = ease(t, T.open, T.open + 0.55);
    for (const w of wings) {
      const mine = w.lane === 1;
      w.group.position.x = w.from - w.side * (mine ? open * 0.43 : 0);
      w.edge.color.lerpColors(IDLE, GO, mine ? wave : 0).multiplyScalar(0.75);
    }
    (flare.material as THREE.ShaderMaterial).uniforms.uColor.value.setRGB(0.35, 1, 0.6).multiplyScalar(2.4 * Math.exp(-(((t - T.read - 0.05) / 0.2) ** 2)));

    /* Pass: rises from the phone, dives into the reader, comes back as a receipt */
    const born = ease(t, T.pass, T.pass + 0.55);
    const dive = ease(t, T.scan, T.read);
    const back2 = ease(t, T.read + 0.35, T.read + 1.35);
    at.set(x - 0.98, 1.72 + 0.03 * Math.sin(t * 2), z - 0.35);
    if (t < T.read + 0.3) {
      pass.mesh.position.copy(at).lerp(reader, dive);
      pass.mesh.scale.setScalar(Math.max(0.001, born * 0.74 * (1 - dive * 0.94)));
      pass.u.uMix.value = 0;
      pass.u.uShow.value = 1 - ease(t, T.read - 0.08, T.read + 0.04);
      pass.u.uFlash.value = ease(t, T.scan - 0.1, T.scan + 0.1) * 0.25;
    } else {
      pass.mesh.position.copy(reader).lerp(restPass, back2);
      pass.mesh.position.y += Math.sin(back2 * Math.PI) * 0.18;
      pass.mesh.scale.setScalar(Math.max(0.001, back2));
      pass.u.uMix.value = 1;
      pass.u.uShow.value = ease(t, T.read + 0.35, T.read + 0.6);
      pass.u.uFlash.value = 0;
    }

    /* Host */
    const told = ease(t, T.host, T.host + 0.55);
    alert.mesh.position.set(1.78, lerp(1.72, 2.1, told), -2.55);
    alert.mesh.scale.setScalar(Math.max(0.001, told));
    alert.u.uShow.value = told;
    walk(host, 0.33, 0);
    const look = ease(t, T.host + 0.1, T.host + 0.6) * (1 - 0.75 * ease(t, T.end - 1.0, T.end - 0.3));
    host.bones.armR.rotation.x = -0.5;
    host.bones.foreR.rotation.x = -1.5;
    host.bones.foreR.rotation.y = 0.35;
    host.bones.foreL.rotation.x = -0.35;
    host.bones.head.rotation.x = 0.08 + 0.3 * look;
    phoneLight.position.set(1.0, 1.32, -6.3);
    phoneLight.intensity = 0.22 * told;
    (hostPhone.children[1] as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>).material.color.setRGB(0.7, 1.7, 1.4).multiplyScalar(0.25 + 1.3 * told);

    /* Camera: follows, then stands just outside the gates */
    const go = ease(t, T.glide, T.rest);
    camera.position.set(lerp(0.5, 0, go), lerp(1.72, 1.56, go), lerp(8.9, 3.25, go));
    camera.rotation.set(0, 0, 0);

    const aspect = view.width / view.height;
    const wide = view.width >= 1024;
    // The wall sign would end up beside the page copy, so it goes out as the camera settles
    sign.material.color.setRGB(3.4, 2.7, 1.9).multiplyScalar(wide ? 1 - ease(t, T.copy - 1.3, T.copy) : 1);
    const depth = camera.position.z - GATE.z1 + 0.4;
    const span = 5.5;
    const perMetre = wide ? Math.min(132, (view.width / 2 - 70) / span) : Math.min((view.safe ?? view.width) / 5.3, view.height / 3.3);
    const halfM = view.height / perMetre / 2;
    const ground = wide ? 0.2 : 0.1;
    const final = {
      half: halfM / depth,
      cy: (-camera.position.y + halfM * (1 - 2 * ground)) / depth,
      cx: wide ? -(64 + (span / 2) * perMetre) / perMetre / depth : 0,
    };
    const k = ease(t, T.glide + 0.7, T.rest + 0.2);
    const half = lerp(aspect < 1.7 ? 0.33 : 0.36, final.half, k);
    const cy = lerp(0.05, final.cy, k);
    const cx = lerp(0, final.cx, k);
    return { left: cx - half * aspect, right: cx + half * aspect, top: cy + half, bottom: cy - half };
  };

  return {
    scene,
    duration: T.end,
    copyAt: T.copy,
    pose,
    mirror: { y: 0, hide: [set.meshes["open:marble"], flare] },
    grade: { exposure: 1.02, bloom: 0.15, shadows: [0.0, 0.005, 0.012], highlights: [1.02, 1.0, 0.96], saturation: 1.05, contrast: 1.07, vignette: 0.5, fringe: 0.0014, grain: 0.0035 },
  };
}

visitorFilm.surfaces = ["marble", "travertine", "walnut", "carpet", "plaster", "fabric"] as const;
