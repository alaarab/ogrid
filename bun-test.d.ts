/** Types of the parts of `bun:test` the tests use. bun-test.setup.ts makes the Jest globals available. */
declare module 'bun:test' {
  export const test: jest.It;
  export const it: jest.It;
  export const describe: jest.Describe;
  /** The message of a failure can start with a text. */
  export const expect: jest.Expect & (<T>(actual: T, message?: string) => jest.JestMatchers<T>);
  export const beforeEach: jest.Lifecycle;
  export const afterEach: jest.Lifecycle;
  export const beforeAll: jest.Lifecycle;
  export const afterAll: jest.Lifecycle;
  export const jest: typeof globalThis.jest;
  export const spyOn: typeof globalThis.jest.spyOn;
  export const mock: typeof globalThis.jest.fn & {
    module(id: string, factory: () => unknown): void | Promise<void>;
  };
}
