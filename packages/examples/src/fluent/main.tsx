import React, { useState, useCallback, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { createDOMRenderer, FluentProvider, RendererProvider, webLightTheme, webDarkTheme } from '@fluentui/react-components';
import { OGrid } from '@alaarab/ogrid-react-fluent';
import type { IOGridApi } from '@alaarab/ogrid-react-fluent';
import { DatePickerEditor, RatingEditor, ColorPickerEditor, SliderEditor, TagsEditor } from '@alaarab/ogrid-react-inputs';
import { createThemeToggle, getInitialTheme, setTheme } from '../shared/themeToggle';
import { connectGridToBridge } from '@alaarab/ogrid-mcp/bridge-client';
import { createProjectExampleScenario, VIRTUAL_GRID_HOST_STYLE } from '../shared/demoScenario';
import { getExampleFeatureFlags } from '../shared/queryFlags';
import { isHeaderMenuDemo, makeHeaderMenuItems, columnMenuItems } from '../shared/headerMenuDemo';
import { ValidationExample } from '../shared/ValidationExample';
import { embed } from '../shared/embed';
import { LayoutExample } from '../shared/LayoutExample';
import { XlsxExample } from '../shared/xlsxExample';
import { makePremiumInputColumns, makePremiumInputRows } from '../shared/premiumInputsData';
import {
  coerceExampleColumns,
  coerceExampleDataSource,
  coerceExampleRows,
  type ExampleRow,
} from '../shared/exampleTypes';

const featureFlags = getExampleFeatureFlags(typeof window !== 'undefined' ? window.location.search : '');
const projectScenario = createProjectExampleScenario(featureFlags);
const isPremiumExample = featureFlags.premiumInputs;
const headerMenuDemo = isHeaderMenuDemo(typeof window !== 'undefined' ? window.location.search : '');
const initialRows = coerceExampleRows(isPremiumExample
  ? makePremiumInputRows()
  : projectScenario.data);
const columns = coerceExampleColumns(isPremiumExample
  ? makePremiumInputColumns({
    dateEditor: DatePickerEditor,
    ratingEditor: RatingEditor,
    colorEditor: ColorPickerEditor,
    sliderEditor: SliderEditor,
    tagsEditor: TagsEditor,
  })
  : projectScenario.columns);

// Track theme state for React re-renders
let setAppTheme: ((t: 'light' | 'dark') => void) | null = null;

function App() {
  const [theme, setThemeState] = useState(getInitialTheme());
  const [data, setData] = useState<ExampleRow[]>(initialRows);
  const dataRef = useRef(data);
  dataRef.current = data;
  const headerMenuItems = React.useMemo(
    () => makeHeaderMenuItems(() => dataRef.current as unknown as Record<string, unknown>[]),
    [],
  );
  const apiRef = useRef<IOGridApi<unknown> | null>(null);
  const gridDataProps = !isPremiumExample && projectScenario.serverSide && projectScenario.dataSource
    ? { dataSource: coerceExampleDataSource(projectScenario.dataSource) }
    : { data };
  setAppTheme = (t) => { setThemeState(t); setTheme(t); };

  const onCellValueChanged = useCallback((event: { item: ExampleRow; columnId?: string; field?: string; newValue: unknown }) => {
    const columnId = event.columnId ?? event.field;
    if (!columnId) return;
    setData((prev) =>
      prev.map((row) =>
        row.id === event.item.id ? { ...row, [columnId]: event.newValue } : row,
      ),
    );
  }, []);

  // MCP Live Testing Bridge  -  connects this grid to your editor for real-time inspection
  useEffect(() => {
    const bridge = connectGridToBridge({
      gridId: 'fluent-demo',
      getData: () => (apiRef.current?.getDisplayedRows() as ExampleRow[] | undefined) ?? data,
      getColumns: () => columns.flatMap((column) => (
        'columnId' in column
          ? [{ columnId: column.columnId, headerName: column.name ?? column.columnId, type: column.type }]
          : []
      )),
      getSort: () => {
        const state = apiRef.current?.getColumnState();
        if (state?.sort) {
          return [{ columnId: state.sort.field, direction: state.sort.direction }];
        }
        return [];
      },
      getFilters: () => {
        const state = apiRef.current?.getColumnState();
        return state?.filters ?? {};
      },
      api: apiRef.current ?? undefined,
      onCellUpdate: (rowIndex, columnId, value) => {
        setData((prev) =>
          prev.map((row, i) => (i === rowIndex ? { ...row, [columnId]: value } : row)),
        );
      },
    });
    return () => bridge.disconnect();
  }, [data]);

  return (
    <FluentProvider theme={theme === 'dark' ? webDarkTheme : webLightTheme}>
      <div style={{ padding: 24, maxWidth: 1200, margin: '0 auto' }}>
        <h1>OGrid - React Fluent Example</h1>
        <p style={{ color: 'var(--ogrid-fg-secondary, #666)', marginBottom: 16 }}>
          {isPremiumExample
            ? <>Premium editor parity mode powered by <code>@alaarab/ogrid-react-inputs</code>.</>
            : <>A fully featured data table powered by <code>@alaarab/ogrid-react-fluent</code>.
              Includes sorting, multi-select &amp; text filtering, column chooser, and pagination.</>}
        </p>
        <div style={!isPremiumExample && projectScenario.virtualScroll ? VIRTUAL_GRID_HOST_STYLE : undefined}>
          <OGrid
            ref={apiRef}
            columns={columns as React.ComponentProps<typeof OGrid>['columns']}
            getRowId={(row) => (row as ExampleRow).id}
            entityLabelPlural={isPremiumExample ? 'products' : 'projects'}
            defaultPageSize={isPremiumExample ? 10 : projectScenario.defaultPageSize}
            {...gridDataProps}
            editable={isPremiumExample || !projectScenario.serverSide}
            cellSelection
          rangeMove={new URLSearchParams(window.location.search).has('rangeMove')}
          columnReorder={new URLSearchParams(window.location.search).has('columnReorder')}
          quickFilterBox={new URLSearchParams(window.location.search).has('quickFilter')}
            cellReferences={isPremiumExample ? undefined : projectScenario.cellReferences}
            rowSelection={isPremiumExample ? undefined : projectScenario.rowSelection}
            formulas={isPremiumExample ? undefined : projectScenario.formulas}
            initialFormulas={isPremiumExample ? undefined : projectScenario.initialFormulas}
            sideBar={isPremiumExample ? undefined : projectScenario.sideBar}
            fullScreen={isPremiumExample || headerMenuDemo ? undefined : projectScenario.fullScreen}
          headerMenu={headerMenuDemo}
          headerMenuItems={headerMenuDemo ? headerMenuItems : undefined}
          columnMenuItems={headerMenuDemo ? columnMenuItems : undefined}
            responsiveColumns={isPremiumExample ? undefined : projectScenario.responsiveColumns}
            density={isPremiumExample ? undefined : projectScenario.density}
            virtualScroll={isPremiumExample ? undefined : projectScenario.virtualScroll}
            statusBar
            onCellValueChanged={onCellValueChanged as React.ComponentProps<typeof OGrid>['onCellValueChanged']}
          />
        </div>
      </div>
    </FluentProvider>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  if (new URLSearchParams(window.location.search).has('validation')) {
    createRoot(rootEl).render(<FluentProvider theme={getInitialTheme() === 'dark' ? webDarkTheme : webLightTheme}><ValidationExample Grid={OGrid} /></FluentProvider>);
  } else if (new URLSearchParams(window.location.search).has('layout')) {
    const target = embed(rootEl);
    createRoot(target).render(
      <RendererProvider renderer={createDOMRenderer(target.ownerDocument)} targetDocument={target.ownerDocument}>
        <FluentProvider targetDocument={target.ownerDocument} dir={new URLSearchParams(window.location.search).has('rtl') ? 'rtl' : 'ltr'} theme={getInitialTheme() === 'dark' ? webDarkTheme : webLightTheme}>
          <LayoutExample Grid={OGrid} />
        </FluentProvider>
      </RendererProvider>,
    );
  } else if (featureFlags.xlsx) {
    createRoot(rootEl).render(<XlsxExample />);
  } else {
    createRoot(rootEl).render(<App />);
  }
}

// Add dark mode toggle  -  also switch Fluent theme
createThemeToggle((theme) => {
  setAppTheme?.(theme);
});
