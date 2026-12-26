/**
 * Formula system type definitions.
 */

// --- Cell Addressing ---

/** A parsed cell address. Row and column are 0-based internally. */
export interface ICellAddress {
  col: number;
  row: number;
  absCol: boolean;
  absRow: boolean;
  /** Sheet name for cross-sheet references. Undefined = current sheet. */
  sheet?: string;
}

/** A rectangular range of cells. */
export interface ICellRange {
  start: ICellAddress;
  end: ICellAddress;
}

/** String key for a cell: "col,row" for internal Map storage. */
export type CellKey = string;

// --- Formula Errors ---

export type FormulaErrorType =
  | '#REF!'
  | '#DIV/0!'
  | '#VALUE!'
  | '#NAME?'
  | '#CIRC!'
  | '#ERROR!'
  | '#N/A'
  | '#NUM!'
  | '#SPILL!'
  | '#CALC!'
  | '#NULL!';

export class FormulaError {
  constructor(
    public readonly type: FormulaErrorType,
    public readonly message?: string
  ) {}
  toString(): string {
    return this.type;
  }
}

// --- Tokens ---

export type TokenType =
  | 'ERROR_LITERAL'
  | 'NUMBER'
  | 'STRING'
  | 'BOOLEAN'
  | 'CELL_REF'
  | 'FUNCTION'
  | 'IDENTIFIER'
  | 'SHEET_REF'
  | 'LPAREN'
  | 'RPAREN'
  | 'COMMA'
  | 'COLON'
  | 'SEMICOLON'
  | 'LBRACE'
  | 'RBRACE'
  /** Whole columns or rows: `A:C`, `$2:$5`. */
  | 'WHOLE_REF'
  /** Part of a table: `Sales[Amount]`, `[@Price]`. */
  | 'TABLE_REF'
  | 'PLUS'
  | 'MINUS'
  | 'MULTIPLY'
  | 'DIVIDE'
  | 'POWER'
  | 'PERCENT'
  | 'AMPERSAND'
  | 'GT'
  | 'LT'
  | 'GTE'
  | 'LTE'
  | 'EQ'
  | 'NEQ'
  | 'AT'
  | 'HASH'
  | 'EOF';

export interface Token {
  type: TokenType;
  value: string;
  position: number;
}

// --- AST Nodes ---

export type ASTNode =
  | NumberLiteral
  | StringLiteral
  | BooleanLiteral
  | CellRefNode
  | RangeNode
  | AreasNode
  | FunctionCallNode
  | BinaryOpNode
  | UnaryOpNode
  | ErrorNode
  | NameNode
  | SpillRefNode
  | ValueNode;

export interface ValueNode {
  kind: 'value';
  value: unknown;
}

export interface SpillRefNode {
  kind: 'spillRef';
  address: ICellAddress;
}

/** Successful spill, including its formula anchor (0-based sheet coordinates). */
export interface ISpillRange {
  anchorCol: number;
  anchorRow: number;
  endCol: number;
  endRow: number;
  /** Left out for the grid's own cells. */
  sheet?: string;
}

export interface NumberLiteral {
  kind: 'number';
  value: number;
}

export interface StringLiteral {
  kind: 'string';
  value: string;
}

export interface BooleanLiteral {
  kind: 'boolean';
  value: boolean;
}

export interface CellRefNode {
  kind: 'cellRef';
  address: ICellAddress;
  raw: string;
}

export interface RangeNode {
  kind: 'range';
  start: ICellAddress;
  end: ICellAddress;
  raw: string;
}

/** Several references as one: `(A1:A3,C1)` or `Jan:Dec!A1`. */
export interface AreasNode {
  kind: 'areas';
  areas: ASTNode[];
}

/** Also a reference that only a calculation can tell: `A1:INDEX(..)` is `:` with two arguments, and what two ranges share is a space. */
export interface FunctionCallNode {
  kind: 'functionCall';
  name: string;
  args: ASTNode[];
}

export type BinaryOp =
  | '+' | '-' | '*' | '/' | '^' | '%' | '&'
  | '>' | '<' | '>=' | '<=' | '=' | '<>';

export interface BinaryOpNode {
  kind: 'binaryOp';
  op: BinaryOp;
  left: ASTNode;
  right: ASTNode;
}

export interface UnaryOpNode {
  kind: 'unaryOp';
  op: '+' | '-' | '@';
  operand: ASTNode;
}

export interface ErrorNode {
  kind: 'error';
  error: FormulaError;
}

/** A name bound by LET (uppercased). Only produced inside a LET call. */
export interface NameNode {
  kind: 'name';
  name: string;
}

// --- Function Registry ---

/** Candidate values used without changing the live formula engine. */
export interface IDetachedEvaluationOptions {
  /** The sheet that formulas, anchors and changes are on, in an engine that holds the formulas of several. */
  home?: string;
  /** What the grid's own cells go by in references, in an engine that holds their formulas only. */
  sheet?: string;
  proposed?: { col: number; row: number; value: unknown };
  changes?: readonly { col: number; row: number; value: unknown }[];
  preserveArrays?: boolean;
}

/** Context passed to formula functions during evaluation. */
export interface IFormulaContext {
  getCellValue(address: ICellAddress, fresh?: boolean): unknown;
  getRangeValues(range: ICellRange): unknown[][];
  /** Preserve blank rows/columns for an array expression; aggregations may clip reads. */
  getArrayRangeValues?(range: ICellRange): unknown[][];
  now(): Date;
  /** Resolve the array owned by a spill anchor, or #REF! when it has no spill. */
  getSpillValues?(address: ICellAddress): unknown;
  /** Resolve a spill anchor to a sheet-qualified range, preserving reference geometry. */
  getSpillRange?(address: ICellAddress): ICellRange | FormulaError;
  /** Parse reference text (`A1`, `Sheet2!A1:B9`, a named range), or undefined when it isn't a reference. */
  parseReference?(text: string, currentCell?: ICellAddress): ASTNode | undefined;
  /** The reference a function answers with, or the node itself. Supplied by the evaluator. */
  resolve?(node: ASTNode, context: IFormulaContext): ASTNode;
  /** Address of the formula being evaluated, when supplied by the engine. */
  currentCell?: ICellAddress;
  /** Optional shared work budget for built-in functions. */
  consumeWork?(steps: number): void;
  /** Maximum size of a generated array; supplied by the evaluator. */
  maxArrayCells?: number;
  /** Optional: return the formula string for a cell, or undefined if not a formula cell. */
  getCellFormula?(address: ICellAddress): string | undefined;
  /** Optional: whether a row is hidden (SUBTOTAL 101-111 skip hidden rows). `sheet` names another sheet. */
  isRowHidden?(row: number, sheet?: string): boolean;
  /** Optional: whether a filter hides a row. */
  isRowFiltered?(row: number, sheet?: string): boolean;
}

export type FormulaFunctionCategory =
  | 'Math'
  | 'Logical'
  | 'Lookup'
  | 'Text'
  | 'Date'
  | 'Statistical'
  | 'Information'
  | 'Financial'
  | 'Engineering'
  | 'Database'
  | 'Custom';

/** A registered formula function. */
export interface IFormulaFunction {
  minArgs: number;
  maxArgs: number;
  /** Functions receive raw AST nodes so they can handle ranges specially. */
  evaluate(args: ASTNode[], context: IFormulaContext, evaluator: IEvaluator): unknown;
  /** For a function that answers with cells (OFFSET, INDEX): a `cellRef` or `range` node, or a node that gives the value. */
  reference?(args: ASTNode[], context: IFormulaContext, evaluator: IEvaluator): ASTNode;
  /** One-line description shown by formula autocomplete (custom functions). */
  description?: string;
  /**
   * Argument list for the argument hint, in Excel notation: "value, [precision]"
   * or "number1, [number2], ...". Defaults to names derived from minArgs/maxArgs.
   */
  signature?: string;
  /**
   * Which arguments are one value: all of them, or those at these places. With
   * an array there, the function is called for each of its values, and the
   * results are an array too.
   */
  oneValue?: true | readonly number[];
  /** Group in a list of functions. Default 'Custom'. */
  category?: FormulaFunctionCategory;
}

/** The evaluator interface that functions can call back into. */
export interface IEvaluator {
  evaluate(node: ASTNode, context: IFormulaContext): unknown;
}

// --- Formula Engine API ---

/** Result of a cell change: which cells were recalculated. */
export interface IRecalcResult {
  updatedCells: Array<{
    cellKey: CellKey;
    col: number;
    row: number;
    /** Left out for the grid's own cells. */
    sheet?: string;
    oldValue: unknown;
    newValue: unknown;
  }>;
  /** Current successful spills after recalculation, for serialization. */
  spillRanges?: ISpillRange[];
}

/**
 * A recalculation plan: the topologically ordered cells to recompute, plus the
 * subset that participates in a dependency cycle and must be marked #CIRC!.
 */
export interface IRecalcPlan {
  order: CellKey[];
  cyclic: ReadonlySet<CellKey>;
}

/** A cell that changed, see `FormulaEngine.update`. */
export interface IFormulaCellChange {
  col: number;
  row: number;
  /** Left out for the grid's own cells. */
  sheet?: string;
  /** The new formula, or null when the cell has none any more. Left out when only its value changed. */
  formula?: string | null;
}

/** A formula with what it came to before, for example when a file was saved. */
export interface IKnownFormula {
  col: number;
  row: number;
  /** Left out for the grid's own cells. */
  sheet?: string;
  formula: string;
  /** Its value, or rows of values for an array. Left out when it isn't known. */
  result?: unknown;
  /** Calculate the formula all the same. Then the result only stays if the engine can't do that. */
  isStale?: boolean;
}

/** Rows or columns that came or went, see `FormulaEngine.take`. */
export interface IFormulaShift {
  /** Left out for the grid's own cells. */
  sheet?: string;
  axis: 'row' | 'col';
  /** Where the first new one is, or the first one was that is gone. */
  index: number;
  /** How many came in. Negative when they were deleted. */
  count: number;
}

/**
 * Per-formula resource limits. A formula that exceeds one evaluates to #VALUE!.
 * The defaults suit large grids; lower them for untrusted imported workbooks.
 */
export interface IFormulaLimits {
  /** Cells a single formula may read from ranges, after clipping to the data. Default 5,000,000. */
  maxRangeCells?: number;
  /** Work budget for a single formula: cells read, nodes evaluated and text scanned. Default 20,000,000. */
  maxWork?: number;
}

/** Cells that formulas can name by their column, as in `Sales[Amount]`. Rows and columns count from zero. */
export interface IFormulaTable {
  name: string;
  /** Left out for the grid's own cells. */
  sheet?: string;
  /** All of its cells: the header and the totals too. */
  start: { col: number; row: number };
  end: { col: number; row: number };
  /** From left to right. */
  columns: readonly string[];
  /** Default true. */
  headerRow?: boolean;
  /** Default false. */
  totalsRow?: boolean;
}

/** Configuration for the FormulaEngine. */
export interface IFormulaEngineConfig {
  /**
   * @deprecated No longer used. Circular references are now detected exactly by
   * the dependency graph's topological sort, so no chain-length heuristic is
   * needed. Accepted for backwards compatibility and ignored.
   */
  maxChainLength?: number;
  customFunctions?: Record<string, IFormulaFunction>;
  /** Names and what they stand for: a cell or a range ("A1:B10"), or any formula ("0.21", "SUM(A:A)"). */
  namedRanges?: Record<string, string>;
  /** Tables that formulas know, or a function that is called when a formula names one. */
  tables?: readonly IFormulaTable[] | (() => readonly IFormulaTable[]);
  /**
   * Calculate formulas that depend on themselves this often, or until no value
   * changes by more than `maxChange`. Otherwise they are `#CIRC!`.
   */
  iterations?: { count: number; maxChange: number };
  /** Per-formula resource limits (range size, work budget). */
  limits?: IFormulaLimits;
  /** Whether a formula that comes to a blank cell, such as `=A1`, is 0 as in Excel. Otherwise it is blank, as in Google Sheets. */
  blankAsZero?: boolean;
  /** Whether the numbers of dates count from 1904, as in the files of old Macs. */
  date1904?: boolean;
}

/** Grid data accessor  -  bridge between FormulaEngine and the grid's data model. */
export interface IGridDataAccessor {
  /** Load formulas on sheets read by a validation rule before checking a proposed edit. */
  prepareFormulas?(): void;
  getCellValue(col: number, row: number): unknown;
  getRowCount(): number;
  getColumnCount(): number;
  /** Source occupancy independent of a cached value (e.g. an unloaded formula returning an empty string). */
  isCellOccupied?(col: number, row: number): boolean;
  /** True for every cell in a merged block, including its master. */
  isCellMerged?(col: number, row: number): boolean;
  /**
   * Size of the block of cells an old-style array formula (Ctrl+Shift+Enter in
   * Excel) was entered for. Its result fills exactly those cells: one value is
   * repeated, what doesn't fit is left out, and cells without a value show #N/A.
   */
  getFixedArray?(col: number, row: number): { rows: number; cols: number } | undefined;
  /** Successful spill at this anchor, in this accessor's sheet coordinates. */
  getSpillRange?(col: number, row: number): ISpillRange | undefined;
  /** Optional: whether a sheet row is hidden. SUBTOTAL 101-111 leave hidden rows out. */
  isRowHidden?(row: number): boolean;
  /** Optional: whether a filter hides a sheet row. All of SUBTOTAL leaves these out. */
  isRowFiltered?(row: number): boolean;
  /**
   * Optional, for formulas that a grid shows but doesn't calculate: the grid
   * tells which sheet rows its own filters hide, or that none are. The formulas
   * then have to be calculated again (`engine.onRowVisibilityChanged()`).
   */
  setRowFilter?(isFiltered: ((row: number) => boolean) | undefined): void;
  /** Set when empty text in the data is text, as in a file, and not a blank cell. */
  hasEmptyText?: boolean;
}

// --- Named Ranges ---

/** A named range definition. */
export interface INamedRange {
  name: string;
  /** Cell or range reference string, e.g. "A1" or "A1:B10". */
  ref: string;
}

// --- Formula Auditing ---

/** A single cell entry in an audit trail. */
export interface IAuditEntry {
  cellKey: CellKey;
  col: number;
  row: number;
  formula?: string;
  value: unknown;
}

/** Full audit trail for a cell: its precedents and dependents. */
export interface IAuditTrail {
  target: IAuditEntry;
  /** All cells that this cell depends on (deep, transitive). */
  precedents: IAuditEntry[];
  /** All cells that depend on this cell (deep, transitive). */
  dependents: IAuditEntry[];
}
