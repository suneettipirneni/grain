// A source file with extra context before the API.

// The declaration output excludes the implementation.

/** @public */
export function mapped(value: string): string {
  return value.toUpperCase();
}

/** @public */
export interface ErrorExample {
  invalid: MissingMappedType;
}
