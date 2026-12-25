import * as React from 'react';

/** The sides of a range that a part of it draws. */
export type RangeSides = Partial<Record<'top' | 'bottom' | 'start' | 'end', boolean>>;

/** Theme selection color; the legacy `--ogrid-selection` token still wins when a host sets it. */
const STROKE = 'var(--ogrid-selection, var(--ogrid-selection-color, #217346))';
const LINE_STYLE: React.CSSProperties = { shapeRendering: 'crispEdges' };
const MOVING_LINE_STYLE: React.CSSProperties = { ...LINE_STYLE, animation: 'ogrid-marching-ants 0.5s linear infinite' };
const SIDE_STYLE: React.CSSProperties = { position: 'absolute', pointerEvents: 'none' };
const ACROSS: React.CSSProperties = { ...SIDE_STYLE, insetInlineStart: 0, width: '100%', height: 2 };
const DOWN: React.CSSProperties = { ...SIDE_STYLE, top: 0, width: 2, height: '100%' };
const SIDES: Record<keyof RangeSides, React.CSSProperties> = {
  top: { ...ACROSS, top: 0 }, bottom: { ...ACROSS, bottom: 0 },
  start: { ...DOWN, insetInlineStart: 0 }, end: { ...DOWN, insetInlineEnd: 0 },
};
const SIDE_NAMES = Object.keys(SIDES) as (keyof RangeSides)[];

/** In the grid and not in the page's head, so that it also reaches a shadow root or an iframe. */
export const MarchingAntsStyle = (): React.ReactElement => (
  <style>{'@keyframes ogrid-marching-ants{to{stroke-dashoffset:-8}}@media (prefers-reduced-motion:reduce){.ogrid-marching-ants{animation:none!important}}'}</style>
);

/** The border of a range, or a part of it, inside a positioned box: a line, or the moving dashes of copied cells. */
export function RangeBorder({ sides, moving, zIndex }: { sides: RangeSides; moving?: boolean; zIndex: number }): React.ReactElement {
  return (
    <>
      {SIDE_NAMES.map((side) => sides[side] ? (
        <svg key={side} style={{ ...SIDES[side], zIndex }} data-ogrid-range-side={side} aria-hidden="true">
          {/* Twice as wide as its box, which cuts off the half outside. */}
          <line
            {...(SIDES[side].height === 2 ? { x2: '100%' } : { y2: '100%' })}
            stroke={STROKE}
            strokeWidth="4"
            strokeDasharray={moving ? '4 4' : undefined}
            className={moving ? 'ogrid-marching-ants' : undefined}
            style={moving ? MOVING_LINE_STYLE : LINE_STYLE}
          />
        </svg>
      ) : null)}
    </>
  );
}
