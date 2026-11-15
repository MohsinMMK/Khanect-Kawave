export { cn } from "cn"

/** A plain object read from JSON: not null and not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Hands back, for each key, the first value it was given, so a value
 * rebuilt with the same key keeps one identity and memos or effects that
 * depend on it stay still.
 */
export function keepFirstByKey<T>(keyOf: (value: T) => string) {
  const seen = new Map<string, T>()
  return (value: T): T => {
    const key = keyOf(value)
    const kept = seen.get(key)
    if (kept !== undefined) return kept
    seen.set(key, value)
    return value
  }
}

/**
 * The ids of the columns marked `serverFilter`, as one key: a register's
 * per-view columns differ only there (`serverRuleColumns`).
 */
export function servedColumnsKey(
  columns: readonly { id: string; serverFilter?: boolean }[]
) {
  return columns
    .filter((column) => column.serverFilter)
    .map((column) => column.id)
    .join(",")
}
