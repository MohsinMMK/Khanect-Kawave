/**
 * Hand validation helpers for route search params. Defaults stay out of the
 * URL, so an empty or unknown value reads as `undefined`.
 */

/** A non-blank string, otherwise undefined. */
export function optionalSearchText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined
}

/** One of `allowed`, otherwise undefined. */
export function optionalSearchChoice<T extends string>(
  value: unknown,
  allowed: readonly T[]
): T | undefined {
  return typeof value === "string" &&
    (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined
}
