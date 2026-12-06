// Ambient declarations for the subset of `bun:test` used by the test suites.
// Bun provides the runtime module; these signatures keep typecheck:tests independent of the
// bun-types package (a dependency change that needs approval). Callbacks and matchers are loosely typed.
declare module "bun:test" {
  type Fn = () => unknown;
  export const describe: {
    (name: string, fn: Fn): void;
    skip: (name: string, fn: Fn) => void;
    only: (name: string, fn: Fn) => void;
    skipIf: (cond: boolean) => (name: string, fn: Fn) => void;
    each: (
      cases: readonly unknown[],
    ) => (name: string, fn: (...args: any[]) => unknown) => void;
  };
  export const test: {
    (name: string, fn: (...args: any[]) => unknown, timeout?: number): void;
    skip: (name: string, fn?: Fn, timeout?: number) => void;
    only: (name: string, fn: Fn, timeout?: number) => void;
    todo: (name: string, fn?: Fn) => void;
    skipIf: (cond: boolean) => (name: string, fn: Fn, timeout?: number) => void;
    each: (
      cases: readonly unknown[],
    ) => (
      name: string,
      fn: (...args: any[]) => unknown,
      timeout?: number,
    ) => void;
  };
  export const it: typeof test;
  export const expect: any;
  export const beforeAll: (fn: Fn, timeout?: number) => void;
  export const afterAll: (fn: Fn, timeout?: number) => void;
  export const beforeEach: (fn: Fn, timeout?: number) => void;
  export const afterEach: (fn: Fn, timeout?: number) => void;
  export const mock: any;
  export const spyOn: any;
  export const jest: any;
  export const setDefaultTimeout: (ms: number) => void;
}

// Bun adds the running file's folder to import.meta.
interface ImportMeta {
  readonly dir: string;
}
