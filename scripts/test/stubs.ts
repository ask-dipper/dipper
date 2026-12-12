import { mock, type Mock } from "bun:test";

// Put back the original descriptor, including the absence of an own property, in reverse order.
const restorations: (() => void)[] = [];

function replace(target: object, key: PropertyKey, descriptor: PropertyDescriptor): void {
  const previous = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, ...descriptor });
  restorations.push(() => {
    if (previous === undefined) {
      Reflect.deleteProperty(target, key);
    } else {
      Object.defineProperty(target, key, previous);
    }
  });
}

export function restoreStubs(): void {
  for (const restore of restorations.splice(0).reverse()) {
    restore();
  }
}

export function stubGlobal(name: string, value: unknown): void {
  replace(globalThis, name, { writable: true, value });
}

export function spyOnGetter<T extends object, K extends keyof T>(
  target: T,
  key: K,
): Mock<() => T[K]> {
  const getter = mock<() => T[K]>();
  replace(target, key, { get: getter });
  return getter;
}

/** Narrow a mock passed through an interface such as ChatApi back to its full type. */
function isMock<T extends (...args: never[]) => unknown>(fn: T): fn is T & Mock<T> {
  return "mock" in fn && "mockImplementation" in fn;
}

export function mocked<T extends (...args: never[]) => unknown>(fn: T): Mock<T> {
  if (!isMock(fn)) {
    throw new TypeError("Expected a mock function.");
  }
  return fn;
}
