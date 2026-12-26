import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { excerptFor, type DocsIndex } from './docsLoader.js';
import type { BridgeStore, GridCommandType } from './bridge.js';

/** Most characters of row data in one get_grid_state answer (about 12,000 tokens). */
const MAX_DATA_CHARS = 50_000;

/** Per-command payload schemas for send_grid_command, so malformed payloads never reach the app. */
const COMMAND_PAYLOADS: Record<GridCommandType, z.ZodType<Record<string, unknown>>> = {
  update_cell: z.object({ rowIndex: z.number().int().min(0), expectedRowId: z.union([z.string(), z.number()]).optional(), columnId: z.string(), value: z.unknown() }),
  set_filter: z.object({ columnId: z.string(), value: z.union([z.string(), z.array(z.string())]) }),
  clear_filters: z.object({}),
  set_sort: z.object({
    sortModel: z.array(z.object({ columnId: z.string(), direction: z.enum(['asc', 'desc']) })),
  }),
  go_to_page: z.object({ page: z.number().int().min(1) }),
};

// ---------------------------------------------------------------------------
// detect_version helpers
// ---------------------------------------------------------------------------

interface VersionDetectResult {
  found: boolean;
  /** Installed version (from node_modules) when resolvable, else the declared range without its operator. */
  version?: string;
  /** True when `version` was read from the installed package. */
  installed?: boolean;
  /** The version spec as declared in package.json. */
  declared?: string;
  framework?: string;
  packages?: Array<{ name: string; version: string }>;
  packageJsonPath?: string;
}

function detectFramework(packageNames: string[]): string {
  if (packageNames.some((n) => n.includes('-react'))) return 'react';
  // Frozen adapters: report so detect_version still returns useful info.
  if (packageNames.some((n) => n.endsWith('-js'))) return 'js (frozen at v2.9.1)';
  if (packageNames.some((n) => n.includes('-angular'))) return 'angular (frozen at v2.9.0)';
  if (packageNames.some((n) => n.includes('-vue'))) return 'vue (frozen at v2.9.0)';
  return 'unknown';
}

/** Version of `name` as installed in node_modules, resolved the way Node does (walking up from `fromDir`). */
function readInstalledVersion(fromDir: string, name: string): string | null {
  let dir = fromDir;
  for (let i = 0; i < 10; i++) {
    const pkgPath = join(dir, 'node_modules', name, 'package.json');
    if (existsSync(pkgPath)) {
      try {
        const version = (JSON.parse(readFileSync(pkgPath, 'utf-8')) as { version?: unknown }).version;
        return typeof version === 'string' ? version : null;
      } catch {
        return null;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** "major.minor" of a semver-ish string, or null when it has none (e.g. "workspace:*", "latest"). */
function majorMinor(version: string | undefined): string | null {
  const m = version?.match(/(\d+)\.(\d+)/);
  return m ? `${m[1]}.${m[2]}` : null;
}

function detectOGridVersion(searchPath: string): VersionDetectResult {
  let dir = searchPath;
  for (let i = 0; i < 10; i++) {
    const pkgPath = join(dir, 'package.json');
    if (existsSync(pkgPath)) {
      try {
        const raw = readFileSync(pkgPath, 'utf-8');
        const pkg = JSON.parse(raw) as Record<string, unknown>;
        const allDeps: Record<string, string> = {
          ...((pkg.dependencies as Record<string, string>) ?? {}),
          ...((pkg.devDependencies as Record<string, string>) ?? {}),
          ...((pkg.peerDependencies as Record<string, string>) ?? {}),
        };
        const ogridPkgs = Object.entries(allDeps)
          .filter(([name]) => name.startsWith('@alaarab/ogrid-'))
          .map(([name, version]) => ({ name, version: String(version) }));

        const firstPkg = ogridPkgs[0];
        if (firstPkg) {
          const framework = detectFramework(ogridPkgs.map((p) => p.name));
          const installedVersion = readInstalledVersion(dir, firstPkg.name);
          const version = installedVersion ?? firstPkg.version.replace(/^[\^~>=<\s]+/, '');
          return {
            found: true,
            version,
            installed: installedVersion != null,
            declared: firstPkg.version,
            framework,
            packages: ogridPkgs,
            packageJsonPath: pkgPath,
          };
        }
      } catch {
        // malformed package.json  -  keep walking up
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return { found: false };
}

// ---------------------------------------------------------------------------
// Resource URI helpers
// ---------------------------------------------------------------------------

/** Strip file extension from a doc path to create a clean resource URI segment. */
function toResourcePath(docPath: string): string {
  return docPath.replace(/\.(mdx|md)$/, '');
}

// ---------------------------------------------------------------------------
// Server factory
// ---------------------------------------------------------------------------

/**
 * @param bridgeError Why the live bridge that was asked for isn't running. The client is told in the
 * server's instructions, since the grid tools are then missing.
 */
export function createOGridMcpServer(
  index: DocsIndex,
  bridge?: BridgeStore,
  version = '0.0.0-dev',
  bridgeError?: string,
): McpServer {
  const liveTools = bridge
    ? '\nLive grid tools: list_grids, get_grid_state, send_grid_command (grids connected with connectGridToBridge()).'
    : bridgeError
      ? `\nThe live grid tools (list_grids, get_grid_state, send_grid_command) are off because the bridge did not start: ${bridgeError}`
      : '';
  const server = new McpServer(
    {
      name: 'ogrid-docs',
      version,
    },
    {
      instructions: `OGrid documentation server. OGrid is a lightweight, headless data grid for React (Radix and Fluent UI implementations).

Tools: search_docs (search by keywords or a question), list_docs (browse by category), get_docs (full page), get_code_example (code snippets), detect_version (detect OGrid version in your project).
Resources: ogrid://quick-reference (key API overview), ogrid://docs/{path} (any doc page by path).
Categories: ${[...new Set(index.entries.map((e) => e.category))].join(', ')}.${liveTools}`,
    },
  );

  function unknownCategory(category: string) {
    const available = [...new Set(index.entries.map((e) => e.category))];
    return {
      content: [
        {
          type: 'text' as const,
          text: `No docs found in category "${category}". Available categories: ${available.join(', ')}`,
        },
      ],
    };
  }

  // -------------------------------------------------------------------------
  // Tool: search_docs
  // -------------------------------------------------------------------------
  server.tool(
    'search_docs',
    'Search OGrid documentation by keywords or a question. Returns matching docs with title, description, and the best matching excerpt.',
    {
      query: z.string().describe('Search query string'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe('Max results to return (default 5)'),
      framework: z
        .enum(['react'])
        .optional()
        .describe('Filter code examples to this framework'),
      category: z
        .string()
        .optional()
        .describe('Search only this category: features, getting-started, guides, api, spreadsheet-hooks'),
    },
    async ({ query, limit, framework, category }) => {
      if (category && index.getByCategory(category).length === 0) return unknownCategory(category);
      const results = index.search(query, limit ?? 5, category);

      if (results.length === 0) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `No documentation found for "${query}"${category ? ` in category "${category}"` : ''}. Try a different search term or use list_docs to browse available docs.`,
            },
          ],
        };
      }

      const formatted = results
        .map((entry, i) => {
          // If framework filter given, show only code blocks for that framework
          const relevantCode = framework
            ? entry.codeBlocks.filter((b) => !b.framework || b.framework === framework).slice(0, 1)
            : [];

          const firstCode = relevantCode[0];
          const codeSnippet = firstCode
            ? `\n\`\`\`${firstCode.language}\n${firstCode.code.slice(0, 300)}\n\`\`\``
            : '';

          return [
            `## ${i + 1}. ${entry.title}`,
            `**Path:** ${entry.path}  |  **Category:** ${entry.category}`,
            entry.description && `**Description:** ${entry.description}`,
            excerptFor(entry, query),
            codeSnippet,
          ]
            .filter(Boolean)
            .join('\n');
        })
        .join('\n\n---\n\n');

      return {
        content: [
          {
            type: 'text' as const,
            text: `Found ${results.length} result(s) for "${query}":\n\n${formatted}`,
          },
        ],
      };
    },
  );

  // -------------------------------------------------------------------------
  // Tool: list_docs
  // -------------------------------------------------------------------------
  server.tool(
    'list_docs',
    'List available OGrid documentation pages, optionally filtered by category (features, getting-started, guides, api, spreadsheet-hooks).',
    {
      category: z
        .string()
        .optional()
        .describe('Filter by category: features, getting-started, guides, api, spreadsheet-hooks'),
    },
    async ({ category }) => {
      const entries = category ? index.getByCategory(category) : index.entries;

      if (entries.length === 0) {
        return category
          ? unknownCategory(category)
          : { content: [{ type: 'text' as const, text: 'No documentation entries found.' }] };
      }

      const formatted = entries
        .map(
          (entry) =>
            `- **${entry.title}**${entry.description ? `  -  ${entry.description}` : ''}\n  Path: \`${entry.path}\` | Resource: \`ogrid://docs/${toResourcePath(entry.path)}\``,
        )
        .join('\n');

      const header = category
        ? `Documentation in "${category}" (${entries.length} pages):`
        : `All documentation (${entries.length} pages):`;

      return {
        content: [{ type: 'text' as const, text: `${header}\n\n${formatted}` }],
      };
    },
  );

  // -------------------------------------------------------------------------
  // Tool: get_docs
  // -------------------------------------------------------------------------
  server.tool(
    'get_docs',
    'Get the full content of an OGrid documentation page by its path.',
    {
      path: z.string().describe('Document path or docs link (e.g. "features/sorting", "/docs/api/column-def")'),
    },
    async ({ path }) => {
      const entry = index.getByPath(path);

      if (!entry) {
        const available = index.entries.map((e) => `  - ${toResourcePath(e.path)}`).join('\n');
        return {
          content: [
            {
              type: 'text' as const,
              text: `Document not found: "${path}"\n\nAvailable paths:\n${available}`,
            },
          ],
        };
      }

      const header = [
        `# ${entry.title}`,
        `**Category:** ${entry.category}`,
        ...(entry.description ? [`**Description:** ${entry.description}`] : []),
        '',
        '---',
        '',
      ].join('\n');

      return {
        content: [{ type: 'text' as const, text: header + entry.markdown }],
      };
    },
  );

  // -------------------------------------------------------------------------
  // Tool: get_code_example
  // -------------------------------------------------------------------------
  server.tool(
    'get_code_example',
    'Find code examples from OGrid docs matching a query, optionally filtered by framework.',
    {
      query: z.string().describe('Search query for code examples'),
      framework: z
        .enum(['react'])
        .optional()
        .describe('Filter by framework: react'),
    },
    async ({ query, framework }) => {
      const examples = index.getCodeExamples(query, framework);

      if (examples.length === 0) {
        const hint = framework ? ` for framework "${framework}"` : '';
        return {
          content: [
            {
              type: 'text' as const,
              text: `No code examples found matching "${query}"${hint}. Try a broader search term or remove the framework filter.`,
            },
          ],
        };
      }

      const limited = examples.slice(0, 5);
      const formatted = limited
        .map((example, i) => {
          const frameworkLabel = example.block.framework ? ` (${example.block.framework})` : '';
          return [
            `### Example ${i + 1}: ${example.entry.title}${frameworkLabel}`,
            '',
            '```' + example.block.language,
            example.block.code,
            '```',
          ].join('\n');
        })
        .join('\n\n');

      return {
        content: [
          {
            type: 'text' as const,
            text: `Found ${examples.length} code example(s) for "${query}"${framework ? ` (${framework})` : ''}:\n\n${formatted}`,
          },
        ],
      };
    },
  );

  // -------------------------------------------------------------------------
  // Tool: detect_version
  // -------------------------------------------------------------------------
  server.tool(
    'detect_version',
    'Detect which OGrid version and framework is installed in the user\'s project by reading their package.json.',
    {
      path: z
        .string()
        .optional()
        .describe(
          'Directory to search from (defaults to current working directory). The tool walks up the directory tree to find the nearest package.json with OGrid dependencies.',
        ),
    },
    async ({ path }) => {
      const searchPath = path ?? process.cwd();
      const result = detectOGridVersion(searchPath);

      if (!result.found) {
        return {
          content: [
            {
              type: 'text' as const,
              text: [
                `No OGrid packages found in package.json (searched from: ${searchPath}).`,
                '',
                'Install OGrid:',
                '  React (Radix):  npm install @alaarab/ogrid-react-radix',
                '  React (Fluent): npm install @alaarab/ogrid-react-fluent',
              ].join('\n'),
            },
          ],
        };
      }

      const pkgList = (result.packages ?? [])
        .map((p) => `  - ${p.name}: ${p.version}`)
        .join('\n');

      // Only 'react' is a valid framework filter; frozen adapters have no docs here.
      const frameworkTip =
        result.framework === 'react'
          ? `\n\nTip: use \`get_code_example\` with framework="${result.framework}" or \`search_docs\` with framework="${result.framework}" to get framework-specific results.`
          : '';

      // The docs this server answers from match its own release; say so when
      // the project is on a different minor, where APIs may differ.
      const projectMinor = majorMinor(result.version);
      const docsMinor = majorMinor(version);
      const versionNote =
        projectMinor && docsMinor && projectMinor !== docsMinor
          ? `\nNote: these docs are for OGrid ${version} (ogrid-mcp); the project uses ${result.version}. APIs may differ between versions.`
          : '';
      const versionLine = result.installed
        ? `Version:   ${result.version} (installed; declared ${result.declared})`
        : `Version:   ${result.version} (declared; not installed under node_modules)`;

      return {
        content: [
          {
            type: 'text' as const,
            text: [
              `✅ OGrid detected in ${result.packageJsonPath}`,
              '',
              versionLine,
              `Framework: ${result.framework}`,
              `Docs:      ogrid-mcp ${version}`,
              ...(versionNote ? [versionNote] : []),
              '',
              'Packages installed:',
              pkgList,
              frameworkTip,
            ]
              .filter((l) => l !== undefined)
              .join('\n'),
          },
        ],
      };
    },
  );

  // -------------------------------------------------------------------------
  // Resource: ogrid://quick-reference (static)
  // -------------------------------------------------------------------------
  server.resource(
    'quick-reference',
    'ogrid://quick-reference',
    { description: 'OGrid quick-reference: key props, install commands, and common patterns', mimeType: 'text/markdown' },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/markdown',
          // Source of truth: docs/api/ogrid-props.mdx + docs/api/column-def.mdx.
          // Keep this in sync when those API references change.
          text: [
            '# OGrid Quick Reference',
            '',
            '## Install',
            '```bash',
            '# React (choose one UI variant)',
            'npm install @alaarab/ogrid-react-radix',
            'npm install @alaarab/ogrid-react-fluent',
            '```',
            '',
            '## Core Props (IOGridProps)',
            '| Prop | Type | Description |',
            '|------|------|-------------|',
            '| `data` | `T[]` | Client-side row data (mutually exclusive with `dataSource`) |',
            '| `dataSource` | `IDataSource<T>` | Server-side data source (mutually exclusive with `data`) |',
            '| `columns` | `(IColumnDef<T> \\| IColumnGroupDef<T>)[]` | Column definitions (and optional groups) |',
            '| `getRowId` | `(item: T) => RowId` | **Required.** Stable unique id for each row |',
            '| `defaultPageSize` | `number \\| "all"` | Initial page size in uncontrolled mode (default 25) |',
            '| `pageSizeOptions` | `(number \\| "all")[]` | Options shown in the page-size dropdown |',
            '| `rowSelection` | `"none" \\| "single" \\| "multiple"` | Row selection mode |',
            '| `editable` | `boolean` | Enable inline cell editing globally. Needs `onCellValueChanged` |',
            '| `formulas` | `boolean` | Enable formula engine (=SUM, =IF, etc.) |',
            '| `cellReferences` | `boolean` | Excel-style A1 column headers + name box |',
            '| `workerSort` | `boolean \\| "auto"` | Web Worker sort/filter |',
            '| `columnChooser` | `boolean \\| "toolbar" \\| "sidebar" \\| "external"` | Column visibility control |',
            '| `sideBar` | `boolean \\| ISideBarDef` | Sidebar panel |',
            '| `toolbar` | `ReactNode` | Custom toolbar content |',
            '| `onSelectionChange` | `(e: IRowSelectionChangeEvent<T>) => void` | Row selection callback |',
            '| `onCellValueChanged` | `(e: ICellValueChangedEvent<T>) => void` | Cell edit callback. `e.item` is the row before the edit: store `{ ...e.item, [e.columnId]: e.newValue }` |',
            '',
            '## IColumnDef Key Fields',
            '| Field | Type | Description |',
            '|-------|------|-------------|',
            '| `columnId` | `string` | Unique column id (maps to the data key) |',
            '| `name` | `string` | Column header label |',
            '| `type` | `"text" \\| "numeric" \\| "date" \\| "boolean"` | Data type |',
            '| `filterable` | `IColumnFilterDef` | Filter config; omit to make the column not filterable |',
            '| `editable` | `boolean \\| ((item: T) => boolean)` | Enable inline editing |',
            '| `sortable` | `boolean` | Enable sorting (default true) |',
            '| `defaultWidth` | `number` | Default column width in pixels |',
            '| `pinned` | `"left" \\| "right"` | Pin column to an edge |',
            '| `defaultVisible` | `boolean` | Show column by default (false = hidden, toggle via chooser) |',
            '| `cellEditor` | `"text" \\| "select" \\| "checkbox" \\| "richSelect" \\| "date" \\| ComponentType` | Cell editor |',
            '| `valueGetter` | `(item: T) => unknown` | Custom value extractor |',
            '| `renderCell` | `(item: T) => ReactNode` | Custom cell renderer |',
            '',
            '## Common Patterns',
            '',
            '### Client-side data',
            '```tsx',
            'import { OGrid } from "@alaarab/ogrid-react-radix";',
            'const columns = [',
            '  { columnId: "name", name: "Name", type: "text", filterable: { type: "text" } },',
            '  { columnId: "age",  name: "Age",  type: "numeric", sortable: true },',
            '];',
            '<OGrid data={rows} columns={columns} getRowId={(r) => r.id} defaultPageSize={50} />',
            '```',
            '',
            '### Server-side data',
            '```tsx',
            'const dataSource = {',
            '  fetchPage: async ({ page, pageSize, sort, filters, signal }) => {',
            // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional — this is documentation example code emitted as text; the ${} placeholders belong to the sample snippet
            '    const res = await fetch(`/api/data?page=${page}&size=${pageSize}`, { signal });',
            '    const json = await res.json();',
            '    return { items: json.data, totalCount: json.total };',
            '  },',
            '};',
            '<OGrid dataSource={dataSource} columns={columns} getRowId={(r) => r.id} defaultPageSize={50} />',
            '```',
            '',
            '### Formula support',
            '```tsx',
            '<OGrid data={rows} columns={columns} getRowId={(r) => r.id} formulas cellReferences />',
            '// Users can type =SUM(A1:C3), =IF(A1>0,"yes","no"), etc.',
            '```',
          ].join('\n'),
        },
      ],
    }),
  );

  // -------------------------------------------------------------------------
  // Resource: ogrid://migration-guide (static)
  // -------------------------------------------------------------------------
  server.resource(
    'migration-guide',
    'ogrid://migration-guide',
    { description: 'Full migration guide from AG Grid to OGrid with side-by-side API mapping', mimeType: 'text/markdown' },
    async (uri) => {
      const entry = index.getByPath('guides/migration-from-ag-grid');

      const text = entry
        ? `# ${entry.title}\n> ${entry.description}\n\n${entry.markdown}`
        : '# Migration from AG Grid\n\nMigration guide not found in docs index. Use `search_docs` with query "migration" to find available migration content.';

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text,
          },
        ],
      };
    },
  );

  // -------------------------------------------------------------------------
  // Prompt: migrate-from-ag-grid
  // -------------------------------------------------------------------------
  server.prompt(
    'migrate-from-ag-grid',
    'Step-by-step guide to migrate from AG Grid to OGrid',
    async () => {
      const entry = index.getByPath('guides/migration-from-ag-grid');

      const guideContent = entry
        ? entry.markdown
        : 'Migration guide not found. Please use `search_docs` with query "migration" to find available content.';

      return {
        messages: [
          {
            role: 'user' as const,
            content: {
              type: 'text' as const,
              text: [
                'I want to migrate my project from AG Grid to OGrid. Use the following migration guide to help me step by step.',
                '',
                '---',
                '',
                guideContent,
                '',
                '---',
                '',
                'Please analyze my current AG Grid usage and provide specific migration steps. For each AG Grid API, prop, or pattern I use, show me the OGrid equivalent with a code example.',
              ].join('\n'),
            },
          },
        ],
      };
    },
  );

  // -------------------------------------------------------------------------
  // Resource template: ogrid://docs/{path}  -  any doc page by path
  // -------------------------------------------------------------------------
  server.resource(
    'doc-page',
    new ResourceTemplate('ogrid://docs/{+path}', {
      list: async () => ({
        resources: index.entries.map((entry) => ({
          uri: `ogrid://docs/${toResourcePath(entry.path)}`,
          name: entry.title,
          description: entry.description,
          mimeType: 'text/markdown',
        })),
      }),
    }),
    { description: 'OGrid documentation page. Use path like "features/filtering" or "api/column-def".', mimeType: 'text/markdown' },
    async (uri, { path }) => {
      const entry = index.getByPath(path as string);

      if (!entry) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: 'text/markdown',
              text: `# Not Found\n\nNo documentation found at path: "${path}"\n\nUse \`list_docs\` tool or \`resources/list\` to see available paths.`,
            },
          ],
        };
      }

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: [
              `# ${entry.title}`,
              `> ${entry.description}`,
              '',
              entry.markdown,
            ].join('\n'),
          },
        ],
      };
    },
  );

  // -------------------------------------------------------------------------
  // Bridge tools (only registered when a BridgeStore is provided)
  // -------------------------------------------------------------------------

  if (bridge) {
    // -----------------------------------------------------------------------
    // Tool: list_grids
    // -----------------------------------------------------------------------
    server.tool(
      'list_grids',
      'List OGrid instances currently connected to the live testing bridge. Returns grid IDs, row counts, page info, and last-seen timestamps.',
      {},
      async () => {
        const grids = bridge.listGrids();
        if (grids.length === 0) {
          return {
            content: [
              {
                type: 'text' as const,
                text: [
                  'No OGrid instances connected.',
                  '',
                  'To connect your app, add the bridge client:',
                  '```js',
                  "import { connectGridToBridge } from '@alaarab/ogrid-mcp/bridge-client';",
                  "const bridge = connectGridToBridge({ gridId: 'my-grid', api: apiRef.current, getRowId: (row) => row.id });",
                  '```',
                  '',
                  'Then start the MCP server with bridge enabled:',
                  '  OGRID_BRIDGE_PORT=7890 npx @alaarab/ogrid-mcp',
                  '   -  or  - ',
                  '  npx @alaarab/ogrid-mcp --bridge',
                ].join('\n'),
              },
            ],
          };
        }

        const formatted = grids
          .map((g) => {
            const age = Math.round((Date.now() - g.lastSeen) / 1000);
            return [
              `**${g.gridId}**`,
              `  Rows: ${g.rowCount} displayed / ${g.totalCount} total`,
              `  Page: ${g.page} / ${g.pageCount} (${g.pageSize} per page)`,
              `  Columns: ${g.columns.map((c) => c.columnId).join(', ')}`,
              `  Active filters: ${Object.keys(g.filterModel).length}`,
              `  Last seen: ${age}s ago`,
            ].join('\n');
          })
          .join('\n\n');

        return {
          content: [
            {
              type: 'text' as const,
              text: `${grids.length} connected grid(s):\n\n${formatted}`,
            },
          ],
        };
      },
    );

    // -----------------------------------------------------------------------
    // Tool: get_grid_state
    // -----------------------------------------------------------------------
    server.tool(
      'get_grid_state',
      'Get the current state of a connected OGrid instance: displayed rows, columns, sort, filters, pagination, and selection.',
      {
        gridId: z.string().describe('Grid ID as registered by connectGridToBridge()'),
        includeData: z
          .boolean()
          .optional()
          .describe('Whether to include the full row data (default: false  -  shows only summary)'),
        maxRows: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('Max rows to include when includeData=true (default: 20)'),
      },
      async ({ gridId, includeData, maxRows }) => {
        const state = bridge.getState(gridId);
        if (!state) {
          const available = bridge.listGrids().map((g) => g.gridId);
          return {
            content: [
              {
                type: 'text' as const,
                text:
                  available.length > 0
                    ? `Grid "${gridId}" not found. Available grids: ${available.join(', ')}`
                    : `Grid "${gridId}" not found. No grids are currently connected.`,
              },
            ],
          };
        }

        const age = Math.round((Date.now() - state.lastSeen) / 1000);
        const colNames = state.columns
          .map((c) => `${c.columnId}${c.type ? ` (${c.type})` : ''}`)
          .join(', ');
        const sortDesc =
          state.sortModel.length > 0
            ? state.sortModel.map((s) => `${s.columnId} ${s.direction}`).join(', ')
            : 'none';
        const filterDesc =
          Object.keys(state.filterModel).length > 0
            ? JSON.stringify(state.filterModel)
            : 'none';

        const sections: string[] = [
          `# Grid: ${gridId}`,
          `Last seen: ${age}s ago`,
          '',
          `## Pagination`,
          `Page ${state.page} of ${state.pageCount} | ${state.rowCount} rows displayed | ${state.totalCount} total`,
          `Page size: ${state.pageSize}`,
          '',
          `## Columns (${state.columns.length})`,
          colNames,
          '',
          `## Sort`,
          sortDesc,
          '',
          `## Filters`,
          filterDesc,
          '',
          `## Selection`,
          state.selectedRowIds.length > 0
            ? `${state.selectedRowIds.length} row(s) selected: ids [${state.selectedRowIds.slice(0, 10).join(', ')}${state.selectedRowIds.length > 10 ? ', ...' : ''}]`
            : state.selectedRowIndices.length > 0
              ? `${state.selectedRowIndices.length} row(s) selected: indices [${state.selectedRowIndices.slice(0, 10).join(', ')}${state.selectedRowIndices.length > 10 ? ', ...' : ''}]`
              : 'None',
        ];

        if (includeData) {
          const wanted = state.data.slice(0, maxRows ?? 20);
          const rows: string[] = [];
          let size = 0;
          for (const row of wanted) {
            const json = JSON.stringify(row, null, 2);
            size += json.length + (state.rowIds ? JSON.stringify(state.rowIds[rows.length]).length + 1 : 0);
            if (size > MAX_DATA_CHARS) break;
            rows.push(json);
          }
          sections.push('', `## Data (first ${rows.length} of ${state.rowCount} rows)`);
          sections.push('```json', `[${rows.join(',\n')}]`, '```');
          if (state.rowIds) sections.push(`Row IDs in order: ${JSON.stringify(state.rowIds.slice(0, rows.length))}`);
          const left = state.rowCount - rows.length;
          if (left > 0) {
            const why = rows.length < wanted.length
              ? `The rows are large, so the answer stops at ${MAX_DATA_CHARS.toLocaleString('en-US')} characters`
              : rows.length < state.data.length
                ? 'Increase maxRows (up to 200) to see more'
                : 'The app sends no more rows than these; filter or sort the grid to see others';
            sections.push(`\n_${left} more rows not shown. ${why}._`);
          }
        }

        return {
          content: [{ type: 'text' as const, text: sections.join('\n') }],
        };
      },
    );

    // -----------------------------------------------------------------------
    // Tool: send_grid_command
    // -----------------------------------------------------------------------
    server.tool(
      'send_grid_command',
      [
        'Send a command to a connected OGrid instance and wait for the result.',
        '',
        'Command types:',
        '  update_cell    -  { rowIndex: number, expectedRowId?: string | number, columnId: string, value: unknown }',
        '    Count from 0. Pass the matching row ID from get_grid_state as expectedRowId when available.',
        '  set_filter     -  { columnId: string, value: string | string[] }',
        '  clear_filters  -  {}',
        '  set_sort       -  { sortModel: [{ columnId, direction: "asc"|"desc" }] }  (first level is the primary sort; [] removes the sort)',
        '  go_to_page     -  { page: number }',
      ].join('\n'),
      {
        gridId: z.string().describe('Grid ID as registered by connectGridToBridge()'),
        type: z
          .enum(['update_cell', 'set_filter', 'clear_filters', 'set_sort', 'go_to_page'])
          .describe('Command type'),
        payload: z
          .record(z.string(), z.unknown())
          .describe('Command-specific payload (see tool description for fields per type)'),
        timeoutMs: z
          .number()
          .int()
          .min(100)
          .max(30000)
          .optional()
          .describe('How long to wait for the app to execute the command (default: 5000ms)'),
      },
      async ({ gridId, type, payload, timeoutMs }) => {
        const state = bridge.getState(gridId);
        if (!state) {
          const available = bridge.listGrids().map((g) => g.gridId);
          return {
            content: [
              {
                type: 'text' as const,
                text:
                  available.length > 0
                    ? `Grid "${gridId}" not found. Available: ${available.join(', ')}`
                    : `Grid "${gridId}" not found. No grids are currently connected.`,
              },
            ],
          };
        }

        const parsed = COMMAND_PAYLOADS[type].safeParse(payload);
        if (!parsed.success) {
          return {
            content: [
              {
                type: 'text' as const,
                text: `Invalid payload for ${type}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`).join('; ')}`,
              },
            ],
            isError: true,
          };
        }

        const cmd = bridge.enqueueCommand(gridId, type, parsed.data);
        if (!cmd) {
          if (type === 'update_cell' && state.rowIds) {
            const index = parsed.data.rowIndex as number;
            const message = index >= state.rowCount ? `The grid has no row ${index}.`
              : `Row ${index} is outside the sample. Filter or sort the grid and read it again.`;
            return { content: [{ type: 'text' as const, text: message }], isError: true };
          }
          return {
            content: [{ type: 'text' as const, text: `Failed to enqueue command for grid "${gridId}".` }],
          };
        }

        try {
          const result = await bridge.waitForResult(cmd.id, timeoutMs ?? 5000);
          if (result.status === 'error') {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `Command failed: ${result.error ?? 'unknown error'}\n\nCommand: ${JSON.stringify({ type, payload }, null, 2)}`,
                },
              ],
              isError: true,
            };
          }
          return {
            content: [
              {
                type: 'text' as const,
                text: [
                  `✅ Command executed successfully`,
                  '',
                  `Type: ${type}`,
                  `Payload: ${JSON.stringify(payload)}`,
                  `Result: ${JSON.stringify(result.result)}`,
                  '',
                  `Call get_grid_state to see the updated grid state.`,
                ].join('\n'),
              },
            ],
          };
        } catch {
          return {
            content: [
              {
                type: 'text' as const,
                text: [
                  `⏱️ Command timed out after ${timeoutMs ?? 5000}ms.`,
                  '',
                  'The OGrid app may not be polling for commands. Check that:',
                  '1. connectGridToBridge() is active in your app',
                  '2. The pollIntervalMs is not too large (default: 500ms)',
                  `3. The grid ID matches: "${gridId}"`,
                ].join('\n'),
              },
            ],
          };
        }
      },
    );
  }

  return server;
}
