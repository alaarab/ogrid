/**
 * FormulaRefOverlay  -  Renders colored border overlays on cells referenced by
 * the active formula, like Excel's reference highlighting.
 *
 * Uses the same container measurement pattern as MarchingAntsOverlay.
 */

import * as React from 'react';
import { useEffect, useState, useCallback, useRef, memo } from 'react';
import { measureRange } from '@alaarab/ogrid-core';
import { FORMULA_REF_COLORS, type FormulaReference } from '@alaarab/ogrid-core/formula';

interface RefRect {
  top: number;
  left: number;
  width: number;
  height: number;
  color: string;
}

export interface FormulaRefOverlayProps {
  /** Ref to the positioned container that wraps the table. */
  containerRef: React.RefObject<HTMLElement | null>;
  /** References to highlight. */
  references: FormulaReference[];
  /** Column offset (1 when checkbox/row-number columns are present). */
  colOffset: number;
  /** The rows and columns that virtual scrolling renders  -  trigger re-measurement when they change. */
  visibleRange?: unknown;
  columnRange?: unknown;
}

/** Shared SVG rect style  -  avoids recreating on every render. */
const CRISP_EDGES: React.CSSProperties = { shapeRendering: 'crispEdges' };

/** Whole columns and rows reach further than the grid does. Those go around the cells that are there. */
function measureRef(container: HTMLElement, { row, col, endRow = row, endCol = col, colorIndex }: FormulaReference, colOffset: number): RefRect | null {
  const rect = measureRange(container, { startRow: row, startCol: col, endRow, endCol }, colOffset);
  return rect && {
    top: Math.round(rect.top), left: Math.round(rect.left), width: Math.round(rect.width), height: Math.round(rect.height),
    color: FORMULA_REF_COLORS[colorIndex % FORMULA_REF_COLORS.length] ?? '#217346',
  };
}

function FormulaRefOverlayInner({
  containerRef,
  references,
  colOffset,
  visibleRange,
  columnRange,
}: FormulaRefOverlayProps): React.ReactElement | null {
  const [rects, setRects] = useState<RefRect[]>([]);
  const rafRef = useRef(0);

  const measureAll = useCallback(() => {
    const container = containerRef.current;
    if (!container || references.length === 0) {
      setRects([]);
      return;
    }
    const measured: RefRect[] = [];
    for (const ref of references) {
      const r = measureRef(container, ref, colOffset);
      if (r) measured.push(r);
    }
    setRects(measured);
  }, [references, containerRef, colOffset]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: other cells are there when visibleRange/columnRange change
  useEffect(() => {
    if (references.length === 0) {
      setRects([]);
      return;
    }
    rafRef.current = requestAnimationFrame(measureAll);
    return () => cancelAnimationFrame(rafRef.current);
  }, [references, measureAll, visibleRange, columnRange]);

  if (rects.length === 0) return null;

  return (
    <>
      {rects.map((r, i) => (
        <svg
          // biome-ignore lint/suspicious/noArrayIndexKey: rects are decorative overlays rebuilt wholesale on every measure pass; they carry no stable identity and are never reordered in place
          key={i}
          style={{
            position: 'absolute',
            top: r.top,
            left: r.left,
            width: r.width,
            height: r.height,
            pointerEvents: 'none',
            zIndex: 3,
            overflow: 'visible',
          }}
          aria-hidden="true"
        >
          <rect
            x="1"
            y="1"
            width={Math.max(0, r.width - 2)}
            height={Math.max(0, r.height - 2)}
            fill="none"
            stroke={r.color}
            strokeWidth="2"
            style={CRISP_EDGES}
          />
        </svg>
      ))}
    </>
  );
}

export const FormulaRefOverlay = /* @__PURE__ */ memo(FormulaRefOverlayInner);
