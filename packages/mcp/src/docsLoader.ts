import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname, sep } from 'node:path';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CodeBlock {
  language: string;
  code: string;
  framework?: string;
}

export interface DocEntry {
  path: string;
  title: string;
  description: string;
  category: string;
  /** Prose only, for searching and excerpts. */
  content: string;
  /** The page as written, code samples included, without its frontmatter and MDX imports. */
  markdown: string;
  codeBlocks: CodeBlock[];
}

export interface DocsIndex {
  entries: DocEntry[];
  /** Best matches first. `category` limits the search to one category. */
  search(query: string, limit?: number, category?: string): DocEntry[];
  /** Find a page by the path it is stored under, or by its link in the docs. */
  getByPath(path: string): DocEntry | undefined;
  getByCategory(category: string): DocEntry[];
  getCodeExamples(
    query: string,
    framework?: string,
  ): Array<{ entry: DocEntry; block: CodeBlock }>;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Recursively collect all .mdx / .md files under `dir`. */
function collectFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else if (
      entry.isFile() &&
      (extname(entry.name) === '.mdx' || extname(entry.name) === '.md')
    ) {
      results.push(full);
    }
  }
  return results;
}

/**
 * Normalize an OS path to forward slashes. Doc paths double as lookup keys,
 * categories and resource URIs, so on Windows `features\filtering.mdx` must
 * become `features/filtering.mdx`.
 */
export function toPosixPath(osPath: string, separator: string = sep): string {
  return osPath.split(separator).join('/');
}

/** Derive the doc category from the first path segment (e.g. "features"). */
function deriveCategory(relPath: string): string {
  const first = relPath.split('/')[0];
  return first ?? 'uncategorized';
}

// ---------------------------------------------------------------------------
// Frontmatter parsing
// ---------------------------------------------------------------------------

interface Frontmatter {
  title: string;
  description: string;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

function parseFrontmatter(raw: string): Frontmatter {
  const match = FRONTMATTER_RE.exec(raw);
  if (!match) return { title: '', description: '' };
  const block = match[1] ?? '';
  let title = '';
  let description = '';
  for (const line of block.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('title:')) {
      title = trimmed.slice('title:'.length).trim().replace(/^['"]|['"]$/g, '');
    } else if (trimmed.startsWith('description:')) {
      description = trimmed
        .slice('description:'.length)
        .trim()
        .replace(/^['"]|['"]$/g, '');
    }
  }
  return { title, description };
}

// ---------------------------------------------------------------------------
// Code block extraction
// ---------------------------------------------------------------------------

/** A fenced block. The rest of the opening line can hold a title or highlighted lines (`tsx title="App.tsx"`). */
const CODE_BLOCK_RE = /^[ \t]*```(\w*)[^\n]*\n([\s\S]*?)^[ \t]*```/gm;

/**
 * Detect framework from the code block language, its content, or the
 * surrounding heading / TabItem context.
 */
function detectFramework(
  language: string,
  code: string,
  surroundingContext: string,
): string | undefined {
  // Explicit language hints
  if (language === 'tsx' || language === 'jsx') return 'react';

  // Check surrounding TabItem context (most reliable for MDX docs)
  const ctxLower = surroundingContext.toLowerCase();
  if (ctxLower.includes('value="react"') || ctxLower.includes('label="react"'))
    return 'react';

  // Content heuristics
  if (code.includes('ogrid-react') || code.includes('from \'react\''))
    return 'react';

  return undefined;
}

/**
 * Extract all fenced code blocks from raw MDX content, with framework
 * detection based on surrounding context.
 */
function extractCodeBlocks(raw: string): CodeBlock[] {
  const blocks: CodeBlock[] = [];
  let match: RegExpExecArray | null;

  // Reset lastIndex for safety
  CODE_BLOCK_RE.lastIndex = 0;
  while ((match = CODE_BLOCK_RE.exec(raw)) !== null) {
    const language = match[1] || 'text';
    const code = (match[2] ?? '').trim();

    // Grab ~300 chars before the code block for TabItem / heading context
    const precedingStart = Math.max(0, match.index - 300);
    const surroundingContext = raw.slice(precedingStart, match.index);

    const framework = detectFramework(language, code, surroundingContext);
    blocks.push({ language, code, framework });
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// Content cleaning (strip MDX-specific syntax for readable text)
// ---------------------------------------------------------------------------

function pageMarkdown(raw: string): string {
  // Only the imports MDX needs: those inside code samples are part of the sample.
  return raw.replace(FRONTMATTER_RE, '')
    .split(/(^```[\s\S]*?^```)/m)
    .map((part) => part.startsWith('```') ? part : part.replace(/^import\s+.*?;?[ \t]*$\n?/gm, ''))
    .join('')
    .trim();
}

function stripMdxContent(raw: string): string {
  let text = raw;

  // Remove frontmatter
  text = text.replace(FRONTMATTER_RE, '');

  // Remove import statements
  text = text.replace(/^import\s+.*?;\s*$/gm, '');

  // Remove fenced code blocks (they are indexed separately)
  text = text.replace(CODE_BLOCK_RE, '');

  // Strip JSX and HTML tags (<FilteringDemo />, <TabItem value="react">, <br />) but keep the
  // text inside them, and tags quoted as inline code.
  text = text.replace(/`[^`\n]*`|<\/?[A-Za-z][\w.-]*(?:\s[^>]*)?\/?>/g, (match) => (match.startsWith('`') ? match : ''));

  // Strip admonition wrappers (:::tip, :::note, :::warning, etc.) but keep text
  text = text.replace(/^:::\w+.*$/gm, '');
  text = text.replace(/^:::$/gm, '');

  // Collapse multiple blank lines
  text = text.replace(/\n{3,}/g, '\n\n');

  return text.trim();
}

// ---------------------------------------------------------------------------
// Parsing a single file
// ---------------------------------------------------------------------------

function parseDocFile(filePath: string, docsDir: string): DocEntry {
  const raw = readFileSync(filePath, 'utf-8');
  const relPath = toPosixPath(relative(docsDir, filePath));
  const { title, description } = parseFrontmatter(raw);
  const category = deriveCategory(relPath);
  const content = stripMdxContent(raw);
  const codeBlocks = extractCodeBlocks(raw);

  return {
    path: relPath,
    title: title || relPath,
    description: description || '',
    category,
    content,
    markdown: pageMarkdown(raw),
    codeBlocks,
  };
}

// ---------------------------------------------------------------------------
// Search scoring
// ---------------------------------------------------------------------------

/** Words that say nothing about the page a question is after. */
const STOP_WORDS = new Set(
  ('a about am an and any are as at be between by can could difference do does each for from get give has have help '
    + 'how i if in into is it its make me my need of on or our please set show should so some tell than that the their '
    + 'them then there these they this those to up us use used using want was way we were what when where which who why '
    + 'will with would you your').split(' '),
);

const WORD_RE = /[a-z0-9]+/g;

const SUFFIXES = ['ization', 'izing', 'ized', 'ize', 'ation', 'ating', 'ated', 'ate', 'ing', 'ion', 'ed', 'e'];

/** Reduces a word to a stem, so "pin", "pinned" and "pinning" match each other. */
function stem(word: string): string {
  let out = word.length > 3 ? word.replace(/ies$/, 'y').replace(/([^s])s$/, '$1') : word;
  for (const suffix of SUFFIXES) {
    if (out.endsWith(suffix) && out.length - suffix.length >= 3) {
      out = out.slice(0, -suffix.length).replace(/([bdgmnprt])\1$/, '$1');
      break;
    }
  }
  return out;
}

/** The stems of a text's words, stop words and single letters left out. */
function stems(text: string): string[] {
  const out: string[] = [];
  for (const [word] of text.toLowerCase().matchAll(WORD_RE)) {
    if (word.length > 1 && !STOP_WORDS.has(word)) out.push(stem(word));
  }
  return out;
}

/** The query as a phrase that starts at the start of a word, or null for a query without letters or digits. */
function phraseRegExp(query: string): RegExp | null {
  const phrase = query.trim().toLowerCase().replace(/[?!.]+$/, '');
  if (!/[a-z0-9]/.test(phrase)) return null;
  return new RegExp(`(?<![a-z0-9])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}`, 'i');
}

interface Query {
  phrase: RegExp | null;
  terms: Array<{ stem: string; weight: number }>;
}

/** Word counts of one page. */
interface EntryWords {
  title: Set<string>;
  description: Set<string>;
  headings: Set<string>;
  content: Map<string, number>;
  code: Set<string>;
}

function countWords(entry: DocEntry): EntryWords {
  const content = new Map<string, number>();
  for (const word of stems(entry.content)) content.set(word, (content.get(word) ?? 0) + 1);
  return {
    title: new Set(stems(entry.title)),
    description: new Set(stems(entry.description)),
    headings: new Set(stems((entry.content.match(/^#{1,6} .*$/gm) ?? []).join('\n'))),
    content,
    code: new Set(entry.codeBlocks.flatMap((block) => stems(block.code))),
  };
}

/** How relevant a page is to a query. 0 when no word of the query is on it. */
function scoreEntry(entry: DocEntry, words: EntryWords, query: Query): number {
  let score = 0;
  let matched = 0;
  for (const { stem: term, weight } of query.terms) {
    const count = words.content.get(term) ?? 0;
    let termScore = Math.min(count, 5);
    if (words.title.has(term)) termScore += 20;
    if (words.description.has(term)) termScore += 8;
    if (words.headings.has(term)) termScore += 6;
    if (termScore === 0 && words.code.has(term)) termScore = 1;
    if (termScore === 0) continue;
    matched++;
    score += termScore * weight;
  }
  // A page that has every word of the question beats one that has the same word many times.
  if (matched > 0) score *= matched / query.terms.length;

  if (query.phrase) {
    if (query.phrase.test(entry.title)) score += 100;
    if (query.phrase.test(entry.description)) score += 50;
    if (query.phrase.test(entry.content)) score += 10;
  }

  // Features and getting-started are often more relevant. Never enough to list a page that didn't match.
  if (score > 0 && entry.category === 'features') score += 3;
  if (score > 0 && entry.category === 'getting-started') score += 2;
  return score;
}

/** Score for code example search: the page's title and description, and the code itself. */
function scoreCodeBlock(entry: DocEntry, block: CodeBlock, query: Query): number {
  let score = 0;
  let matched = 0;
  const title = new Set(stems(entry.title));
  const description = new Set(stems(entry.description));
  const code = new Set(stems(block.code));
  for (const { stem: term, weight } of query.terms) {
    const termScore = (title.has(term) ? 12 : 0) + (description.has(term) ? 6 : 0) + (code.has(term) ? 8 : 0);
    if (termScore === 0) continue;
    matched++;
    score += termScore * weight;
  }
  if (matched > 0) score *= matched / query.terms.length;
  if (query.phrase) {
    if (query.phrase.test(entry.title)) score += 50;
    if (query.phrase.test(entry.description)) score += 25;
    if (query.phrase.test(block.code)) score += 30;
  }
  return score;
}

/**
 * The part of a page's prose that matches the query best, up to `maxLength`
 * characters. Starts at the page's start when nothing in the prose matches.
 */
export function excerptFor(entry: DocEntry, query: string, maxLength = 400): string {
  const text = entry.content;
  if (text.length <= maxLength) return text;
  const wanted = new Set(stems(query));
  const hits: Array<{ index: number; stem: string }> = [];
  for (const match of text.toLowerCase().matchAll(WORD_RE)) {
    const word = stem(match[0]);
    if (wanted.has(word)) hits.push({ index: match.index, stem: word });
  }
  const phraseAt = phraseRegExp(query)?.exec(text)?.index;
  let start = phraseAt ?? 0;
  let best = 0;
  if (phraseAt === undefined) {
    for (const [i, hit] of hits.entries()) {
      const found = new Set<string>();
      for (let j = i; j < hits.length && (hits[j]?.index ?? 0) < hit.index + maxLength; j++) found.add(hits[j]?.stem ?? '');
      if (found.size > best) {
        best = found.size;
        start = hit.index;
      }
    }
  }
  // Begin at the start of the line the match is on, unless that would push the match out.
  const lineStart = text.lastIndexOf('\n', start) + 1;
  if (start - lineStart < maxLength / 2) start = lineStart;
  const end = start + maxLength;
  return `${start > 0 ? '...' : ''}${text.slice(start, end).trim()}${end < text.length ? '...' : ''}`;
}

/** A doc link or path without what `getByPath` does not store: site address, leading `/docs/`, anchor, extension. */
function normalizeDocPath(path: string): string {
  return path
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/^(\.?\/)+/, '')
    .replace(/^ogrid\//, '')
    .replace(/^docs\//, '')
    .replace(/\/+$/, '')
    .replace(/\.mdx?$/, '');
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function loadDocsIndex(docsDir: string): DocsIndex {
  // Verify the directory exists
  try {
    statSync(docsDir);
  } catch {
    throw new Error(`Docs directory not found: ${docsDir}`);
  }

  const files = collectFiles(docsDir);
  const entries = files.map((f) => parseDocFile(f, docsDir));

  const pathMap = new Map<string, DocEntry>();
  for (const entry of entries) {
    pathMap.set(normalizeDocPath(entry.path), entry);
  }

  const words = new Map(entries.map((entry) => [entry, countWords(entry)] as const));

  /** The query's words, each weighted by how few pages have it ("pagination" says more than "grid"). */
  function parseQuery(query: string): Query {
    const terms = [...new Set(stems(query))].map((term) => {
      let pages = 0;
      for (const w of words.values()) if (w.content.has(term) || w.title.has(term) || w.code.has(term)) pages++;
      return { stem: term, weight: Math.log(1 + entries.length / Math.max(pages, 1)) };
    });
    return { phrase: phraseRegExp(query), terms };
  }

  return {
    entries,

    search(query: string, limit = 5, category?: string): DocEntry[] {
      const parsed = parseQuery(query);
      const scored: Array<{ entry: DocEntry; score: number }> = [];
      for (const [entry, entryWords] of words) {
        if (category && entry.category !== category) continue;
        const score = scoreEntry(entry, entryWords, parsed);
        if (score > 0) scored.push({ entry, score });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, limit).map((r) => r.entry);
    },

    getByPath(path: string): DocEntry | undefined {
      return pathMap.get(normalizeDocPath(path));
    },

    getByCategory(category: string): DocEntry[] {
      return entries.filter((e) => e.category === category);
    },

    getCodeExamples(
      query: string,
      framework?: string,
    ): Array<{ entry: DocEntry; block: CodeBlock }> {
      const parsed = parseQuery(query);
      const results: Array<{ entry: DocEntry; block: CodeBlock; score: number }> = [];
      for (const entry of entries) {
        for (const block of entry.codeBlocks) {
          if (framework && block.framework !== framework) continue;
          // Blocks without a language are diagrams and console output.
          if (block.language === 'text') continue;
          const score = scoreCodeBlock(entry, block, parsed);
          if (score > 0) results.push({ entry, block, score });
        }
      }
      results.sort((a, b) => b.score - a.score);
      return results.slice(0, 10).map(({ entry, block }) => ({ entry, block }));
    },
  };
}
