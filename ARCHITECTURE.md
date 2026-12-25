# OGrid Architecture

High-level overview of the OGrid monorepo. **9 active packages** on `main`. Frozen variants (Material UI, vanilla JS, Angular, Vue) live on the `legacy/multiframework` branch and at the `v2.9.1-multiframework` tag.

- **Monorepo:** Bun workspaces + Turborepo
- **Build:** TypeScript 7 strict, ESM-only, tree-shakeable
- **Tools:** Bun and Node for development and CI (the versions are in `package.json` and `.nvmrc`); the published packages are plain ES modules for any package manager
- **License:** MIT

## Project Structure

```
packages/
  core/                     to  @alaarab/ogrid-core (zero deps)
  react/                    to  @alaarab/ogrid-react (hooks + shared logic)
  react-{radix,fluent}/     to  UI implementations
  inputs/                   to  @alaarab/ogrid-inputs (headless utils: calendar, time picker, rating, color, slider, tags)
  react-inputs/             to  Premium React cell editors
  react-xlsx/               to  @alaarab/ogrid-react-xlsx (workbook grid, plus the .xlsx/CSV engine in src/workbook, which works without React)
  react-xlsx-browser/       to  @alaarab/ogrid-react-xlsx-browser (react-xlsx and React in one file for a script tag)
  mcp/                      to  @alaarab/ogrid-mcp (docs/runtime bridge)
  docs/                     to  Docusaurus site + demos
  examples/                 to  Vite example apps
```

To revive a frozen variant: `git checkout legacy/multiframework`, copy the package source over.

## Core Concepts

### Headless Architecture

**Core** (`@alaarab/ogrid-core`) is pure TypeScript with zero framework dependencies:
- Types (`IColumnDef<T>`, `IOGridProps`, `IFilters`, etc.)
- Utilities (sort, filter, pagination, cell references, formulas)
- Algorithms (virtual scroll ranges, responsive column hiding, worker sort/filter)

**React adapter** (`@alaarab/ogrid-react`): hooks (`useOGrid`, `useDataGridState`, etc.) + thin view layer.

**UI packages** are the thinnest layer  -  just visual mapping from React state to native components.

### Premium Inputs

Optional cell editors for React. Like every custom editor, they open in a popover:

- **DatePickerEditor**  -  Calendar popup with month nav, text input, Today/Clear buttons
- **TimePickerEditor**  -  12-hour time picker with a text input
- **DateTimePickerEditor**  -  Calendar and time picker together
- **RatingEditor**  -  Star rating (1-5, configurable `maxStars`, `allowHalf` support)
- **ColorPickerEditor**  -  Color swatches + hex input + contrast detection
- **SliderEditor**  -  Custom drag slider with step snapping + number input sync
- **TagsEditor**  -  Multi-chip tags with suggestions dropdown + search

All editors:
- Share headless utilities in `@alaarab/ogrid-inputs` (zero deps)
- Use **inline styles** with OGrid CSS variables (`--ogrid-bg`, `--ogrid-fg`, `--ogrid-border`, `--ogrid-accent`, `--ogrid-shadow`, `--ogrid-muted`, `--ogrid-bg-hover`)
- Are **fully tree-shakeable** with `sideEffects: false`
- Have **zero bundle impact** when not installed
- Support `cellEditorParams` for configuration
- Save when the user picks a value; the tags, time and date-time editors also have an Apply button
- Support Escape to cancel and Enter to commit

### Formula Engine

Custom headless engine in `packages/core/src/formula/`. The functions are grouped by category in `functions/`, and [the formulas guide](./packages/docs/docs/features/formulas.mdx) lists all of them.

**Architecture:** Tokenizer  to  Parser  to  Evaluator with dependency graph (cycle detection). The engine is part of every grid bundle; the `formulas` prop only switches it on.

**Features:** Named ranges, formula auditing (BFS precedents/dependents), cross-sheet references, cell reference formatting, clipboard/fill handle/CSV export awareness.

## Key Commands

```bash
bun install                     # Install deps
bun run build                   # Build all packages (Turborepo)
bun run test                    # Run all unit tests
bun run test:{core,react,radix,fluent,inputs,react-inputs,mcp}  # Package-specific
bun run lint                    # Biome
bun run storybook:{react-fluent,react-radix}    # ports 6006, 6008
bun run docs:dev                # Docusaurus dev (http://localhost:3000)
bun run docs:build              # Build static docs site
```

## Conventions

### Types
- `I` prefix for interfaces: `IColumnDef`, `IDataSource`, `IOGridApi`
- No external state libraries (hooks/signals/composables only)
- TypeScript strict mode everywhere

### Naming
- Component names: PascalCase
- Editor names: `{Name}Editor`
- Hooks: `use*`

### Styles
- Inline (`React.CSSProperties`)
- CSS variables for theming (no dark mode hacks)
- No CSS files in input packages (`sideEffects: false`)

### Testing
- **Runner:** `bun:test` natively across all packages
- **DOM:** happy-dom via `@happy-dom/global-registrator`, bootstrapped in `bun-test.setup.ts` at the repo root
- **React:** `@testing-library/react` + `@testing-library/jest-dom` matchers
- **Source aliasing:** in `react` and the UI kits, tsconfig `paths` redirect `@alaarab/ogrid-core` and `@alaarab/ogrid-react` to the source, so their tests don't need a build. The other packages' tests use the built `dist/`, which `turbo test` builds first
- **Jest compat:** the global setup exposes `jest`, `mock`, `spyOn` from `bun:test` so existing test syntax works with no per-file imports

### File Structure per Package
```
src/
  components/         to  Reusable headless components
  hooks/              to  React hooks
  types/              to  TypeScript interfaces
  utils/              to  Utility functions
  workers/            to  Web workers (core only)
  __tests__/          to  Tests co-located with code
tsconfig.json         to  Dev config (declares paths for workspace aliasing)
tsconfig.build.json   to  Build config (overrides paths:{} so dist resolves through node_modules)
tsup.config.ts        to  ESM bundling (tsc writes the types)
package.json          to  ESM only, tree-shakeable, peer deps
```

## Architecture Decisions

### Why Headless Core + React Adapter?
- Core algorithm logic stays UI-agnostic and testable in isolation
- React adapter is a thin wrapper that translates core state into hooks
- UI packages are visual mapping only

### Why Two UI Kits (Radix + Fluent)?
- Users pick their design system
- Same API, different chrome  to  easy migration
- Radix is the lightweight default; Fluent is for Microsoft 365 / SPFx apps

### Why Optional Premium Inputs?
- Keeps base packages lightweight
- Users only pay for what they use (tree-shakeable)
- Inline styles + CSS variables = consistent theming without CSS files

## Performance Features

### CSS Containment
- `contain: content` on body cells (reduces browser repaints)
- `contain: none` on pinned columns (preserve `position: sticky`)

### Column Virtualization
- Opt-in via `virtualScroll: { columns: true, columnOverscan: 2 }`
- Off-screen columns replaced by spacers
- Works alongside row virtualization

### Web Worker Sort/Filter
- Opt-in via `workerSort: true | 'auto'`
- Offloads expensive operations to thread
- Falls back to sync when: custom compare functions, people filters, Worker API unavailable

## Theming

All components use CSS variables for light/dark mode support:

| Variable | Purpose | Light / dark default |
|----------|---------|---------|
| `--ogrid-bg` | Background | `#ffffff` / `#1e1e1e` |
| `--ogrid-fg` | Text | `rgba(0,0,0,0.87)` / `rgba(255,255,255,0.87)` |
| `--ogrid-border` | Borders | `rgba(0,0,0,0.12)` |
| `--ogrid-accent` | Selected/active | `#0078d4` / `#4da6ff` |
| `--ogrid-shadow` | Popover and menu shadows | `0 4px 16px rgba(0,0,0,0.12)` |
| `--ogrid-muted` | Disabled/secondary | `rgba(0,0,0,0.5)` / `rgba(255,255,255,0.5)` |
| `--ogrid-hover-bg` | Hover backgrounds | `rgba(0,0,0,0.04)` / `rgba(255,255,255,0.08)` |
| `--ogrid-selection-color` | Cell selection border | `#217346` / `#2ea043` |
| `--ogrid-range-bg` | Selected range fill | `rgba(33,115,70,0.12)` |
| `--ogrid-formula-error-color` | Formula errors | `#d32f2f` / `#ef5350` |

The full list lives in `packages/core/src/styles/_ogrid-theme.scss`. Defaults use `:where()` (zero specificity), so a consumer override on `:root`, a wrapper, `[data-theme]` or `.dark` wins. Inside Fluent, the kit derives these from Fluent tokens on the `FluentProvider`, so custom values must be set on the provider or on a wrapper inside it. Menus and popovers portaled to `<body>` copy the grid's tokens via `usePortalTheme`.

## Known Patterns

### Cell Editor Pattern
```typescript
function MyEditor<T>(props: ICellEditorProps<T>): ReactElement {
  const { value, onValueChange, onCommit, onCancel } = props;
  return <div onMouseDown={(e) => e.stopPropagation()}>...</div>;
}
```

All editors support: Escape = cancel, Enter = commit (usually), focus on mount, popover root style.

### State Orchestration Pattern
- `<OGrid>`: `useOGrid` + `useDataGridState` (composed from sub-hooks), rendered through the shared `BaseDataGridTable` with kit-specific primitives (Radix or Fluent).
- Headless: `useHeadlessGrid` plus the spreadsheet hooks (`useInlineEdit`, `useRangeSelection`, `useFillHandle`, `useCellClipboard`, `useUndoRedo`, `useGridFocus`) on your own table.

Both expose columns, sorting, filtering, pagination, selection, editing, undo/redo, etc.

## Community & Resources

- **GitHub:** https://github.com/alaarab/ogrid
- **Discord:** https://discord.gg/KMajyx9j4m
- **Docs:** https://alaarab.github.io/ogrid/
- **License:** MIT
- **Author:** Ala Arab
