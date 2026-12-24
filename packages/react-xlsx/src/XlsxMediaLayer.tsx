import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { IOGridApi } from '@alaarab/ogrid-core';
import { indexToColumnLetter } from '@alaarab/ogrid-core';
import type { SheetRow } from './sheetMapper';
import type { ImageRange, WorkbookImage, Worksheet } from './workbook';
import { columnPixels, DEFAULT_ROW_HEIGHT_PT } from './workbook/units';

interface Media extends ImageRange { id: string; label: string; src?: string }
/** Formats browsers can show. Excel also knows EMF, WMF and TIFF. */
const MIME_TYPES: Readonly<Record<string, string>> = { png: 'png', jpeg: 'jpeg', jpg: 'jpeg', gif: 'gif', bmp: 'bmp', webp: 'webp', svg: 'svg+xml', ico: 'x-icon' };

function sourceOf({ extension, base64, buffer }: WorkbookImage): string | undefined {
  const type = MIME_TYPES[extension.toLowerCase()];
  if (!type) return undefined;
  if (base64 !== undefined) return base64.startsWith('data:') ? base64 : `data:image/${type};base64,${base64}`;
  if (!buffer) return undefined;
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return `data:image/${type};base64,${btoa(binary)}`;
}

interface Box { id: string; left: number; top: number; width: number; height: number }
interface Layout { left: number; top: number; width: number; height: number; boxes: Box[] }

/** An XLSX-only overlay; the base grid and both UI kits carry no media code. */
export function XlsxMediaLayer({ worksheet, rootRef, apiRef, headerPromoted, rowHeight, rowHeights }: {
  worksheet: Worksheet;
  rootRef: RefObject<HTMLDivElement | null>;
  apiRef: RefObject<IOGridApi<SheetRow> | null>;
  headerPromoted: boolean;
  rowHeight: number;
  rowHeights: Record<string, number>;
}) {
  const media = useMemo(() => [
    ...worksheet.getImages().map(({ imageId, range }, i): Media => {
      const image = worksheet.workbook.getImage(imageId);
      const place = `${indexToColumnLetter(Math.floor(range.tl.col))}${Math.floor(range.tl.row) + 1}`;
      return { ...range, id: `image-${i}`, label: range.description || `Image at ${place}`, src: image && sourceOf(image) };
    }),
    ...worksheet.getCharts().map(({ title, range }, i): Media => ({ ...range, id: `chart-${i}`, label: `Chart: ${title}` })),
  ], [worksheet]);
  const [layout, setLayout] = useState<Layout | null>(null);
  useEffect(() => {
    const root = rootRef.current;
    const container = root?.querySelector<HTMLElement>('[data-ogrid-scroll-container]');
    if (!root || !container || !media.length) { setLayout(null); return; }
    let frame = 0;
    let previousRows: SheetRow[] | undefined;
    let rowIndex = new Map<number, number>();
    let offsets: number[] = [];
    const offset = headerPromoted ? 1 : 0;
    const densityScale = rowHeight / ((worksheet.properties.defaultRowHeight ?? DEFAULT_ROW_HEIGHT_PT) * 4 / 3);
    const update = () => {
      const rows = apiRef.current?.getDisplayedRows() ?? [];
      if (rows !== previousRows) {
        previousRows = rows;
        rowIndex = new Map(rows.map((r, i) => [r.__rowIdx, i]));
        offsets = [0];
        for (const row of rows) offsets.push((offsets[offsets.length - 1] ?? 0) + (rowHeights[String(row.__rowIdx)] ?? rowHeight));
      }
      const rootRect = root.getBoundingClientRect();
      const rect = container.getBoundingClientRect();
      const header = container.querySelector('thead')?.getBoundingClientRect();
      const clipTop = Math.max(rect.top, header?.bottom ?? rect.top);
      const sample = container.querySelector<HTMLElement>('tbody tr[data-row-id]:not([data-frozen-row])') ?? container.querySelector<HTMLElement>('tbody tr[data-row-id]');
      const sampleId = Number(sample?.getAttribute('data-row-id'));
      const sampleIndex = rowIndex.get(sampleId);
      if (!sample || sampleIndex === undefined) { setLayout(null); return; }
      const sampleTop = sample.getBoundingClientRect().top;
      const columnRects = new Map(Array.from(container.querySelectorAll<HTMLElement>('thead th[data-column-id]'), (th) => [th.getAttribute('data-column-id') ?? '', th.getBoundingClientRect()]));
      const rowPosition = (row: number) => {
        const id = Math.floor(row) - offset;
        const frozen = container.querySelector<HTMLElement>(`tbody tr[data-row-id="${id}"][data-frozen-row]`);
        if (frozen) return frozen.getBoundingClientRect().top + (row % 1) * (rowHeights[String(id)] ?? rowHeight);
        const i = rowIndex.get(id);
        if (i !== undefined) return sampleTop + (offsets[i] ?? 0) - (offsets[sampleIndex] ?? 0) + (row % 1) * (rowHeights[String(id)] ?? rowHeight);
        return undefined;
      };
      const colPosition = (col: number) => {
        const r = columnRects.get(indexToColumnLetter(Math.floor(col)));
        if (r) return r.left + (col % 1) * r.width;
        return col % 1 === 0 ? columnRects.get(indexToColumnLetter(Math.floor(col) - 1))?.right : undefined;
      };
      // Only the origin follows a row ID when sorting/filtering. Advance its
      // saved cell span through current geometry; beyond the displayed rows,
      // continue with the default height so a missing far edge stays visible.
      const rowGeometry = (index: number) => {
        const i = Math.floor(index);
        const row = rows[i];
        return (offsets[Math.min(i, rows.length)] ?? 0) + Math.max(0, i - rows.length) * rowHeight
          + (index % 1) * (row ? rowHeights[String(row.__rowIdx)] ?? rowHeight : rowHeight);
      };
      const columnGeometry = (from: number, to: number) => {
        let width = 0;
        for (let col = Math.floor(from); col < Math.ceil(to); col++) {
          const pixels = columnRects.get(indexToColumnLetter(col))?.width ?? columnPixels(worksheet.content, col);
          width += (Math.min(to, col + 1) - Math.max(from, col)) * pixels;
        }
        return width;
      };
      const boxes: Box[] = [];
      for (const item of media) {
        // Hidden, filtered, truncated or off-page anchors have no displayed row/column.
        const originIndex = rowIndex.get(Math.floor(item.tl.row) - offset);
        if (originIndex === undefined || !columnRects.has(indexToColumnLetter(Math.floor(item.tl.col)))) continue;
        const left = colPosition(item.tl.col);
        const top = rowPosition(item.tl.row);
        const width = item.br ? columnGeometry(item.tl.col, item.br.col) : item.ext?.width ?? 240;
        const height = item.br ? rowGeometry(originIndex + item.br.row - Math.floor(item.tl.row)) - rowGeometry(originIndex + item.tl.row % 1) : (item.ext?.height ?? 120) * densityScale;
        const right = left !== undefined ? left + width : undefined;
        const bottom = top !== undefined ? top + height : undefined;
        if (left === undefined || top === undefined || right === undefined || bottom === undefined) continue;
        if (right < rect.left || left > rect.right || bottom < clipTop || top > rect.bottom) continue;
        boxes.push({ id: item.id, left: left - rect.left, top: top - clipTop, width: Math.max(0, right - left), height: Math.max(0, bottom - top) });
      }
      const next = { left: rect.left - rootRect.left, top: clipTop - rootRect.top, width: container.clientWidth || rect.width, height: Math.max(0, (container.clientHeight || rect.height) - (clipTop - rect.top)), boxes };
      setLayout((prev) => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; update(); });
    };
    // Observe the table only, so painting the overlay cannot retrigger itself.
    const observer = new MutationObserver(schedule);
    const table = container.querySelector('table');
    if (table) observer.observe(table, { childList: true, subtree: true, attributes: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(container);
    if (table) resize.observe(table);
    container.addEventListener('scroll', schedule, { passive: true });
    update();
    return () => { observer.disconnect(); resize.disconnect(); container.removeEventListener('scroll', schedule); cancelAnimationFrame(frame); };
  }, [media, worksheet, rootRef, apiRef, headerPromoted, rowHeight, rowHeights]);
  if (!layout) return null;
  return (
    <div data-ogrid-xlsx-media="" style={{ position: 'absolute', pointerEvents: 'none', overflow: 'hidden', zIndex: 2, left: layout.left, top: layout.top, width: layout.width, height: layout.height }}>
      {layout.boxes.map((box) => {
        const item = media.find((m) => m.id === box.id);
        if (!item) return null;
        const style = { position: 'absolute' as const, left: box.left, top: box.top, width: box.width, height: box.height };
        return item.src ? <img key={item.id} src={item.src} alt={item.label} draggable={false} style={style} /> : (
          <div key={item.id} style={{ ...style, boxSizing: 'border-box', padding: 8, border: '1px dashed #888', background: 'var(--ogrid-bg, #fff)', color: 'var(--ogrid-fg, #333)', fontSize: 12, overflow: 'hidden' }}>
            {item.label} — opens in Excel
          </div>
        );
      })}
    </div>
  );
}
