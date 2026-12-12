import "bun:test";

declare module "bun:test" {
  interface Matchers<T> {
    toHaveBeenCalledExactlyOnceWith(...expected: unknown[]): void;
  }
}
