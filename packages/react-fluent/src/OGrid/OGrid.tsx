import { createOGrid } from '@alaarab/ogrid-react';
import { DataGridTable } from '../DataGridTable/DataGridTable';
import { ColumnChooser } from '../ColumnChooser/ColumnChooser';
import { PaginationControls } from '../PaginationControls/PaginationControls';
import { FormulaAssistPopup } from '../FormulaAssistPopup/FormulaAssistPopup';

export type { IOGridProps } from '@alaarab/ogrid-react';

export const OGrid = /* @__PURE__ */ createOGrid({
  DataGridTable,
  ColumnChooser,
  PaginationControls,
  FormulaAssistPopup,
});
