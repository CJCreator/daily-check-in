// Ambient declarations for the subset of `bun:test` used by the test suites.
// Bun provides the runtime module; these signatures keep typecheck:tests independent of the
// bun-types package (a dependency change that needs approval). Callbacks and matchers are loosely typed.
declare module "bun:test" {
  type Fn = () => unknown;
  /** Any callable: a matcher argument, a mock implementation or a spy target. */
  type AnyFn = (...args: unknown[]) => unknown;

  export const describe: {
    (name: string, fn: Fn): void;
    skip: (name: string, fn: Fn) => void;
    only: (name: string, fn: Fn) => void;
    skipIf: (cond: boolean) => (name: string, fn: Fn) => void;
    each: <T>(
      cases: readonly T[],
    ) => (name: string, fn: (...args: never[]) => unknown) => void;
  };
  export const test: {
    (name: string, fn: (...args: never[]) => unknown, timeout?: number): void;
    skip: (name: string, fn?: Fn, timeout?: number) => void;
    only: (name: string, fn: Fn, timeout?: number) => void;
    todo: (name: string, fn?: Fn) => void;
    skipIf: (cond: boolean) => (name: string, fn: Fn, timeout?: number) => void;
    each: <T>(
      cases: readonly T[],
    ) => (
      name: string,
      fn: (...args: never[]) => unknown,
      timeout?: number,
    ) => void;
  };
  export const it: typeof test;

  /** One matcher such as toBe or toThrow. */
  type Matcher = AnyFn;
  /** The object returned by expect(value). Matchers are looked up by name; not, resolves and rejects modify them. */
  interface Expectation extends Matcher {
    not: Expectation;
    resolves: Expectation;
    rejects: Expectation;
    [matcher: string]: Matcher | Expectation;
  }
  /** expect(value), plus asymmetric helpers such as expect.any and expect.objectContaining. */
  interface ExpectFn {
    (actual: unknown, message?: string): Expectation;
    [helper: string]: Matcher;
  }
  export const expect: ExpectFn;

  export const beforeAll: (fn: Fn, timeout?: number) => void;
  export const afterAll: (fn: Fn, timeout?: number) => void;
  export const beforeEach: (fn: Fn, timeout?: number) => void;
  export const afterEach: (fn: Fn, timeout?: number) => void;

  /** A mock or spy: callable, records its calls and can be given a new implementation. */
  interface MockFunction extends AnyFn {
    mock: { calls: unknown[][] };
    mockImplementation(impl: AnyFn): MockFunction;
    mockRestore(): void;
  }
  export const mock: {
    (impl?: AnyFn): MockFunction;
    module: (path: string, factory: () => unknown) => void;
  };
  export const spyOn: <T extends object, K extends keyof T>(
    object: T,
    method: K,
  ) => MockFunction;
  export const jest: { fn: (impl?: AnyFn) => MockFunction };
  export const setSystemTime: (now?: Date) => void;
  export const setDefaultTimeout: (ms: number) => void;
}

// Bun adds the running file's folder to import.meta.
interface ImportMeta {
  readonly dir: string;
}
