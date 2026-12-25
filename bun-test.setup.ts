/**
 * Bun test setup — runs once before any test file.
 *
 * Bootstraps a happy-dom global, registers jest-dom matchers, polyfills the
 * DOM APIs OGrid relies on (PointerEvent, ResizeObserver), wires per-test
 * cleanup for React Testing Library, and suppresses known test-noise console
 * output so failure diagnostics stay readable.
 */
// Capture Bun's native worker before happy-dom replaces browser globals.
import 'node:worker_threads';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, expect, jest, mock, spyOn } from 'bun:test';

// Expose Jest-compat globals so existing tests written against Jest API
// (jest.fn, jest.spyOn, jest.useFakeTimers, jest.clearAllMocks, etc.) keep
// working under bun:test without per-file imports.
const g = globalThis as Record<string, unknown>;
g.jest = jest;
g.mock = mock;
g.spyOn = spyOn;

if (typeof document === 'undefined') {
  GlobalRegistrator.register();
}

// Happy-dom ships a buggy Worker stub that breaks workerSortFilter fallback
// detection. Core tests assume `typeof Worker === 'undefined'` triggers the
// sync path; remove the stub so the fallback engages.
delete (globalThis as { Worker?: unknown }).Worker;

// Happy-dom 20.14 eagerly creates Animation.finished promises and rejects them
// on cancellation, even when callers only use finish/cancel events. Fluent's
// cleanup then produces unhandled AbortErrors. Use its no-Web-Animations
// fallback in DOM unit tests; Chromium coverage exercises real animations.
delete (Element.prototype as { animate?: unknown }).animate;

// jest-dom matchers (toBeInTheDocument, toHaveAttribute, etc.)
// Bun prints an element with every object it leads to: the page, the window and
// React's tree. That takes seconds each time a matcher fails, also within
// waitFor, so elements are printed as their HTML.
type Matcher = (this: unknown, ...args: unknown[]) => unknown;
const jestDomMatchers = (await import('@testing-library/jest-dom/matchers')) as unknown as Record<string, Matcher>;
const print = (value: unknown) => (value instanceof Element ? value.outerHTML : Bun.inspect(value));
const matcherUtils = {
  matcherHint: (name: string, received = 'received', expected = '') => `expect(${received})${name}(${expected})`,
  printExpected: print,
  printReceived: print,
  stringify: print,
  printWithType: (name: string, value: unknown) => `${name} has type: ${typeof value}\n${name} has value: ${print(value)}`,
  diff: (expected: unknown, received: unknown) => `- ${String(expected)}\n+ ${String(received)}`,
  EXPECTED_COLOR: String,
  RECEIVED_COLOR: String,
};
expect.extend(Object.fromEntries(Object.entries(jestDomMatchers).map(([name, matcher]) => [
  name,
  function (this: { isNot: boolean; promise: string; equals(a: unknown, b: unknown): boolean }, ...args: unknown[]) {
    const equals = (a: unknown, b: unknown) => this.equals(a, b);
    return matcher.call({ isNot: this.isNot, promise: this.promise, equals, utils: matcherUtils }, ...args);
  },
])) as any);

// React Testing Library auto-cleanup between tests (mirrors Jest's default).
// Also force-clear the happy-dom body since some tests render into the document
// without registering with RTL's container tracker.
const { cleanup } = await import('@testing-library/react');
afterEach(() => {
  cleanup();
  if (typeof document !== 'undefined') {
    document.body.innerHTML = '';
  }
});

// Grids load the formula engine when the first one with formulas is shown. Tests
// have it from the start, and results right after the render, as after
// `await loadFormulaEngine()` in an app. The time before it is there has tests of
// its own, in formulaTestFactory.tsx and formulaEngineModule.test.ts.
await (await import('./packages/react/src/hooks/formulaEngineModule')).loadFormulaEngine();

// PointerEvent polyfill — happy-dom does not provide one.
if (typeof globalThis.PointerEvent === 'undefined') {
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number;
    width: number;
    height: number;
    pressure: number;
    tangentialPressure: number;
    tiltX: number;
    tiltY: number;
    twist: number;
    pointerType: string;
    isPrimary: boolean;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 0;
      this.width = params.width ?? 1;
      this.height = params.height ?? 1;
      this.pressure = params.pressure ?? 0;
      this.tangentialPressure = params.tangentialPressure ?? 0;
      this.tiltX = params.tiltX ?? 0;
      this.tiltY = params.tiltY ?? 0;
      this.twist = params.twist ?? 0;
      this.pointerType = params.pointerType ?? '';
      this.isPrimary = params.isPrimary ?? false;
    }
  }
  (globalThis as any).PointerEvent = PointerEventPolyfill;
}

// ResizeObserver stub — used by virtualization-related code.
if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  (globalThis as any).ResizeObserver = ResizeObserverStub;
}

// Suppress noisy React DOM warnings so failures stand out.
const originalError = console.error;
console.error = (...args: unknown[]) => {
  const msg = args[0];
  if (
    typeof msg === 'string' &&
    (msg.includes('The above error occurred') ||
      msg.includes('React will try to recreate') ||
      msg.includes('React does not recognize the') ||
      msg.includes('Warning: Invalid DOM property') ||
      msg.includes('Warning: Unknown event handler') ||
      msg.includes('Warning: Function components cannot be given refs') ||
      msg.includes('Warning: Received') ||
      msg.includes('for a non-boolean attribute') ||
      msg.includes('validateDOMNesting') ||
      msg.includes('Cannot infer the option value') ||
      msg.includes('Invalid prop'))
  ) {
    return;
  }
  originalError(...args);
};
