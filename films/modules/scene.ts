import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Film, FilmContext, Viewport, Window } from "../engine";
import { buildFigure, SEATED, STANDING, walk, type Figure } from "../figure";
import { clamp01, ease, environmentFrom, growTree, instances, leaves, lerp, loadLight, makeReflective, merge, placeBoxes, placed, type Leaf } from "../place";
import { officeChair } from "../rent-roll/scene";
import { paint } from "../textures";
import { FONT, glowText, lettering, rounded, tick } from "../ui";
import { floating, GO, IDLE, wing } from "../visitors/scene";
import { BACK, boxes, DESK, GATE, GROUND, LANES, ROWS, SIDE } from "./layout";

/**
 * Operate: the five OfficeX modules at work. Each area lights up, does its one job and reports
 * it done; then all five join up with OfficeX in the middle. Afterwards they keep running
 * quietly behind the page.
 */

const T = { back: 0.95, settled: 3.7, join: 3.5, joined: 4.25, copy: 4.7, end: 6.2 };
/** Length of the background loop that follows the opening, seconds. */
const LOOP = 12;

/** Areas by column + 3 * row. `on` is when the lights come up, `done` when the result shows. */
const AREAS = [
  { name: "VISITOR FLOW", on: 0.95, done: 2.0, sign: [-SIDE, 3.1] },
  { name: "OFFICEX", on: 4.0, done: 4.1, sign: null },
  { name: "HELPDESK", on: 2.75, done: 3.5, sign: [SIDE, 3.1] },
  { name: "RENT ROLL", on: -2, done: 0.55, sign: [-SIDE, 6.5] },
  { name: "COMPLIANCE", on: 1.55, done: 1.95, sign: [0, 6.5] },
  { name: "52-WEEK PPM", on: 2.15, done: 2.95, sign: [SIDE, 6.5] },
] as const;
const [VISITOR, HELP, RENT, CHECKS, PPM] = [0, 2, 3, 4, 5];
const UP = ROWS[1].y0;

const areaOf = (x: number, y: number) => (x < -2.7 ? 0 : x > 2.7 ? 2 : 1) + (y > 3.1 ? 3 : 0);

/* ── Pictures ────────────────────────────────────────────────────────────── */

const CW = 1150;
const CH = 400;
/** What an area reports when its job is done. */
function report(title: string, detail: string, more?: (g: CanvasRenderingContext2D) => void) {
  return paint(CW, CH, (g) => {
    rounded(g, 0, 0, CW, CH, 62, "#f1f8f5");
    tick(g, 150, more ? 130 : CH / 2, 84);
    g.fillStyle = "#06262b";
    g.font = `800 104px ${FONT}`;
    g.letterSpacing = "-4px";
    g.fillText(title, 275, more ? 122 : 188);
    g.letterSpacing = "-1px";
    g.fillStyle = "#0a6a5c";
    g.font = `700 66px ${FONT}`;
    g.fillText(detail, 277, more ? 208 : 288);
    more?.(g);
  });
}

const SW = 1376;
const SH = 688;
/** A list on a monitor; `done` turns the marked row green. */
function list(title: string, rows: Array<[string, string]>, done: [string, string] | null) {
  return paint(SW, SH, (g) => {
    g.fillStyle = "#f6faf9";
    g.fillRect(0, 0, SW, SH);
    g.fillStyle = "#0b3b3a";
    g.fillRect(0, 0, SW, 104);
    g.fillStyle = "#ffffff";
    g.font = `800 54px ${FONT}`;
    g.fillText(title, 44, 71);
    [...rows].forEach(([name, state], i) => {
      const y = 130 + i * 137;
      const mine = i === 0;
      const good = mine ? done !== null : state.startsWith("✓");
      rounded(g, 36, y, SW - 72, 118, 24, mine ? (done ? "#d3f2e5" : "#fff3d9") : "#ffffff");
      g.fillStyle = "#0b2b30";
      g.font = `700 58px ${FONT}`;
      g.fillText(name, 76, y + 79);
      const label = (mine && done ? done[1] : state).replace("✓ ", "");
      g.font = `800 50px ${FONT}`;
      g.textAlign = "right";
      g.fillStyle = good ? "#0c7d5f" : "#9a6404";
      g.fillText(label, SW - 76, y + 77);
      g.textAlign = "left";
    });
  });
}

/** The compliance board: six certificates, pending or valid. */
const CERTIFICATES = ["Fire NOC", "Lift licence", "Pollution", "Electrical", "Insurance", "Fire drill"];
const board = (valid: boolean) =>
  paint(1600, 850, (g) => {
    g.fillStyle = "#0c2a33";
    g.fillRect(0, 0, 1600, 850);
    CERTIFICATES.forEach((name, i) => {
      const x = 40 + (i % 3) * 513;
      const y = 40 + Math.floor(i / 3) * 395;
      rounded(g, x, y, 493, 375, 30, valid ? "#f3faf7" : "#8fa3a6");
      g.textAlign = "center";
      if (valid) tick(g, x + 246, y + 115, 72);
      else {
        g.strokeStyle = "#5b7377";
        g.lineWidth = 14;
        g.beginPath();
        g.arc(x + 246, y + 115, 64, 0, 7);
        g.stroke();
      }
      g.fillStyle = "#0b2b30";
      g.font = `800 66px ${FONT}`;
      g.letterSpacing = "-2px";
      g.fillText(name, x + 246, y + 265);
      g.letterSpacing = "0px";
      g.fillStyle = valid ? "#0c7d5f" : "#33494d";
      g.font = `700 52px ${FONT}`;
      g.fillText(valid ? "Valid" : "Checking", x + 246, y + 335);
      g.textAlign = "left";
    });
  });

/* ── Equipment ───────────────────────────────────────────────────────────── */

/** A water-cooled chiller: two vessels, compressor, pipes to the ceiling, control cabinet. */
function chiller() {
  const group = new THREE.Group();
  const paintwork = new THREE.MeshStandardMaterial({ color: 0x8ea6ad, roughness: 0.38, metalness: 0.35 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xb4babc, roughness: 0.28, metalness: 0.9 });
  const cold = new THREE.MeshStandardMaterial({ color: 0x0f6f86, roughness: 0.35, metalness: 0.2 });
  const warm = new THREE.MeshStandardMaterial({ color: 0x1d8a63, roughness: 0.35, metalness: 0.2 });
  const black = new THREE.MeshStandardMaterial({ color: 0x15181a, roughness: 0.45, metalness: 0.3 });
  const drum = (r: number, y: number, z: number, length: number) => new THREE.CylinderGeometry(r, r, length, 48).rotateZ(Math.PI / 2).translate(0, y, z);
  const vessels = [drum(0.36, 0.52, 0, 2.5), drum(0.29, 1.2, -0.1, 2.3), new THREE.CylinderGeometry(0.24, 0.27, 0.85, 36).rotateZ(Math.PI / 2).translate(-0.25, 1.68, 0), new THREE.SphereGeometry(0.25, 30, 18).translate(0.2, 1.68, 0)];
  const flanges: THREE.BufferGeometry[] = [];
  const bolts: THREE.Matrix4[] = [];
  const turn = new THREE.Euler(0, 0, Math.PI / 2);
  for (const [r, y, z, half] of [[0.36, 0.52, 0, 1.25], [0.29, 1.2, -0.1, 1.15]])
    for (const s of [-1, 1]) {
      flanges.push(new THREE.CylinderGeometry(r + 0.05, r + 0.05, 0.05, 48).rotateZ(Math.PI / 2).translate(s * half, y, z), new THREE.CylinderGeometry(r * 0.55, r + 0.02, 0.1, 40).rotateZ((-s * Math.PI) / 2).translate(s * (half + 0.07), y, z));
      for (let i = 0; i < 16; i++) bolts.push(placed(s * (half + 0.03), y + Math.cos((i * Math.PI) / 8) * (r + 0.025), z + Math.sin((i * Math.PI) / 8) * (r + 0.025), 1, 1, 1, turn));
    }
  const pipe = (points: Array<[number, number, number]>, r: number) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.12), 70, r, 20);
  const legs = [-0.95, 0.95].map((x) => new THREE.BoxGeometry(0.1, 0.3, 0.62).translate(x, 0.15, 0));
  for (const [list, material] of [
    [vessels, paintwork],
    [flanges, steel],
    [legs, black],
    [[pipe([[1.42, 0.52, 0], [1.62, 0.52, 0], [1.66, 0.62, 0], [1.66, 2.8, 0]], 0.1), pipe([[-1.32, 0.52, 0], [-1.45, 0.52, 0.1], [-1.45, 0.72, 0.12], [-1.45, 2.8, 0.1]], 0.1)], cold],
    [[pipe([[1.28, 1.2, -0.1], [1.34, 1.2, -0.1], [1.38, 1.3, -0.28], [1.38, 2.8, -0.28]], 0.085)], warm],
    [[1.05, 1.9].flatMap((y) => [[1.66, 0], [-1.45, 0.11]].map(([x, z]) => new THREE.CylinderGeometry(0.15, 0.15, 0.04, 28).translate(x, y, z))), steel],
  ] as Array<[THREE.BufferGeometry[], THREE.Material]>) {
    const mesh = new THREE.Mesh(merge(list), material);
    group.add(mesh);
  }
  group.add(instances(new THREE.CylinderGeometry(0.016, 0.016, 0.07, 6), steel, bolts));
  // Hand wheel on the near pipe
  const wheel = new THREE.Mesh(merge([new THREE.TorusGeometry(0.14, 0.016, 8, 28), new THREE.BoxGeometry(0.26, 0.016, 0.016), new THREE.BoxGeometry(0.016, 0.26, 0.016)]), new THREE.MeshStandardMaterial({ color: 0xc62f22, roughness: 0.4 }));
  wheel.position.set(1.66, 1.45, 0.24);
  const cabinet = new THREE.Mesh(new RoundedBoxGeometry(0.66, 0.92, 0.26, 3, 0.02), new THREE.MeshStandardMaterial({ color: 0xd9dedd, roughness: 0.42, metalness: 0.1 }));
  cabinet.position.set(-0.72, 0.98, 0.52);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  face.position.set(-0.72, 1.16, 0.652);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.032, 16, 10), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  lamp.position.set(-0.72, 0.88, 0.655);
  group.add(wheel, cabinet, face, lamp);
  return { group, face: face.material as THREE.MeshBasicMaterial, lamp: lamp.material as THREE.MeshBasicMaterial };
}

/** Exhaust fan in the plant room wall; turns as long as the film runs. */
function exhaust() {
  const dark = new THREE.MeshStandardMaterial({ color: 0x23282b, roughness: 0.5, metalness: 0.5 });
  const group = new THREE.Group();
  const shape = new THREE.Shape().moveTo(-0.5, -0.5).lineTo(0.5, -0.5).lineTo(0.5, 0.5).lineTo(-0.5, 0.5).closePath();
  shape.holes.push(new THREE.Path().absarc(0, 0, 0.43, 0, Math.PI * 2, true));
  const frame = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false, curveSegments: 40 }), new THREE.MeshStandardMaterial({ color: 0x9aa5a8, roughness: 0.4, metalness: 0.5 }));
  const well = new THREE.Mesh(new THREE.CircleGeometry(0.44, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.008, 0.01, 0.014) }));
  well.position.z = 0.005;
  const blades = new THREE.Mesh(merge([new THREE.CylinderGeometry(0.09, 0.09, 0.07, 24).rotateX(Math.PI / 2), ...Array.from({ length: 6 }, (_, i) => new THREE.BoxGeometry(0.17, 0.34, 0.012).rotateY(0.5).translate(0, 0.24, 0).rotateZ((i * Math.PI) / 3))]), dark);
  blades.position.z = 0.055;
  const guard = new THREE.Mesh(merge([0.14, 0.26, 0.38].map((r) => new THREE.TorusGeometry(r, 0.006, 6, 44)).concat([new THREE.BoxGeometry(0.86, 0.012, 0.008), new THREE.BoxGeometry(0.012, 0.86, 0.008)] as never[])), dark);
  guard.position.z = 0.11;
  group.add(frame, well, blades, guard);
  return { group, blades };
}

/* ── The film ────────────────────────────────────────────────────────────── */

export async function modulesFilm(context: FilmContext): Promise<Film> {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.006, 0.012, 0.016);
  const time = { value: 0 };
  const level = { value: AREAS.map(() => 1) };
  const light = await loadLight(context, "modules");
  // No single ceiling here, so reflections of lamps in table tops are left out
  const set = placeBoxes(context, boxes, { light, ceiling: -99, open: (b) => b.surface === "marble" && b.max[2] > 1 });
  scene.add(set.group);

  /* Every area has its own switch, although all of them share one light map */
  const LEVEL = /* glsl */ `
    uniform float uLevel[6];
    float areaLevel(vec3 p){
      if (p.z > 0.1) { float k = smoothstep(-4.2, -1.2, p.x), m = smoothstep(1.2, 4.2, p.x);
        return 0.12 + 0.88 * mix(mix(uLevel[0], uLevel[1], k), uLevel[2], m); }
      int i = (p.x < -2.7 ? 0 : p.x > 2.7 ? 2 : 1) + (p.y > 3.1 ? 3 : 0);
      return i == 0 ? uLevel[0] : i == 1 ? uLevel[1] : i == 2 ? uLevel[2] : i == 3 ? uLevel[3] : i == 4 ? uLevel[4] : uLevel[5]; }`;
  const lamps: Array<{ material: THREE.MeshBasicMaterial; color: THREE.Color; area: number }> = [];
  const fixed = new Map(Object.entries(set.meshes).map(([k, m]) => [m, k]));
  for (const child of set.group.children as THREE.Mesh[]) {
    const key = fixed.get(child);
    if (!key) {
      const material = child.material as THREE.MeshBasicMaterial;
      lamps.push({ material, color: material.color.clone(), area: areaOf(child.position.x, child.position.y) });
    }
  }
  await context.breathe();
  scene.environment = environmentFrom(context.renderer, scene, new THREE.Vector3(0, 4.6, 0.6));
  scene.environmentIntensity = 0.5;
  const ground = set.meshes["open:marble"];
  makeReflective(ground, context, { wet: 0, strength: 1.3, ripple: 0.014 });
  for (const mesh of Object.values(set.meshes)) {
    const material = mesh.material as THREE.Material;
    const before = material.onBeforeCompile;
    const at = mesh === ground ? "vGround" : "vAt";
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      shader.uniforms.uLevel = level;
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\n${LEVEL}`);
      // On the ground only the light that falls on it is switched; its mirror image already is
      if (mesh === ground) shader.fragmentShader = shader.fragmentShader.replace("irradiance = lamps + lightMapIrradiance;", `irradiance = lamps + lightMapIrradiance * areaLevel(${at});`);
      else shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", `outgoingLight *= areaLevel(${at});\n#include <opaque_fragment>`);
    };
  }

  /* Signs */
  const signs = AREAS.flatMap((area, i) => {
    if (!area.sign) return [];
    const mesh = glowText(lettering(area.name, 138, "16px"), 3.7, new THREE.Color(1, 1, 1));
    mesh.position.set(area.sign[0], area.sign[1], 0.09);
    scene.add(mesh);
    return [{ material: mesh.material, area: i }];
  });
  const hub = glowText(lettering("OFFICEX", 176, "30px"), 4.5, new THREE.Color(1, 1, 1));
  hub.position.set(0, 1.85, -2.6);
  scene.add(hub);

  /* Light on people and equipment, one lamp per area */
  const points = AREAS.map((_, i) => {
    const column = i % 3;
    const warm = i === PPM ? new THREE.Color(0.93, 0.98, 1) : new THREE.Color(1, 0.86, 0.68);
    const p = new THREE.PointLight(warm, 1, 5.2, 1.7);
    p.position.set((column - 1) * 5.5, ROWS[i > 2 ? 1 : 0].y0 + 2.45, -0.75);
    scene.add(p);
    return p;
  });
  await context.breathe();

  /* People */
  const c = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
  const fabric = context.surfaces.fabric;
  const shoes = c(0.03, 0.02, 0.015);
  const person = (joints: typeof STANDING, top: THREE.Color, rest: { trousers?: THREE.Color; skin?: THREE.Color; longHair?: boolean; build?: number; coat?: number }) =>
    buildFigure(joints, { top, trousers: rest.trousers ?? c(0.05, 0.055, 0.07), shoes, skin: rest.skin ?? c(0.46, 0.28, 0.19), hair: c(0.025, 0.016, 0.011), collar: c(0.74, 0.74, 0.74), coat: rest.coat ?? 0.1, longHair: rest.longHair, build: rest.build ?? 1.08 }, fabric);
  const stand = (figure: Figure, x: number, y: number, z: number, turn: number) => {
    figure.group.position.set(x, y, z);
    figure.group.rotation.y = turn;
    scene.add(figure.group);
    return figure;
  };
  const accountant = stand(person(SEATED, c(0.1, 0.2, 0.36), {}), -DESK.seatX, UP, DESK.seatZ, Math.PI);
  await context.breathe();
  const agent = stand(person(SEATED, c(0.5, 0.2, 0.12), { longHair: true, build: 0.96, skin: c(0.5, 0.31, 0.21) }), DESK.seatX, 0, DESK.seatZ, Math.PI);
  await context.breathe();
  const visitor = stand(person(STANDING, c(0.07, 0.085, 0.13), { coat: 0.13, build: 1.14 }), -SIDE, 0, -0.5, Math.PI);
  await context.breathe();
  const officer = stand(person(STANDING, c(0.08, 0.3, 0.27), { longHair: true, build: 0.97 }), -1.62, UP, -3.15, Math.PI - 0.95);
  await context.breathe();
  const engineer = stand(person(STANDING, c(0.72, 0.24, 0.03), { trousers: c(0.06, 0.085, 0.15), coat: 0.02, build: 1.12 }), 5.3, UP, -1.75, Math.PI - 0.5);
  await context.breathe();
  for (const [figure, s] of [[accountant, -1], [agent, 1]] as Array<[Figure, number]>) {
    const chair = officeChair(s < 0 ? c(0.09, 0.12, 0.17) : c(0.1, 0.2, 0.18), fabric);
    chair.position.copy(figure.group.position);
    chair.rotation.y = Math.PI;
    scene.add(chair);
  }
  // Hard hat, reflective bands, headset, tablet
  const hat = new THREE.Mesh(merge([new THREE.SphereGeometry(0.128, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.92, 1.12), new THREE.CylinderGeometry(0.134, 0.138, 0.012, 32).scale(1, 1, 1.2).translate(0, 0.003, 0.02)]), new THREE.MeshStandardMaterial({ color: 0xf2f4f3, roughness: 0.32 }));
  hat.position.set(0, 0.085, 0.005);
  engineer.bones.head.add(hat);
  const plastic = new THREE.MeshStandardMaterial({ color: 0x0b0d0e, roughness: 0.4 });
  const headset = new THREE.Mesh(merge([new THREE.TorusGeometry(0.108, 0.011, 8, 28, Math.PI).translate(0, 0.065, 0), ...[-1, 1].map((s) => new THREE.CylinderGeometry(0.036, 0.036, 0.03, 20).rotateZ(Math.PI / 2).translate(s * 0.104, 0.06, 0))]), plastic);
  agent.bones.head.add(headset);
  const tablet = (bone: THREE.Bone) => {
    const g = new THREE.Group();
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.27), new THREE.MeshBasicMaterial({ color: c(0.5, 1.3, 1.15) }));
    glow.position.z = 0.007;
    g.add(new THREE.Mesh(new RoundedBoxGeometry(0.22, 0.29, 0.012, 3, 0.005), plastic), glow);
    g.position.set(0.02, -0.13, 0.06);
    g.rotation.set(-1.7, 0, 0);
    bone.add(g);
  };
  tablet(officer.bones.handL);
  tablet(engineer.bones.handL);

  /* Screens on the two desks */
  const shellMaterial = new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.4, metalness: 0.3 });
  const monitor = (s: 1 | -1, y: number, a: THREE.Texture, b: THREE.Texture) => {
    const face = floating(a, b, DESK.screenW, DESK.screenH);
    const body = new THREE.Mesh(merge([new RoundedBoxGeometry(DESK.screenW + 0.03, DESK.screenH + 0.03, 0.03, 3, 0.012), new THREE.BoxGeometry(0.07, 0.3, 0.03).translate(0, -DESK.screenH / 2 - 0.08, -0.03), new RoundedBoxGeometry(0.42, 0.014, 0.22, 2, 0.006).translate(0, DESK.top + 0.01 - DESK.screenY, 0)]), shellMaterial);
    face.mesh.position.set(s * DESK.screenX, y + DESK.screenY, DESK.screenZ + 0.02);
    body.position.set(s * DESK.screenX, y + DESK.screenY, DESK.screenZ);
    scene.add(face.mesh, body);
    return face;
  };
  const rentRows: Array<[string, string]> = [["Level 4, Unit 402", "₹50,000 due"], ["Level 3, Unit 301", "✓ Paid"], ["Level 2, Unit 205", "✓ Paid"], ["Ground floor shop", "✓ Paid"]];
  const ticketRows: Array<[string, string]> = [["AC not cooling", "In progress"], ["Lift light", "✓ Resolved"], ["Water leak", "✓ Resolved"], ["Access card", "✓ Resolved"]];
  const rentScreen = monitor(-1, UP, list("Rent Roll", rentRows, null), list("Rent Roll", rentRows, ["", "₹50,000 paid"]));
  const helpScreen = monitor(1, 0, list("Helpdesk", ticketRows, null), list("Helpdesk", ticketRows, ["", "Resolved"]));

  /* Compliance board, ticked off one certificate after another */
  const wall = floating(board(false), board(true), 3.16, 1.68);
  const boardMaterial = wall.mesh.material as THREE.ShaderMaterial;
  boardMaterial.fragmentShader = /* glsl */ `
    varying vec2 vUv; uniform sampler2D tA, tB; uniform float uMix, uShow;
    void main(){
      vec2 cell = floor(vec2(vUv.x * 3.0, (1.0 - vUv.y) * 2.0));
      float on = smoothstep(0.0, 1.0, uMix * 6.0 - (cell.x + cell.y * 3.0));
      vec3 col = mix(texture2D(tA, vUv).rgb, texture2D(tB, vUv).rgb, on);
      gl_FragColor = vec4(col * 0.86 * uShow, 1.0);
    }`;
  wall.mesh.position.set(0.65, UP + 1.61, BACK + 0.06);
  scene.add(wall.mesh);

  /* Speed gates */
  const glass = new THREE.MeshStandardMaterial({ color: 0xbfe6e2, transparent: true, opacity: 0.16, roughness: 0.04, side: THREE.DoubleSide, depthWrite: false });
  const length = GATE.z1 - GATE.z0;
  const middle = (GATE.z0 + GATE.z1) / 2;
  scene.add(
    instances(new RoundedBoxGeometry(GATE.half * 2 + 0.014, 0.03, length + 0.03, 3, 0.012), new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.08, metalness: 0.2 }), LANES.map((x) => placed(x, GATE.height + 0.012, middle))),
    instances(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xa9adb0, roughness: 0.28, metalness: 0.95 }), LANES.flatMap((x) => [placed(x, GATE.height - 0.02, middle, GATE.half * 2 + 0.008, 0.012, length + 0.012), placed(x, 0.03, middle, GATE.half * 2 + 0.01, 0.06, length + 0.014)]))
  );
  const strips = LANES.map((x) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.72, 0.008), new THREE.MeshBasicMaterial({ color: IDLE.clone() }));
    mesh.position.set(x, 0.46, GATE.z1 + 0.004);
    scene.add(mesh);
    return mesh.material;
  });
  const wings = LANES.slice(0, -1).flatMap((x, lane) =>
    ([1, -1] as const).map((side) => {
      const w = wing(glass);
      const from = side > 0 ? x + GATE.half : LANES[lane + 1] - GATE.half;
      w.group.position.set(from, 0, GATE.wing);
      w.group.scale.x = side;
      scene.add(w.group);
      return { ...w, lane, side, from };
    })
  );
  await context.breathe();

  /* Plant room */
  const machine = chiller();
  machine.group.position.set(6.55, UP + 0.14, -3.05);
  const fan = exhaust();
  fan.group.position.set(3.75, UP + 1.95, BACK);
  scene.add(machine.group, fan.group);
  // Extinguisher by the compliance cabinet
  const red = new THREE.MeshStandardMaterial({ color: 0xb01712, roughness: 0.3, metalness: 0.1 });
  const bottle = new THREE.Mesh(merge([new THREE.CylinderGeometry(0.085, 0.085, 0.46, 28).translate(0, 0.25, 0), new THREE.SphereGeometry(0.085, 24, 12).scale(1, 0.7, 1).translate(0, 0.48, 0)]), red);
  const valve = new THREE.Mesh(merge([new THREE.CylinderGeometry(0.022, 0.022, 0.1, 12).translate(0, 0.57, 0), new THREE.BoxGeometry(0.03, 0.02, 0.15).translate(0, 0.62, 0.04)]), plastic);
  for (const m of [bottle, valve]) {
    m.position.set(-2.3, UP + 0.75, BACK + 0.14);
    scene.add(m);
  }

  /* Plants beside the OfficeX desk */
  const foliage: Leaf[] = [];
  const wood: THREE.BufferGeometry[] = [];
  const pots: THREE.Matrix4[] = [];
  for (const [x, y, z, h, seed] of [[-2.05, 0.4, -2.7, 1.65, 4], [2.05, 0.4, -2.7, 1.7, 12], [-8.1, UP + 0.4, -3.3, 1.55, 23], [8.15, 0.4, -3.5, 1.6, 31]]) {
    const t = growTree(seed, h, 0.62, 620);
    wood.push(t.wood.translate(x, y, z));
    t.leaves.forEach((l) => l.at.add(new THREE.Vector3(x, y, z)));
    foliage.push(...t.leaves);
    pots.push(placed(x, y - 0.2, z));
  }
  scene.add(
    leaves(foliage, c(0.27, 0.5, 0.2), time),
    new THREE.Mesh(merge(wood), new THREE.MeshStandardMaterial({ color: 0x3a2c20, roughness: 0.95 })),
    instances(new THREE.CylinderGeometry(0.2, 0.15, 0.42, 32), new THREE.MeshStandardMaterial({ color: 0x2c3234, roughness: 0.6 }), pots)
  );
  await context.breathe();

  /* What each area reports */
  const weeks = (done: number) => (g: CanvasRenderingContext2D) => {
    for (let i = 0; i < 52; i++) rounded(g, 62 + (i % 26) * 39.6, 268 + Math.floor(i / 26) * 46, 31, 36, 7, i < done ? "#14a37c" : "#cfdcd9");
  };
  const reports = [
    { area: RENT, x: -SIDE, card: report("Rent received", "₹50,000, Unit 402") },
    { area: VISITOR, x: -SIDE, card: report("Checked in", "in 18 seconds") },
    { area: PPM, x: SIDE, card: report("Chiller serviced", "Week 24 of 52", weeks(24)) },
    { area: HELP, x: SIDE, card: report("Ticket resolved", "AC repair, Level 9") },
  ].map((r) => {
    const f = floating(r.card, null, 2.44, 0.85);
    scene.add(f.mesh);
    return { ...r, ...f };
  });

  /* Light running from every area along the frame to OfficeX */
  const run = (corners: Array<[number, number]>, start: number) => {
    const list: THREE.BufferGeometry[] = [];
    const total = corners.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - corners[i][0], p[1] - corners[i][1]), 0);
    let walked = 0;
    corners.slice(1).forEach((p, i) => {
      const q = corners[i];
      const l = Math.hypot(p[0] - q[0], p[1] - q[1]);
      const g = new THREE.BoxGeometry(l + 0.022, 0.022, 0.012, 1);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      const pos = g.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, (walked + pos.getX(k) + l / 2) / total, 0);
      g.rotateZ(Math.atan2(p[1] - q[1], p[0] - q[0])).translate((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 0.08);
      list.push(g);
      walked += l;
    });
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: time, uStart: { value: start }, uLength: { value: total } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; uniform float uTime, uStart, uLength;
        void main(){ float head = clamp((uTime - uStart) / ${(T.joined - T.join).toFixed(2)}, 0.0, 1.0) * 1.02;
          float lit = smoothstep(head, head - 0.02, vUv.x);
          float tip = exp(-pow((vUv.x - head) * uLength * 3.0, 2.0)) * step(0.001, head) * step(head, 1.0);
          float pulse = fract((uTime - ${T.end.toFixed(2)}) / 3.0 + 1.0) * 1.3 - 0.15;
          float run = exp(-pow((vUv.x - pulse) * uLength * 1.6, 2.0)) * smoothstep(${T.joined.toFixed(2)}, ${(T.joined + 0.6).toFixed(2)}, uTime);
          gl_FragColor = vec4(vec3(0.35, 2.1, 1.7) * (lit * 0.8 + run * 2.2) + vec3(2.0, 7.0, 5.6) * tip, 1.0); }`,
    });
    const mesh = new THREE.Mesh(merge(list), material);
    scene.add(mesh);
  };
  for (const s of [-1, 1]) {
    run([[s * 3.75, 6.5], [s * 2.7, 6.5], [s * 2.7, 2.98], [s * 0.05, 2.98], [s * 0.05, 2.86]], T.join);
    run([[s * 3.75, 3.1], [s * 2.78, 3.1], [s * 2.78, 2.93], [s * 0.1, 2.93], [s * 0.1, 2.86]], T.join + 0.1);
    run([[s * 1.95, 6.5], [s * 2.62, 6.5], [s * 2.62, 3.03], [0, 3.03], [0, 2.86]], T.join + 0.05);
  }

  /* Movement */
  const breathe = (figure: Figure, t: number, offset: number) => {
    const k = Math.sin(((t - T.end) / 4 + offset) * Math.PI * 2);
    figure.bones.chest.rotation.x = 0.012 * k;
    figure.bones.head.rotation.y = 0.05 * Math.sin(((t - T.end) / 6 + offset) * Math.PI * 2);
  };
  const pose = (t: number, camera: THREE.PerspectiveCamera, view: Viewport): Window => {
    time.value = t;

    /* Lights come up like real ones: a short blink, then full */
    AREAS.forEach((area, i) => {
      const blink = ease(t, area.on, area.on + 0.07) * 0.55 - ease(t, area.on + 0.1, area.on + 0.16) * 0.35 + ease(t, area.on + 0.18, area.on + 0.5) * 0.8;
      level.value[i] = 0.13 + 0.87 * clamp01(blink);
      points[i].intensity = 15 * level.value[i];
    });
    for (const l of lamps) l.material.color.copy(l.color).multiplyScalar(level.value[l.area]);
    // The page's words come in over the middle, so reports leave and signs quieten just before
    const words = ease(t, T.copy - 0.35, T.copy + 0.25);
    for (const s of signs) s.material.color.setRGB(2.5, 2.25, 1.85).multiplyScalar((0.1 + 0.9 * level.value[s.area]) * (1 - words * (s.area === CHECKS ? 1 : 0.72)));
    const joined = ease(t, T.joined - 0.1, T.joined + 0.45);
    hub.material.color.setRGB(3.6, 2.9, 2.1).multiplyScalar((0.03 + joined) * (1 - words));

    /* Reports */
    for (const r of reports) {
      const k = ease(t, AREAS[r.area].done, AREAS[r.area].done + 0.45);
      r.mesh.position.set(r.x, ROWS[r.area > 2 ? 1 : 0].y0 + (r.area > 2 ? 0 : 0.1) + lerp(1.95, 2.27, k), -0.5);
      r.mesh.scale.setScalar(Math.max(0.001, 0.7 + 0.3 * k) * (k > 0 ? (r.area > 2 ? 1 : 0.92) : 0.001));
      r.u.uShow.value = k * (1 - words);
    }
    const screen = (s: typeof rentScreen, area: number) => {
      s.u.uMix.value = ease(t, AREAS[area].done - 0.15, AREAS[area].done + 0.15);
      s.u.uShow.value = 1;
      s.mesh.visible = level.value[area] > 0.3;
    };
    screen(rentScreen, RENT);
    screen(helpScreen, HELP);
    wall.u.uMix.value = clamp01((t - AREAS[CHECKS].done) / 1.0);
    wall.u.uShow.value = level.value[CHECKS];
    const serviced = ease(t, AREAS[PPM].done - 0.1, AREAS[PPM].done + 0.15);
    machine.face.color.setRGB(lerp(1.5, 0.3, serviced), lerp(0.8, 1.7, serviced), lerp(0.15, 1.1, serviced)).multiplyScalar(level.value[PPM]);
    machine.lamp.color.setRGB(lerp(4, 0.3, serviced), lerp(1.6, 4, serviced), lerp(0.1, 1.6, serviced)).multiplyScalar(level.value[PPM]);
    fan.blades.rotation.z = -t * Math.PI * 2 * 0.75;

    /* Typing, pointing, holding */
    for (const [f, area, offset] of [[accountant, RENT, 0], [agent, HELP, 0.4]] as Array<[Figure, number, number]>) {
      breathe(f, t, offset);
      const press = Math.exp(-(((t - AREAS[area].done + 0.12) / 0.1) ** 2));
      f.bones.foreR.rotation.x = 0.06 * press;
      f.bones.head.rotation.x = 0.05;
    }
    walk(officer, 0.33, 0);
    breathe(officer, t, 0.2);
    const point = ease(t, AREAS[CHECKS].on + 0.15, AREAS[CHECKS].on + 0.6) * (1 - ease(t, AREAS[CHECKS].done + 1.2, AREAS[CHECKS].done + 1.9));
    officer.bones.armR.rotation.x = lerp(-0.1, -1.35, point);
    officer.bones.foreR.rotation.x = lerp(-0.2, -0.25, point);
    officer.bones.armL.rotation.x = -0.35;
    officer.bones.foreL.rotation.x = -1.35;
    walk(engineer, 0.33, 0);
    breathe(engineer, t, 0.6);
    const reach = ease(t, AREAS[PPM].on + 0.1, AREAS[PPM].on + 0.6) * (1 - ease(t, AREAS[PPM].done + 0.5, AREAS[PPM].done + 1.2));
    engineer.bones.armR.rotation.x = lerp(-0.12, -1.0, reach);
    engineer.bones.foreR.rotation.x = lerp(-0.25, -0.45, reach);
    engineer.bones.armL.rotation.x = -0.35;
    engineer.bones.foreL.rotation.x = -1.3;
    engineer.bones.head.rotation.x = 0.1;

    /* Visitor: to the reader, through the glass, on to the lifts */
    const V = AREAS[VISITOR];
    const first = ease(t, V.on - 0.5, V.done - 0.3);
    const second = ease(t, V.done - 0.05, V.done + 1.75);
    const z = lerp(lerp(-0.15, -0.95, first), -3.0, second);
    const pace = Math.max(ease(t, V.on - 0.5, V.on - 0.1) * (1 - ease(t, V.done - 0.75, V.done - 0.3)), ease(t, V.done - 0.05, V.done + 0.3) * (1 - ease(t, V.done + 1.1, V.done + 1.7)));
    walk(visitor, -z, pace);
    visitor.group.position.z = z;
    const hold = ease(t, V.done - 0.7, V.done - 0.3) * (1 - ease(t, V.done + 0.05, V.done + 0.5));
    visitor.bones.armR.rotation.x = lerp(visitor.bones.armR.rotation.x, -0.85, hold);
    visitor.bones.foreR.rotation.x = lerp(visitor.bones.foreR.rotation.x, -0.5, hold);
    const open = ease(t, V.done - 0.2, V.done + 0.25);
    strips.forEach((s, i) => s.color.lerpColors(IDLE, GO, i === 1 || i === 2 ? open : 0).multiplyScalar(0.15 + 0.85 * level.value[VISITOR]));
    for (const w of wings) {
      const mine = w.lane === 1;
      w.group.position.x = w.from - w.side * (mine ? open * 0.43 : 0);
      w.edge.color.lerpColors(IDLE, GO, mine ? open : 0).multiplyScalar(0.75 * (0.15 + 0.85 * level.value[VISITOR]));
    }

    /* Camera: close on the first module, then back until all five are in view */
    const aspect = view.width / view.height;
    const wide = aspect > 1;
    const k = ease(t, T.back, T.settled);
    const all = 4.32;
    const half = wide ? lerp(2.12, all, k) : all;
    // The bottom fifth of the picture lies below the first screen
    const y = wide ? lerp(4.78, 2.6, k) : 2.6;
    const sweep = wide ? lerp(-5.55, 0, k) : lerp(lerp(-SIDE, SIDE, ease(t, 1.25, 3.2)), 0, ease(t, 3.9, 4.75));
    const drift = t > T.end ? (1 - Math.cos(((t - T.end) / LOOP) * Math.PI * 2)) / 2 : 0;
    const distance = lerp(7.2, 11.5, wide ? k : 1);
    camera.position.set(sweep * 0.86 + 0.7 * drift, lerp(4.75, 3.5, wide ? k : 1), distance);
    camera.rotation.set(0, 0, 0);
    const cx = (sweep - camera.position.x) / distance;
    const cy = (y - camera.position.y) / distance;
    const h = half / distance;
    return { left: cx - h * aspect, right: cx + h * aspect, top: cy + h, bottom: cy - h };
  };

  return {
    scene,
    duration: T.end,
    copyAt: T.copy,
    loop: LOOP,
    pose,
    mirror: { y: GROUND, hide: [ground] },
    grade: { exposure: 1.3, bloom: 0.11, shadows: [0.0, 0.005, 0.01], highlights: [1.02, 1.0, 0.97], saturation: 1.06, contrast: 1.07, vignette: 0.3, fringe: 0.001, grain: 0.0035 },
  };
}

modulesFilm.surfaces = ["marble", "travertine", "oak", "walnut", "carpet", "plaster", "stone", "fabric"] as const;
