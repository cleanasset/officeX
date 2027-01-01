import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Film, FilmContext, Viewport, Window } from "../engine";
import { buildFigure, SEATED, STANDING, walk, type Figure } from "../figure";
import { clamp01, ease, environmentFrom, growTree, halo, hedgeLeaves, instances, leaves, lerp, loadLight, makeReflective, makeSky, merge, placeBoxes, placed, windowsMaterial, type Leaf } from "../place";
import { paint } from "../textures";
import { FONT, glowText, lettering, rounded, tick } from "../ui";
import { random } from "../boxes";
import { boxes, CEILING, DESK, FLOOR, FRONT, HEDGE } from "./layout";

/**
 * Rent Roll: blue hour outside an office building. A woman opens the gate, the camera
 * glides over the wet forecourt towards two lit offices, the tenant pays from a computer
 * and the owner receives it on theirs. It ends on that view, lens shifted so the offices
 * sit beside the page copy.
 */

const WARM = new THREE.Color(1, 0.6, 0.28);

/* Story beats, seconds */
const T = { push: 2.15, open: 2.35, opened: 3.7, go: 2.5, arrive: 5.5, press: 5.55, fly: 5.7, land: 6.75, end: 7.7, copy: 5.15 };

/* ── Gate ────────────────────────────────────────────────────────────────── */

const HINGE = 2.03;
const LEAF = 2.0;
const topOf = (x: number) => 2.05 + 0.62 * Math.pow(x / LEAF, 1.8);

function spiral(cx: number, cy: number, size: number, flipX: number, flipY: number, turns = 1.6) {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= 34; i++) {
    const k = i / 34;
    const a = k * turns * Math.PI * 2;
    const r = size * (1 - k * 0.86);
    points.push(new THREE.Vector3(cx + Math.cos(a) * r * flipX, cy + Math.sin(a) * r * flipY, 0));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 46, 0.011, 6);
}

/** One wrought-iron leaf, hinged at x = 0 and reaching to x = LEAF. */
function gateLeaf(iron: THREE.Material, brass: THREE.Material) {
  const leaf = new THREE.Group();
  const solid: THREE.BufferGeometry[] = [];
  const bar = (x0: number, y0: number, x1: number, y1: number, w: number, d: number) => {
    const length = Math.hypot(x1 - x0, y1 - y0);
    const g = new RoundedBoxGeometry(length, w, d, 1, Math.min(w, d) * 0.18);
    g.rotateZ(Math.atan2(y1 - y0, x1 - x0));
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
    solid.push(g);
  };
  bar(0.03, 0.06, 0.03, topOf(0) + 0.03, 0.06, 0.06);
  bar(LEAF - 0.03, 0.06, LEAF - 0.03, topOf(LEAF) + 0.05, 0.06, 0.06);
  for (const y of [0.1, 0.52, 1.02, 1.14]) bar(0.03, y, LEAF - 0.03, y, 0.042, 0.03);
  const arch = new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => new THREE.Vector3(0.03 + ((LEAF - 0.06) * i) / 8, topOf((LEAF * i) / 8), 0)));
  solid.push(new THREE.TubeGeometry(arch, 40, 0.024, 8));
  // Scrolls between the two middle rails and in the lower panels
  for (let i = 0; i < 8; i++) {
    const x = 0.16 + i * 0.24;
    solid.push(spiral(x, 1.08, 0.048, i % 2 ? -1 : 1, 1, 1.2));
  }
  for (let i = 0; i < 4; i++) {
    const x = 0.27 + i * 0.485;
    for (const sx of [1, -1]) for (const sy of [1, -1]) solid.push(spiral(x + sx * 0.085, 0.31 + sy * 0.085, 0.078, sx, sy, 1.5));
    solid.push(new THREE.TorusGeometry(0.03, 0.01, 6, 16).translate(x, 0.31, 0));
  }
  const frame = new THREE.Mesh(merge(solid), iron);
  frame.castShadow = true;
  leaf.add(frame);

  const xs = Array.from({ length: 15 }, (_, i) => 0.03 + (i + 1) * ((LEAF - 0.06) / 16));
  const rods = instances(
    new THREE.CylinderGeometry(0.0105, 0.0105, 1, 7),
    iron,
    xs.map((x) => placed(x, (0.52 + topOf(x) + 0.1) / 2, 0, 1, topOf(x) + 0.1 - 0.52, 1))
  );
  const spear = new THREE.LatheGeometry([[0, 0.17], [0.006, 0.14], [0.021, 0.075], [0.024, 0.055], [0.011, 0.03], [0.018, 0.018], [0.018, 0.008], [0.01, 0]].map(([r, y]) => new THREE.Vector2(r, y)), 10);
  const spears = instances(spear, brass, xs.map((x) => placed(x, topOf(x) + 0.09, 0)));
  const collars = instances(new THREE.TorusGeometry(0.017, 0.008, 6, 12).rotateX(Math.PI / 2), iron, xs.flatMap((x) => [placed(x, 1.5, 0), placed(x, 1.54, 0)]));
  for (const m of [rods, spears, collars]) {
    m.castShadow = true;
    leaf.add(m);
  }
  const handle = new THREE.Mesh(merge([new THREE.CylinderGeometry(0.012, 0.012, 0.34, 10).translate(LEAF - 0.06, 1.02, 0.07), new THREE.SphereGeometry(0.018, 10, 8).translate(LEAF - 0.06, 1.19, 0.07), new THREE.SphereGeometry(0.018, 10, 8).translate(LEAF - 0.06, 0.85, 0.07)]), brass);
  leaf.add(handle);
  return leaf;
}

function lantern(iron: THREE.Material) {
  const group = new THREE.Group();
  const frame: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.15, 0.19, 0.06, 6).translate(0, 0.03, 0), new THREE.ConeGeometry(0.24, 0.17, 6).translate(0, 0.62, 0), new THREE.SphereGeometry(0.03, 10, 8).translate(0, 0.73, 0)];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    frame.push(new THREE.CylinderGeometry(0.009, 0.009, 0.48, 5).translate(Math.cos(a) * 0.165, 0.3, Math.sin(a) * 0.165));
  }
  group.add(new THREE.Mesh(merge(frame), iron));
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.14, 0.47, 6, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 0.86, 0.4), transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }));
  glass.position.y = 0.3;
  const bulb = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.13, 4, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(15, 8.6, 3.9) }));
  bulb.position.y = 0.28;
  group.add(glass, bulb, halo(WARM, 1.9, 0.34).translateY(0.3));
  return group;
}

/* ── Furniture ───────────────────────────────────────────────────────────── */

export function officeChair(cover: THREE.Color, maps: FilmContext["surfaces"]["fabric"]) {
  const group = new THREE.Group();
  const plastic = new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.5, metalness: 0.1 });
  const cloth = new THREE.MeshStandardMaterial({ color: cover, roughness: 0.85, map: maps.map, normalMap: maps.normalMap });
  const base: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.03, 0.03, 0.28, 12).translate(0, 0.25, 0), new THREE.CylinderGeometry(0.055, 0.055, 0.06, 12).translate(0, 0.1, 0)];
  for (let i = 0; i < 5; i++) {
    const leg = new RoundedBoxGeometry(0.3, 0.035, 0.05, 2, 0.014).rotateZ(-0.12).translate(0.17, 0.085, 0);
    const wheel = new THREE.CylinderGeometry(0.03, 0.03, 0.045, 12).rotateX(Math.PI / 2).translate(0.31, 0.03, 0);
    for (const g of [leg, wheel]) base.push(g.rotateY((i / 5) * Math.PI * 2 + 0.3));
  }
  for (const s of [1, -1]) base.push(new RoundedBoxGeometry(0.055, 0.03, 0.27, 2, 0.012).translate(0.285 * s, 0.64, 0.02), new RoundedBoxGeometry(0.03, 0.22, 0.045, 2, 0.012).translate(0.285 * s, 0.53, -0.02));
  group.add(new THREE.Mesh(merge(base), plastic));
  const seat = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.085, 0.48, 4, 0.04), cloth);
  seat.position.set(0, 0.44, 0.02);
  const back = new RoundedBoxGeometry(0.47, 0.56, 0.065, 6, 0.032);
  const p = back.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    p.setXYZ(i, x * (1 - 0.1 * (y / 0.28)), y, p.getZ(i) + x * x * 0.75 - 0.05 * Math.cos(y * 5));
  }
  back.computeVertexNormals();
  const rest = new THREE.Mesh(back, cloth);
  rest.position.set(0, 0.8, -0.27);
  rest.rotation.x = 0.1;
  const spine = new THREE.Mesh(new RoundedBoxGeometry(0.07, 0.5, 0.03, 2, 0.012), plastic);
  spine.position.set(0, 0.62, -0.335);
  spine.rotation.x = 0.1;
  group.add(seat, rest, spine);
  return group;
}

/* ── Screens ─────────────────────────────────────────────────────────────── */

const W = 1420;
const H = 660;

function chrome(g: CanvasRenderingContext2D, title: string, who: string) {
  g.fillStyle = "#f6faf9";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#0b3b3a";
  g.fillRect(0, 0, W, 74);
  g.fillStyle = "#ffffff";
  g.font = `800 34px ${FONT}`;
  g.fillText("OFFICEX", 40, 49);
  g.font = `500 28px ${FONT}`;
  g.fillStyle = "#a9d6cf";
  g.fillText(title, 220, 48);
  g.textAlign = "right";
  g.fillText(who, W - 40, 48);
  g.textAlign = "left";
}
function result(g: CanvasRenderingContext2D, title: string, who: string, big: string) {
  chrome(g, title, who);
  tick(g, W / 2, 170, 66);
  g.textAlign = "center";
  g.fillStyle = "#06262b";
  g.font = `800 178px ${FONT}`;
  g.letterSpacing = "-5px";
  g.fillText(big, W / 2, 425);
  g.fillStyle = "#0a6a5c";
  g.font = `800 150px ${FONT}`;
  g.fillText("₹50,000", W / 2, 605);
  g.letterSpacing = "0px";
  g.textAlign = "left";
}

function screens() {
  const payBefore = paint(W, H, (g) => {
    chrome(g, "My rent", "Tenant");
    g.textAlign = "center";
    g.fillStyle = "#5b7478";
    g.font = `600 46px ${FONT}`;
    g.fillText("April rent", W / 2, 170);
    g.fillStyle = "#0b2b30";
    g.font = `800 150px ${FONT}`;
    g.fillText("₹50,000", W / 2, 325);
    rounded(g, W / 2 - 300, 400, 600, 160, 34, "#0d7b6c");
    g.fillStyle = "#ffffff";
    g.font = `800 84px ${FONT}`;
    g.fillText("Pay rent", W / 2, 510);
    g.textAlign = "left";
  });
  const getBefore = paint(W, H, (g) => {
    chrome(g, "Rent roll", "Property owner");
    const rows = ["Consulting", "IT services", "Bank branch", "Retail store"];
    rows.forEach((name, i) => {
      const y = 112 + i * 130;
      rounded(g, 40, y, W - 80, 108, 20, "#ffffff");
      rounded(g, 70, y + 27, 54, 54, 14, "#d5ebe6");
      g.fillStyle = "#0b2b30";
      g.font = `700 44px ${FONT}`;
      g.fillText(name, 156, y + 70);
      rounded(g, W - 340, y + 28, 250, 52, 26, i === 1 ? "#fdebc8" : "#d9f1e8");
      g.fillStyle = i === 1 ? "#8a5a05" : "#0c6d54";
      g.font = `700 32px ${FONT}`;
      g.textAlign = "center";
      g.fillText(i === 1 ? "Due today" : "Paid", W - 215, y + 65);
      g.textAlign = "left";
    });
  });
  return {
    pay: [payBefore, paint(W, H, (g) => result(g, "My rent", "Tenant", "Rent sent"))],
    get: [getBefore, paint(W, H, (g) => result(g, "Rent roll", "Property owner", "Rent received"))],
  };
}

function monitor(maps: THREE.Texture[], shell: THREE.Material) {
  const group = new THREE.Group();
  const face = new THREE.ShaderMaterial({
    uniforms: { tA: { value: maps[0] }, tB: { value: maps[1] }, uMix: { value: 0 }, uPress: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform sampler2D tA, tB; uniform float uMix, uPress;
      void main(){
        vec3 a = texture2D(tA, vUv).rgb, b = texture2D(tB, vUv).rgb;
        float wipe = smoothstep(0.0, 0.12, uMix * 1.12 - distance(vUv, vec2(0.5, 0.3)) * 1.1);
        vec3 c = mix(a * (1.0 - 0.25 * uPress), b, wipe);
        gl_FragColor = vec4(c * 0.92, 1.0);
      }`,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(DESK.screenW, DESK.screenH), face);
  screen.position.z = 0.004;
  const body = new THREE.Mesh(new RoundedBoxGeometry(DESK.screenW + 0.03, DESK.screenH + 0.03, 0.03, 3, 0.012), shell);
  body.position.z = -0.0165;
  const drop = DESK.screenY - DESK.top;
  const stand = new THREE.Mesh(merge([new RoundedBoxGeometry(0.09, drop, 0.03, 2, 0.01).translate(0, -drop / 2, -0.06), new RoundedBoxGeometry(0.34, 0.014, 0.22, 2, 0.006).translate(0, -drop + 0.008, -0.03)]), shell);
  group.add(body, stand, screen);
  group.position.set(0, DESK.screenY, 0);
  return { group, face };
}

/* ── The film ────────────────────────────────────────────────────────────── */

export async function rentRollFilm(context: FilmContext): Promise<Film> {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(new THREE.Color(0.095, 0.128, 0.19), 0.0135);
  const time = { value: 0 };
  const light = await loadLight(context, "rent-roll");

  // Light from the evening sky and the building, used for reflections in metal and glass
  const around = new THREE.Scene();
  around.add(makeSky());
  const card = new THREE.Mesh(new THREE.PlaneGeometry(9, 3), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 2.3, 1.35), side: THREE.DoubleSide }));
  card.position.set(0, 1.2, -9);
  const earth = new THREE.Mesh(new THREE.CircleGeometry(60, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.022, 0.024, 0.028) }));
  earth.position.y = -1.6;
  around.add(card, earth);
  scene.environment = environmentFrom(context.renderer, around);
  scene.environmentIntensity = 0.85;
  const sky = makeSky();
  scene.add(sky);
  await context.breathe();

  /* Ground, walls and the two offices, lit by the baked light map */
  const set = placeBoxes(context, boxes, { light, ceiling: CEILING, open: (b) => b.max[2] > FRONT + 0.05 || b.min[0] < -3.6 || b.max[0] > 3.6 });
  scene.add(set.group);
  makeReflective(set.meshes["open:paving"], context, { wet: 1, strength: 1.15, ripple: 0.045 });
  await context.breathe();

  const iron = new THREE.MeshStandardMaterial({ color: 0x0c0e10, metalness: 0.75, roughness: 0.4 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xb39358, metalness: 0.9, roughness: 0.4 });
  const black = new THREE.MeshStandardMaterial({ color: 0x0a0b0c, metalness: 0.5, roughness: 0.42 });

  /* Building above street level */
  const front = new THREE.Mesh(new THREE.PlaneGeometry(26, 6.5), windowsMaterial({ origin: [-13, 3.72], room: [2.6, 3.22, 4.6], lit: 0.66, seed: 3 }));
  front.position.set(0, 3.62 + 3.25, FRONT - 0.02);
  const sides = new THREE.Mesh(merge([new THREE.BoxGeometry(0.3, 7.1, 15).translate(13.1, 7.15, FRONT - 7.4), new THREE.BoxGeometry(0.3, 7.1, 15).translate(-13.1, 7.15, FRONT - 7.4), new RoundedBoxGeometry(26.6, 0.5, 0.7, 2, 0.05).translate(0, 10.35, FRONT + 0.02)]), black);
  const bars: THREE.Matrix4[] = [];
  for (let x = -13; x <= 13.01; x += 1.3) bars.push(placed(x, 6.87, FRONT + 0.05, 0.06, 6.5, 0.16));
  for (const y of [3.72, 6.9, 7.12, 10.1]) bars.push(placed(0, y, FRONT + 0.05, 26, y === 7.12 || y === 6.9 ? 0.07 : 0.1, 0.13));
  // Frames around the two offices
  for (const s of [-1, 1]) {
    for (const x of [0.2, 1.74, 3.31]) bars.push(placed(s * x, (FLOOR + CEILING) / 2, FRONT + 0.02, 0.045, CEILING - FLOOR, 0.08));
    bars.push(placed(s * 1.755, CEILING - 0.03, FRONT + 0.02, 3.15, 0.06, 0.08), placed(s * 1.755, FLOOR + 0.03, FRONT + 0.02, 3.15, 0.06, 0.08));
  }
  const mullions = instances(new THREE.BoxGeometry(1, 1, 1), black, bars);
  scene.add(front, sides, mullions);

  // Glass in front of the offices: almost invisible, catches the sky at an angle
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(6.3, CEILING - FLOOR),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `varying vec3 vAt; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vAt = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `varying vec3 vAt; void main(){ vec3 d = normalize(vAt - cameraPosition); float f = 0.03 + 0.97 * pow(1.0 - abs(d.z), 5.0);
        float sweep = smoothstep(0.35, 0.0, abs(fract((vAt.x + vAt.y * 0.55) * 0.42) - 0.5) - 0.06) * 0.5; gl_FragColor = vec4(vec3(0.10, 0.15, 0.21) * (f * 1.4 + 0.02 * sweep), 1.0); }`,
    })
  );
  glass.position.set(0, (CEILING + FLOOR) / 2, FRONT + 0.03);
  scene.add(glass);

  // Names over the windows, and the sign on the gate
  for (const [text, x] of [["TENANT", -1.755], ["PROPERTY OWNER", 1.755]] as const) {
    const sign = glowText(lettering(text, 104, "10px"), 2.9, new THREE.Color(1.9, 1.6, 1.2));
    sign.position.set(x, 3.27, FRONT + 0.18);
    scene.add(sign);
  }
  const arch = new THREE.Group();
  const curve = (rise: number, y: number) => new THREE.CatmullRomCurve3([-2.39, -1.6, -0.8, 0, 0.8, 1.6, 2.39].map((x) => new THREE.Vector3(x, y + rise * (1 - (x / 2.39) ** 2), 0)));
  arch.add(new THREE.Mesh(merge([new THREE.TubeGeometry(curve(0.72, 3.16), 50, 0.03, 8), new THREE.TubeGeometry(curve(0.72, 3.4), 50, 0.022, 8), ...[-1.9, -1.5, 1.5, 1.9].map((x) => spiral(x, 3.28 + 0.72 * (1 - (x / 2.39) ** 2), 0.085, Math.sign(x), 1, 1.4))]), iron));
  const plate = new THREE.Mesh(new RoundedBoxGeometry(2.3, 0.44, 0.07, 3, 0.03), black);
  plate.position.y = 4.02;
  const name = glowText(lettering("OFFICEX", 150, "26px"), 2.5, new THREE.Color(3.1, 2.3, 1.35));
  name.position.set(0, 4.02, 0.045);
  arch.add(plate, name);
  scene.add(arch);
  await context.breathe();

  /* Gate and lanterns */
  const left = gateLeaf(iron, brass);
  const right = gateLeaf(iron, brass);
  left.position.set(-HINGE, 0, 0);
  right.position.set(HINGE, 0, 0);
  right.scale.x = -1;
  scene.add(left, right);
  for (const s of [-1, 1]) {
    const lamp = lantern(iron);
    lamp.position.set(s * 2.39, 3.1, 0);
    const bulb = new THREE.PointLight(WARM, 15, 13, 1.8);
    bulb.position.set(s * 2.39, 3.42, 0.28);
    scene.add(lamp, bulb);
  }
  const pathHalos = [-2.1, -4.6, -7.1].flatMap((z) => [-1, 1].map((s) => [s * 2.77, z] as const));
  for (const [x, z] of pathHalos) {
    const h = halo(WARM, 0.95, 0.2);
    h.position.set(x, 0.54, z);
    scene.add(h);
  }
  // Light pouring out of the building towards the gate, with real shadows from the bars
  const spill = new THREE.SpotLight(new THREE.Color(1, 0.74, 0.46), 95, 26, 0.5, 0.7, 1.7);
  spill.position.set(0.5, 2.75, FRONT + 0.5);
  spill.target.position.set(0, 0.55, 2.2);
  spill.castShadow = true;
  spill.shadow.mapSize.setScalar(4096);
  spill.shadow.camera.near = 2;
  spill.shadow.camera.far = 24;
  spill.shadow.bias = -0.0006;
  spill.shadow.normalBias = 0.015;
  spill.shadow.radius = 3;
  scene.add(spill, spill.target);
  await context.breathe();

  /* Planting */
  const foliage: Leaf[] = [];
  const wood: THREE.BufferGeometry[] = [];
  const trees: Array<[number, number, number, number]> = [[-6.3, -4.4, 5.4, 5], [6.7, -4.9, 5.8, 9], [-10.6, -2.6, 6.2, 14], [10.9, -3.0, 6.0, 23], [-15.5, -6.0, 7.2, 31], [15.8, -6.4, 7.4, 37], [-20.5, -4.0, 6.4, 43], [20.8, -4.4, 6.6, 51]];
  for (const [x, z, h, seed] of trees) {
    const t = growTree(seed, h, 1, 3600);
    wood.push(t.wood.translate(x, 0, z));
    const move = new THREE.Vector3(x, 0, z);
    t.leaves.forEach((l) => l.at.add(move));
    foliage.push(...t.leaves);
  }
  const hedge = (s: number) => hedgeLeaves(new THREE.Vector3(Math.min(s * HEDGE.x0, s * HEDGE.x1), 0.04, HEDGE.z0), new THREE.Vector3(Math.max(s * HEDGE.x0, s * HEDGE.x1), HEDGE.top, HEDGE.z1), 6500, s > 0 ? 3 : 8);
  foliage.push(...hedge(1), ...hedge(-1));
  const plants = leaves(foliage, new THREE.Color(0.34, 0.5, 0.2), time);
  const trunks = new THREE.Mesh(merge(wood), new THREE.MeshStandardMaterial({ color: 0x2a2019, roughness: 0.95 }));
  const core = new THREE.Mesh(merge([1, -1].map((s) => new THREE.BoxGeometry(1.0, HEDGE.top - 0.05, 6.95).translate((s * (HEDGE.x0 + HEDGE.x1)) / 2, HEDGE.top / 2 - 0.02, (HEDGE.z0 + HEDGE.z1) / 2))), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.004, 0.007, 0.003) }));
  scene.add(plants, trunks, core);

  // City behind, lost in the haze
  const rnd = random(21);
  const towers = Array.from({ length: 46 }, () => {
    const s = rnd() < 0.5 ? -1 : 1;
    const h = 14 + rnd() * 34;
    return placed(s * (rnd() * 95), h / 2, -62 - rnd() * 50, 8 + rnd() * 12, h, 8 + rnd() * 8);
  });
  const towerMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.012, 0.017, 0.027) });
  towerMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vCity;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvCity = (instanceMatrix * vec4(position, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCity; float ch(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }")
      .replace("#include <opaque_fragment>", `vec2 cell = vec2(vCity.x + vCity.z, vCity.y) / vec2(1.25, 2.6); vec2 cf = fract(cell); float lit = step(0.7, ch(floor(cell)));
        outgoingLight += mix(vec3(1.0, 0.62, 0.3), vec3(0.7, 0.85, 1.0), step(0.75, ch(floor(cell) + 3.0))) * lit * step(0.2, cf.x) * step(cf.x, 0.8) * step(0.3, cf.y) * step(cf.y, 0.72) * 0.9;
        #include <opaque_fragment>`);
  };
  const city = instances(new THREE.BoxGeometry(1, 1, 1), towerMaterial, towers);
  scene.add(city);
  await context.breathe();

  /* People */
  const cloth = context.surfaces.fabric;
  const woman = buildFigure(STANDING, {
    top: new THREE.Color(0.3, 0.215, 0.145), trousers: new THREE.Color(0.03, 0.033, 0.042), shoes: new THREE.Color(0.02, 0.014, 0.011),
    skin: new THREE.Color(0.42, 0.24, 0.155), hair: new THREE.Color(0.03, 0.017, 0.011), coat: 0.36, longHair: true, build: 0.96,
  }, cloth);
  scene.add(woman.group);
  await context.breathe();

  const sit = (side: 1 | -1, figure: Figure, chair: THREE.Group) => {
    for (const o of [figure.group, chair]) {
      o.position.set(side * DESK.seatX, FLOOR, DESK.seatZ);
      o.rotation.y = Math.PI + side * 0.42;
      scene.add(o);
    }
    figure.bones.head.rotation.y = -side * 0.34 * -1;
  };
  const tenant = buildFigure(SEATED, {
    top: new THREE.Color(0.09, 0.19, 0.38), trousers: new THREE.Color(0.05, 0.05, 0.06), shoes: new THREE.Color(0.3, 0.28, 0.26),
    skin: new THREE.Color(0.46, 0.27, 0.18), hair: new THREE.Color(0.022, 0.014, 0.01), build: 1.12,
  }, cloth);
  sit(1, tenant, officeChair(new THREE.Color(0.17, 0.18, 0.19), cloth));
  await context.breathe();
  const owner = buildFigure(SEATED, {
    top: new THREE.Color(0.045, 0.055, 0.07), trousers: new THREE.Color(0.045, 0.05, 0.06), shoes: new THREE.Color(0.02, 0.014, 0.01),
    skin: new THREE.Color(0.4, 0.23, 0.15), hair: new THREE.Color(0.36, 0.37, 0.38), collar: new THREE.Color(0.75, 0.75, 0.74), build: 1.2,
  }, cloth);
  sit(-1, owner, officeChair(new THREE.Color(0.25, 0.12, 0.055), cloth));
  for (const s of [-1, 1]) {
    const lamp = new THREE.PointLight(s < 0 ? new THREE.Color(1, 0.72, 0.43) : new THREE.Color(1, 0.88, 0.7), 7.5, 4.4, 1.6);
    lamp.position.set(s * 1.75, CEILING - 0.25, -10.5);
    const glow = new THREE.PointLight(new THREE.Color(0.75, 0.93, 1), 1.5, 2.4, 1.8);
    glow.position.set(-s * DESK.screenX, DESK.screenY, DESK.screenZ + 0.22);
    scene.add(lamp, glow);
  }
  const images = screens();
  const payScreen = monitor(images.pay, black);
  const getScreen = monitor(images.get, black);
  payScreen.group.position.x = DESK.screenX;
  getScreen.group.position.x = -DESK.screenX;
  for (const m of [payScreen, getScreen]) {
    m.group.position.z = DESK.screenZ;
    scene.add(m.group);
  }
  // The pictures on the back walls
  const art = (x: number, y: number, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, glow: number) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: paint(512, Math.round((512 * h) / w), draw), color: new THREE.Color(glow, glow, glow) }));
    p.position.set(x, y, -12.955);
    scene.add(p);
  };
  art(-0.975, 1.65, 0.87, 0.66, (g) => {
    g.fillStyle = "#e9dfcf";
    g.fillRect(0, 0, 512, 400);
    for (const [c, x, y, r] of [["#c76a3c", 190, 210, 105], ["#274b57", 320, 170, 80], ["#dda94f", 300, 270, 58]] as const) {
      g.globalAlpha = 0.86;
      g.fillStyle = c;
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fill();
    }
  }, 0.62);
  art(1.07, 1.61, 1.1, 0.82, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 380);
    sky.addColorStop(0, "#1f3550");
    sky.addColorStop(1, "#d48a55");
    g.fillStyle = sky;
    g.fillRect(0, 0, 512, 400);
    g.fillStyle = "#12202b";
    g.fillRect(150, 70, 210, 320);
    for (let y = 0; y < 9; y++)
      for (let x = 0; x < 6; x++) {
        g.fillStyle = (x * 7 + y * 5) % 4 ? "#f4c77d" : "#3a5566";
        g.fillRect(166 + x * 31, 88 + y * 33, 21, 20);
      }
  }, 0.6);
  await context.breathe();

  /* The rupee and its trail */
  const route = new THREE.CubicBezierCurve3(new THREE.Vector3(DESK.screenX, 1.74, DESK.screenZ + 0.06), new THREE.Vector3(-1.0, 2.52, -7.7), new THREE.Vector3(1.0, 2.52, -7.7), new THREE.Vector3(-DESK.screenX, 1.74, DESK.screenZ + 0.06));
  const rupee = paint(512, 512, (g) => {
    g.fillStyle = "#777";
    g.fillRect(0, 0, 512, 512);
    g.strokeStyle = "#fff";
    g.lineWidth = 26;
    g.beginPath();
    g.arc(256, 256, 226, 0, 7);
    g.stroke();
    g.fillStyle = "#fff";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `800 330px ${FONT}`;
    g.fillText("₹", 256, 276);
  }, false);
  const gold = new THREE.MeshStandardMaterial({ color: new THREE.Color(1, 0.64, 0.2), metalness: 1, roughness: 0.26, emissive: new THREE.Color(0.95, 0.46, 0.09), emissiveIntensity: 0.55 });
  const face = gold.clone();
  face.bumpMap = rupee;
  face.bumpScale = 5;
  face.emissiveMap = rupee;
  face.emissiveIntensity = 0.95;
  const coin = new THREE.Group();
  coin.add(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.036, 64, 1, true).rotateX(Math.PI / 2), gold));
  for (const s of [1, -1]) {
    const side = new THREE.Mesh(new THREE.CircleGeometry(0.2, 64), face);
    side.position.z = 0.018 * s;
    if (s < 0) side.rotation.y = Math.PI;
    coin.add(side);
  }
  const coinGlow = halo(new THREE.Color(1, 0.62, 0.22), 1.7, 0.42);
  coin.add(coinGlow);
  const coinLight = new THREE.PointLight(new THREE.Color(1, 0.62, 0.25), 0, 4.5, 1.8);
  scene.add(coin, coinLight);

  const trailUniforms = { uHead: { value: 0 }, uTail: { value: 0 }, uTime: time };
  const trail = new THREE.Mesh(
    new THREE.TubeGeometry(route, 120, 0.011, 6),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: trailUniforms,
      vertexShader: `varying float vS; void main(){ vS = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying float vS; uniform float uHead, uTail; void main(){ float on = step(vS, uHead); float hot = exp(-(uHead - vS) * 9.0) * step(0.001, uHead) * step(uHead, 0.999); float rest = uTail * (0.45 + 0.55 * smoothstep(0.0, 0.1, vS) * smoothstep(1.0, 0.9, vS)); gl_FragColor = vec4(vec3(1.0, 0.58, 0.2) * on * (hot * 7.0 + 0.4 + rest * 1.3), 1.0); }`,
    })
  );
  const sparkCount = 700;
  const sparkGeometry = new THREE.InstancedBufferGeometry();
  sparkGeometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  sparkGeometry.setIndex([0, 1, 2, 0, 2, 3]);
  const seeds = new Float32Array(sparkCount * 4);
  const starts = new Float32Array(sparkCount * 3);
  for (let i = 0; i < sparkCount; i++) {
    const s = rnd();
    seeds.set([s, rnd(), rnd(), rnd()], i * 4);
    route.getPointAt(s).toArray(starts, i * 3);
  }
  sparkGeometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 4));
  sparkGeometry.setAttribute("aStart", new THREE.InstancedBufferAttribute(starts, 3));
  const sparks = new THREE.Mesh(sparkGeometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; attribute vec3 aStart; uniform float uT; varying vec2 vQ; varying float vL;
      void main(){
        float born = aSeed.x * ${(T.land - T.fly).toFixed(3)};
        float age = (uT - born) / (0.55 + aSeed.y * 0.75);
        vL = step(0.0, age) * max(0.0, 1.0 - age);
        vec3 drift = (aSeed.yzw - 0.5) * vec3(0.55, 0.5, 0.6) * sqrt(max(age, 0.0)) + vec3(0.0, -0.22, 0.0) * age * age;
        vec4 p = modelViewMatrix * vec4(aStart + drift, 1.0);
        p.xy += position.xy * (0.004 + 0.011 * aSeed.w) * step(0.001, vL);
        vQ = position.xy; gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `varying vec2 vQ; varying float vL; void main(){ float a = max(0.0, 1.0 - length(vQ)); gl_FragColor = vec4(vec3(1.0, 0.62, 0.24) * a * vL * 9.0, 1.0); }`,
  }));
  sparks.frustumCulled = false;
  scene.add(trail, sparks);

  /* Movement */
  const handleAt = (a: number) => [-HINGE + (LEAF - 0.06) * Math.cos(a), -(LEAF - 0.06) * Math.sin(a)] as const;
  const START = { x: -0.95, z: 3.75 };
  const pose = (t: number, camera: THREE.PerspectiveCamera, view: Viewport): Window => {
    time.value = t;

    /* Gate */
    const swing = ease(t, T.open, T.opened + 0.25) * 1.42;
    left.rotation.y = swing;
    right.rotation.y = -ease(t, T.open + 0.1, T.opened + 0.4) * 1.45;

    /* Woman: walks up, pushes, follows the leaf in, lets go */
    const walkIn = clamp01(t / T.push);
    const along = walkIn < 0.82 ? walkIn / 0.91 : 0.9011 + (1 - (1 - (walkIn - 0.82) / 0.18) ** 2) * 0.0989;
    const [hx, hz] = handleAt(Math.min(swing, 0.86));
    const reachX = hx - 0.1;
    const reachZ = hz + 0.6;
    const at = t < T.open ? { x: lerp(START.x, handleAt(0)[0] - 0.1, along), z: lerp(START.z, 0.6, along) } : { x: reachX, z: reachZ };
    const travelled = t < T.open ? along * 3.25 : 3.25 + Math.hypot(reachX - (handleAt(0)[0] - 0.1), reachZ - 0.6);
    const moving = t < T.open ? 1 - ease(t, T.push - 0.4, T.push) * 0.85 : 0.5 * (1 - ease(t, 3.1, 3.5));
    const aside = ease(t, 3.0, 3.95);
    walk(woman, travelled + aside * 1.1, Math.max(moving, 0.8 * Math.sin(aside * Math.PI)));
    woman.group.position.set(lerp(at.x, -1.62, aside), 0, lerp(at.z, -0.95, aside));
    woman.group.rotation.y = Math.PI - lerp(0.05, -0.12, along) + ease(t, T.open, 3.3) * 0.35 - aside * 1.5;
    const reach = ease(t, T.push - 0.55, T.push) * (1 - ease(t, 3.15, 3.7));
    for (const [side, k2] of [["R", 1], ["L", 0.9]] as const) {
      const arm = woman.bones[`arm${side}`];
      arm.rotation.x = lerp(arm.rotation.x, -1.28 * k2, reach);
      arm.rotation.z = lerp(0, side === "R" ? 0.1 : -0.34, reach);
      woman.bones[`fore${side}`].rotation.x = lerp(woman.bones[`fore${side}`].rotation.x, -0.22, reach);
    }

    /* Payment */
    const press = Math.max(0, 1 - Math.abs(t - T.press) / 0.14);
    payScreen.face.uniforms.uPress.value = press;
    payScreen.face.uniforms.uMix.value = ease(t, T.press + 0.05, T.press + 0.6);
    getScreen.face.uniforms.uMix.value = ease(t, T.land - 0.05, T.land + 0.5);
    tenant.bones.foreR.rotation.x = -0.1 * press;
    owner.bones.head.rotation.x = -0.1 * ease(t, T.land, T.land + 0.4);
    const s = ease(t, T.fly, T.land);
    const landed = ease(t, T.land, T.land + 0.55);
    trailUniforms.uHead.value = s;
    trailUniforms.uTail.value = landed;
    (sparks.material as THREE.ShaderMaterial).uniforms.uT.value = t - T.fly;
    // After landing the coin comes to rest at the top of its path
    const rest = landed > 0;
    const p = route.getPointAt(rest ? 0.5 : s);
    const size = rest ? landed : clamp01((t - T.fly) / 0.16) * clamp01((T.land - t) / 0.12);
    coin.position.copy(p);
    coin.visible = size > 0.01;
    coin.scale.setScalar(Math.max(0.01, size * (rest ? 1 : 0.72)));
    coin.rotation.y = rest ? (1 - landed) * -3.1 : (t - T.fly) * 9;
    coinLight.position.copy(p).add(new THREE.Vector3(0, 0, 0.2));
    coinLight.intensity = size * (rest ? 1.5 : 3);

    /* Camera: a slow approach, then one glide through the gate */
    const go = ease(t, T.go, T.arrive);
    const drift = clamp01(t / T.go);
    camera.position.set(lerp(0.34, 0, go) * Math.sin(Math.min(1, drift + go) * 1.4) , lerp(1.5, 1.52, go), lerp(12.1 - 0.95 * (1 - (1 - drift) ** 2), -1.5, go));
    camera.rotation.set(0, 0, 0);

    /* Lens: starts wide on the whole building, ends with the offices beside the copy */
    const aspect = view.width / view.height;
    const opening = { cy: 0.178, half: 0.405, cx: 0 };
    const depth = camera.position.z - FRONT;
    const wide = view.width >= 1024;
    const perMetre = wide ? Math.min(114, (view.width / 2 - 24) / 6.75) : Math.min((view.safe ?? view.width) / 6.95, view.height / 4.5);
    const halfM = view.height / perMetre / 2;
    const groundAt = wide ? 0.2 : 0.16;
    const final = {
      half: halfM / depth,
      cy: (-camera.position.y + halfM * (1 - 2 * groundAt)) / depth,
      cx: wide ? -(Math.min(view.width / 2 - 8, 24 + 7.0 * perMetre) - 3.5 * perMetre + 4) / perMetre / depth : 0,
    };
    const k3 = ease(t, T.go + 0.5, T.arrive + 0.25);
    // Phones start closer so the gate still fills the frame
    const openHalf = aspect < 1.7 ? opening.half * 0.92 : opening.half;
    const half = lerp(openHalf, final.half, k3);
    const cy = lerp(opening.cy, final.cy, k3);
    const cx = lerp(opening.cx, final.cx, k3);
    return { left: cx - half * aspect, right: cx + half * aspect, top: cy + half, bottom: cy - half };
  };

  return {
    scene,
    duration: T.end,
    copyAt: T.copy,
    pose,
    mirror: { y: 0, hide: [plants, city, glass, core, set.meshes["open:paving"], sparks] },
    grade: { exposure: 1.55, bloom: 0.14, shadows: [0.0, 0.006, 0.014], highlights: [1.03, 1.0, 0.95], saturation: 1.06, contrast: 1.06, vignette: 0.55, fringe: 0.0016, grain: 0.0035 },
  };
}

rentRollFilm.surfaces = ["paving", "stone", "oak", "walnut", "carpet", "plaster", "fabric"] as const;
