import React, { useState, useMemo, useRef, useCallback } from 'react';
import BrowserOnly from '@docusaurus/BrowserOnly';
import Layout from '@theme/Layout';
import CodeBlock from '@theme/CodeBlock';
import Link from '@docusaurus/Link';
import styles from './index.module.scss';

/* ──────────────────────────────────────────────
   Hero grid: a real OGrid with 10,000 rows
   ────────────────────────────────────────────── */

interface EmployeeRow {
  id: number;
  name: string;
  department: string;
  title: string;
  email: string;
  salary: number;
  startDate: string;
  status: string;
  rating: number;
  remote: boolean;
  color: string;
  tags: string;
}

const FIRST_NAMES = ['James','Emma','Liam','Olivia','Noah','Ava','William','Sophia','Benjamin','Isabella','Lucas','Mia','Henry','Charlotte','Alexander','Amelia','Daniel','Harper','Matthew','Evelyn','Sebastian','Abigail','Jack','Emily','Aiden','Elizabeth','Owen','Sofia','Samuel','Avery','Ryan','Ella','Nathan','Scarlett','Leo','Grace','Isaac','Lily','Ethan','Chloe','Mason','Penelope','Logan','Layla','Jacob','Riley','Michael','Zoey','Elijah','Nora'];
const LAST_NAMES = ['Smith','Johnson','Williams','Brown','Jones','Garcia','Miller','Davis','Rodriguez','Martinez','Hernandez','Lopez','Gonzalez','Wilson','Anderson','Thomas','Taylor','Moore','Jackson','Martin','Lee','Perez','Thompson','White','Harris','Sanchez','Clark','Ramirez','Lewis','Robinson','Walker','Young','Allen','King','Wright','Scott','Torres','Nguyen','Hill','Flores','Green','Adams','Nelson','Baker','Hall','Rivera','Campbell','Mitchell','Carter','Roberts'];
const DEPARTMENTS = ['Engineering','Product','Design','Marketing','Sales','Finance','HR','Legal','Operations','Support'];
const TITLES_BY_DEPARTMENT: Record<string, string[]> = {
  Engineering: ['Software Engineer', 'Frontend Developer', 'Backend Developer', 'DevOps Engineer', 'Tech Lead'],
  Product: ['Product Manager', 'Product Analyst', 'Group PM'],
  Design: ['UX Designer', 'Product Designer', 'UX Researcher'],
  Marketing: ['Marketing Manager', 'Content Strategist', 'SEO Specialist'],
  Sales: ['Sales Executive', 'Account Manager', 'BD Manager'],
  Finance: ['Finance Analyst', 'Controller', 'Accountant'],
  HR: ['HR Specialist', 'Recruiter', 'People Partner'],
  Legal: ['Legal Counsel', 'Paralegal'],
  Operations: ['Operations Manager', 'Data Analyst', 'Program Manager'],
  Support: ['Support Lead', 'Support Engineer', 'Customer Success'],
};
const STATUSES: string[] = ['Active','Active','Active','Active','Active','Active','Active','Remote','Remote','On Leave'];
const STATUSES_UNIQUE = [...new Set(STATUSES)];
const COLORS = ['#FF6B6B', '#4D96FF', '#6BCB77', '#FFD93D', '#A66DD4', '#FF8E72', '#00B894', '#0984E3', '#FD79A8', '#E17055'];
const TAGS = ['React, TypeScript', 'Go, Docker', 'Python, ML', 'React, Node', 'TypeScript, Rust', 'Vue, GraphQL', 'React, AWS', 'Java, Azure', 'Python, SQL', 'Node, GraphQL'];

const ROW_COUNT = 10_000;

/** Small seeded PRNG so the demo data is varied but identical on every load. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateData(): EmployeeRow[] {
  const rand = mulberry32(20261221);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
  const rows: EmployeeRow[] = [];
  for (let i = 0; i < ROW_COUNT; i++) {
    const firstName = pick(FIRST_NAMES);
    const lastName = pick(LAST_NAMES);
    const department = pick(DEPARTMENTS);
    const year = 2016 + Math.floor(rand() * 9);
    rows.push({
      id: i + 1,
      name: `${firstName} ${lastName}`,
      department,
      title: pick(TITLES_BY_DEPARTMENT[department]),
      email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}${i > 2500 ? i % 97 : ''}@acme.co`,
      salary: Math.round((58000 + rand() * 120000) / 500) * 500,
      startDate: `${year}-${String(1 + Math.floor(rand() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rand() * 28)).padStart(2, '0')}`,
      status: pick(STATUSES),
      rating: 1 + Math.floor(rand() * 5),
      remote: rand() < 0.3,
      color: pick(COLORS),
      tags: pick(TAGS),
    });
  }
  return rows;
}

const toolbarBtnStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: '4px 10px',
  fontSize: '12px',
  fontWeight: 600,
  fontFamily: 'inherit',
  color: 'var(--ogrid-fg, #242424)',
  background: 'transparent',
  border: '1px solid var(--ogrid-border-strong, #888)',
  borderRadius: 4,
  cursor: 'pointer',
  whiteSpace: 'nowrap' as const,
};

function HeroGrid() {
  const { OGrid, exportToCsv } = require('@alaarab/ogrid-react-radix') as typeof import('@alaarab/ogrid-react-radix');
  const { RatingEditor, ColorPickerEditor, TagsEditor } = require('@alaarab/ogrid-react-inputs') as typeof import('@alaarab/ogrid-react-inputs');
  type ApiType = import('@alaarab/ogrid-react-radix').IOGridApi<EmployeeRow>;
  type IFilters = import('@alaarab/ogrid-react-radix').IFilters;
  type CellChange = import('@alaarab/ogrid-react-radix').ICellValueChangedEvent<EmployeeRow>;

  const apiRef = useRef<ApiType>(null);
  const [data, setData] = useState<EmployeeRow[]>(() => generateData());
  const [filters, setFilters] = useState<IFilters>({});

  const handleCellValueChanged = useCallback((e: CellChange) => {
    setData(prev => prev.map(row =>
      row.id === e.item.id ? { ...row, [e.columnId]: e.newValue } : row
    ));
  }, []);

  const columns = useMemo(() => [
    { columnId: 'name', name: 'Name', sortable: true, editable: true, defaultWidth: 150 },
    { columnId: 'salary', name: 'Salary', type: 'numeric' as const, sortable: true, editable: true, valueFormatter: (v: unknown) => v != null ? `$${Number(v).toLocaleString()}` : '', defaultWidth: 120 },
    { columnId: 'department', name: 'Department', sortable: true, editable: true, filterable: { type: 'multiSelect' as const }, cellEditor: 'richSelect' as const, cellEditorParams: { values: DEPARTMENTS }, defaultWidth: 160 },
    { columnId: 'status', name: 'Status', editable: true, filterable: { type: 'multiSelect' as const }, cellEditor: 'richSelect' as const, cellEditorParams: { values: STATUSES_UNIQUE }, defaultWidth: 120 },
    { columnId: 'title', name: 'Title', sortable: true, editable: true, filterable: { type: 'text' as const }, defaultWidth: 180 },
    { columnId: 'email', name: 'Email', editable: true, defaultWidth: 230 },
    { columnId: 'startDate', name: 'Start Date', type: 'date' as const, sortable: true, editable: true, defaultWidth: 130 },
    { columnId: 'remote', name: 'Remote', type: 'boolean' as const, editable: true, sortable: true, filterable: { type: 'multiSelect' as const }, defaultWidth: 110 },
    { columnId: 'rating', name: 'Rating', sortable: true, editable: true, filterable: { type: 'multiSelect' as const }, cellEditor: RatingEditor, cellEditorPopup: true, cellEditorParams: { maxStars: 5 }, defaultWidth: 110 },
    { columnId: 'color', name: 'Color', editable: true, cellEditor: ColorPickerEditor, cellEditorPopup: true, defaultWidth: 110, valueFormatter: (v: unknown) => v ? String(v) : '' },
    { columnId: 'tags', name: 'Skills', editable: true, cellEditor: TagsEditor, cellEditorPopup: true, cellEditorParams: { suggestions: ['React', 'Vue', 'TypeScript', 'Python', 'Java', 'Go', 'Rust', 'Node', 'Docker', 'AWS', 'Azure', 'GraphQL', 'ML', 'SQL'] }, defaultWidth: 160 },
  ], [RatingEditor, ColorPickerEditor, TagsEditor]);

  const handleExportCsv = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    exportToCsv(api.getDisplayedRows(), columns, (item, colId) => {
      const val = item[colId as keyof EmployeeRow];
      return val != null ? String(val) : '';
    }, 'ogrid-employees.csv');
  }, [columns, exportToCsv]);

  const hasActiveFilters = Object.keys(filters).length > 0;

  const toolbar = useMemo(() => (
    <>
      <button type="button" style={toolbarBtnStyle} onClick={handleExportCsv}>
        Export CSV
      </button>
      {hasActiveFilters && (
        <button type="button" style={toolbarBtnStyle} onClick={() => setFilters({})}>
          Clear filters
        </button>
      )}
    </>
  ), [handleExportCsv, hasActiveFilters]);

  return (
    <div className={styles.heroGridWrapper}>
      <OGrid
        ref={apiRef}
        columns={columns}
        data={data}
        getRowId={(row: EmployeeRow) => row.id}
        editable
        cellSelection
        statusBar
        sideBar
        toolbar={toolbar}
        filters={filters}
        onFiltersChange={setFilters}
        onCellValueChanged={handleCellValueChanged}
        defaultSortModel={[]}
        defaultPageSize={100}
        entityLabelPlural="employees"
        formulas
        cellReferences
        aria-label="Employee directory demo"
      />
    </div>
  );
}

/* ──────────────────────────────────────────────
   Install command with copy button
   ────────────────────────────────────────────── */

function InstallCommand({ pkg }: { pkg: string }) {
  const [copied, setCopied] = useState(false);
  const command = `npm i ${pkg}`;
  const copy = useCallback(() => {
    void navigator.clipboard?.writeText(command).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  }, [command]);

  return (
    <div className={styles.install}>
      <span className={styles.installPrompt} aria-hidden="true">$</span>
      <code className={styles.installText}>{command}</code>
      <button type="button" className={styles.installCopy} onClick={copy} aria-label={`Copy "${command}"`}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

/* ──────────────────────────────────────────────
   Hero
   ────────────────────────────────────────────── */

const GITHUB_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" /></svg>
);

function Hero() {
  return (
    <section className={styles.hero}>
      <div className={styles.heroInner}>
        <div className={styles.heroCopy}>
          <div className={styles.heroPill}>MIT licensed · No enterprise tier</div>

          <h1 className={styles.heroHeadline}>
            A React data grid that feels like Excel.
          </h1>

          <p className={styles.heroLead}>
            Edit cells, select ranges, drag the fill handle, write formulas, and import Excel
            files. Built for React and TypeScript.
          </p>

          <div className={styles.heroCta}>
            <Link className={styles.btnPrimary} to="/docs/getting-started/quick-start">
              Get started <span aria-hidden="true">&rarr;</span>
            </Link>
            <Link className={styles.btnGhost} href="https://github.com/alaarab/ogrid">
              {GITHUB_ICON}
              <span>GitHub</span>
            </Link>
          </div>

          <InstallCommand pkg="@alaarab/ogrid-react-radix" />
        </div>

        <div className={styles.heroDemo}>
          <p className={styles.heroHint}>
            Live demo, 10,000 rows. Select a range, edit a salary, or type <code>=SUM(B1:B5)</code> in a cell.
          </p>
          <BrowserOnly fallback={<div className={styles.heroGridPlaceholder} />}>
            {() => <HeroGrid />}
          </BrowserOnly>
        </div>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────
   Feature list
   ────────────────────────────────────────────── */

const features: Array<{ title: string; body: string; to: string }> = [
  { title: 'Spreadsheet selection', body: 'Ranges, fill handle, copy and paste with Excel and Sheets.', to: '/docs/features/spreadsheet-selection' },
  { title: 'Formulas', body: 'A built-in engine with cell references and dependency tracking.', to: '/docs/features/formulas' },
  { title: 'Editing', body: 'Inline editors, validation, undo, and redo.', to: '/docs/features/editing' },
  { title: 'Sorting and filtering', body: 'Multi-column sort, text, multi-select and date filters.', to: '/docs/features/filtering' },
  { title: 'Virtual scrolling', body: 'Smooth with hundreds of thousands of rows.', to: '/docs/features/virtual-scrolling' },
  { title: 'Excel import and export', body: 'Read and write .xlsx and CSV files.', to: '/docs/features/xlsx-import' },
  { title: 'Server-side data', body: 'Page, sort and filter on your API.', to: '/docs/features/server-side-data' },
  { title: 'Headless hooks', body: 'Use the engine on your own table markup.', to: '/docs/getting-started/headless-or-component' },
];

function FeatureSection() {
  return (
    <section className={styles.section}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Spreadsheet features, included</h2>
          <p className={styles.sectionSub}>Every feature is available under the MIT license.</p>
        </div>
        <ul className={styles.featureGrid}>
          {features.map(f => (
            <li key={f.title}>
              <Link className={styles.featureCard} to={f.to}>
                <span className={styles.featureTitle}>{f.title}</span>
                <span className={styles.featureBody}>{f.body}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────
   Code preview: one API, two UI kits
   ────────────────────────────────────────────── */

const kits = [
  { id: 'radix', label: 'Radix', pkg: '@alaarab/ogrid-react-radix', install: '@alaarab/ogrid-react-radix', note: 'Lightweight default. No UI framework required.' },
  { id: 'fluent', label: 'Fluent UI', pkg: '@alaarab/ogrid-react-fluent', install: '@alaarab/ogrid-react-fluent @fluentui/react-components', note: 'Fluent UI v9 styling for Microsoft 365 and SPFx apps.' },
] as const;

function getCodeExample(kit: typeof kits[number]) {
  return `import { OGrid, type IColumnDef } from '${kit.pkg}';

const employees = [
  { id: 1, name: 'Alice', role: 'Engineer', salary: 95000 },
  { id: 2, name: 'Bob', role: 'Designer', salary: 72000 },
  { id: 3, name: 'Carol', role: 'Engineer', salary: 110000 },
];
type Employee = (typeof employees)[number];

const columns: IColumnDef<Employee>[] = [
  { columnId: 'name', name: 'Name', sortable: true },
  { columnId: 'role', name: 'Role', filterable: { type: 'multiSelect' } },
  { columnId: 'salary', name: 'Salary', type: 'numeric', sortable: true },
];

export default function App() {
  return (
    <OGrid
      columns={columns}
      data={employees}
      getRowId={(row) => row.id}
      cellSelection
      statusBar
    />
  );
}`;
}

function CodePreviewSection() {
  const [active, setActive] = useState(0);
  const kit = kits[active];

  return (
    <section className={`${styles.section} ${styles.sectionAlt}`}>
      <div className={`${styles.sectionInner} ${styles.codeLayout}`}>
        <div className={styles.codeCopy}>
          <h2 className={styles.sectionTitle}>One API for Radix and Fluent UI</h2>
          <p className={styles.sectionSub}>
            The grid props, hooks and API are shared across both UI packages, so your columns and handlers carry over.
          </p>
          <div className={styles.kitTabs} role="tablist" aria-label="UI package">
            {kits.map((k, i) => (
              <button
                type="button"
                role="tab"
                aria-selected={i === active}
                key={k.id}
                className={`${styles.kitTab} ${i === active ? styles.kitTabActive : ''}`}
                onClick={() => setActive(i)}
              >
                {k.label}
              </button>
            ))}
          </div>
          <p className={styles.kitNote}>{kit.note}</p>
          <InstallCommand pkg={kit.install} />
        </div>
        <div className={styles.codeWindow}>
          <CodeBlock language="tsx" title="App.tsx">
            {getCodeExample(kit)}
          </CodeBlock>
        </div>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────
   Live data
   ────────────────────────────────────────────── */

function LiveDataSection() {
  return (
    <section className={styles.section}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Real-time updates</h2>
          <p className={styles.sectionSub}>
            Prices below change several times a second. Sorting, selection and scrolling stay responsive.
          </p>
        </div>
        <BrowserOnly fallback={<div style={{ height: 520 }} />}>
          {() => {
            const LiveDataDemo = require('../components/LiveDataDemo').default;
            return <LiveDataDemo />;
          }}
        </BrowserOnly>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────
   Closing call to action
   ────────────────────────────────────────────── */

function CTASection() {
  return (
    <section className={`${styles.section} ${styles.cta}`}>
      <div className={styles.ctaInner}>
        <h2 className={styles.sectionTitle}>Build your first grid</h2>
        <p className={styles.sectionSub}>Install OGrid, define your columns, and pass in your data.</p>
        <div className={styles.ctaActions}>
          <Link className={styles.btnPrimary} to="/docs/getting-started/quick-start">
            Quick start <span aria-hidden="true">&rarr;</span>
          </Link>
          <Link className={styles.btnGhost} to="/docs/api/ogrid-props">
            API reference
          </Link>
        </div>
      </div>
    </section>
  );
}

/* ──────────────────────────────────────────────
   Page
   ────────────────────────────────────────────── */

export default function Home() {
  return (
    <Layout
      title="React data grid with spreadsheet features"
      description="Free open-source React data grid (Radix and Fluent UI). Sorting, filtering, editing, spreadsheet selection, clipboard, fill handle, formulas, and more. MIT licensed with no enterprise tier."
    >
      <main>
        <Hero />
        <FeatureSection />
        <CodePreviewSection />
        <LiveDataSection />
        <CTASection />
      </main>
    </Layout>
  );
}
