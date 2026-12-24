export interface ExampleFeatureFlags {
  cellReferences: boolean;
  columnGroups: boolean;
  formulas: boolean;
  /** `?numberFilter`: Budget gets a number (comparison) filter. */
  numberFilter: boolean;
  pinned: boolean;
  premiumInputs: boolean;
  rowSelection: boolean;
  serverSide: boolean;
  /** `?virtualColumns`: only the columns in view are rendered. */
  virtualColumns: boolean;
  /** `?virtual`: 5,000 rows in one virtual-scrolled viewport (no pagination). */
  virtualScroll: boolean;
  xlsx: boolean;
}

export function getExampleFeatureFlags(search: string): ExampleFeatureFlags {
  const params = new URLSearchParams(search);
  return {
    cellReferences: params.has('cellReferences'),
    columnGroups: params.has('columnGroups'),
    formulas: params.has('formulas'),
    numberFilter: params.has('numberFilter'),
    pinned: params.has('pinned'),
    premiumInputs: params.has('premiumInputs'),
    rowSelection: params.has('rowSelection'),
    serverSide: params.has('serverSide'),
    virtualColumns: params.has('virtualColumns'),
    virtualScroll: params.has('virtual'),
    xlsx: params.has('xlsx'),
  };
}

export function shouldEnableCellReferences(search: string): boolean {
  return getExampleFeatureFlags(search).cellReferences;
}
