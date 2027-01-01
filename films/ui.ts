import * as THREE from "three";
import { paint } from "./textures";

/** Lettering and small interface drawings used on signs, screens and floating cards. */

export const FONT = '"Inter", "Segoe UI", Arial, sans-serif';

export const rounded = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string) => {
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
};
export function tick(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.fillStyle = "#0f9d78";
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "#fff";
  g.lineWidth = r * 0.2;
  g.lineCap = g.lineJoin = "round";
  g.beginPath();
  g.moveTo(x - r * 0.42, y + r * 0.02);
  g.lineTo(x - r * 0.1, y + r * 0.34);
  g.lineTo(x + r * 0.46, y - r * 0.32);
  g.stroke();
}
/** White text on black, for glowing signs. 1400 x 200 pixels. */
export const lettering = (text: string, height: number, spacing: string) =>
  paint(1400, 200, (g) => {
    g.fillStyle = "#000";
    g.fillRect(0, 0, 1400, 200);
    g.fillStyle = "#fff";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.letterSpacing = spacing;
    g.font = `700 ${height}px ${FONT}`;
    g.fillText(text, 700, 106);
  });
/** A lit sign: only the letters show. */
export const glowText = (map: THREE.Texture, width: number, color: THREE.Color) =>
  new THREE.Mesh(new THREE.PlaneGeometry(width, width / 7), new THREE.MeshBasicMaterial({ map, color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
