import React from "react";

/**
 * Faint line drawing of an office floor: outer walls, lift core, corridor, units with their
 * doors. A few units are tinted, as let space is on a stacking plan. Decoration only, and it
 * deliberately holds no words.
 */

/** Units as [x, y, width, height, door side]; the corridor runs between y = 250 and y = 310. */
const UNITS: Array<[number, number, number, number, 1 | -1]> = [
  [40, 40, 150, 210, 1], [190, 40, 110, 210, 1], [300, 40, 190, 210, 1], [490, 40, 120, 210, 1], [610, 40, 150, 210, 1],
  [40, 310, 200, 210, -1], [240, 310, 110, 210, -1], [470, 310, 120, 210, -1], [590, 310, 170, 210, -1],
];
const LET = [0, 2, 5, 8];
const DOOR = 30;

export default function FloorPlan({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 800 560" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false" className={className}>
      {LET.map((i) => (
        <rect key={i} x={UNITS[i][0]} y={UNITS[i][1]} width={UNITS[i][2]} height={UNITS[i][3]} fill="currentColor" fillOpacity="0.22" stroke="none" />
      ))}
      <rect x="40" y="40" width="720" height="480" strokeWidth="6" />
      {UNITS.map(([x, y, w, h, side], i) => {
        const wall = side > 0 ? y + h : y;
        const hinge = x + w / 2 - DOOR / 2;
        return (
          <g key={i}>
            {/* Corridor wall with a gap for the door, and the door's swing */}
            <path d={`M${x} ${wall}H${hinge}M${hinge + DOOR} ${wall}H${x + w}`} />
            <path d={`M${hinge} ${wall}v${-side * DOOR}A${DOOR} ${DOOR} 0 0 ${side > 0 ? 1 : 0} ${hinge + DOOR} ${wall}`} strokeWidth="1.4" />
            {x + w < 760 && <path d={`M${x + w} ${y}v${h}`} />}
          </g>
        );
      })}
      {/* Lift and stair core */}
      <path d="M350 310H470M370 340h36v44h-36zM414 340h36v44h-36zM370 340l36 44M406 340l-36 44M414 340l36 44M450 340l-36 44" strokeWidth="1.4" />
      <path d={Array.from({ length: 9 }, (_, i) => `M370 ${410 + i * 11}h80`).join("")} strokeWidth="1.4" />
      {/* Windows */}
      <path d={Array.from({ length: 11 }, (_, i) => `M${62 + i * 62} 30h40M${62 + i * 62} 530h40`).join("")} strokeWidth="1.4" />
    </svg>
  );
}
