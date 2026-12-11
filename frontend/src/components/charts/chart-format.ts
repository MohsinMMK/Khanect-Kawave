/** "09:00" for an hour of the day. */
export function hourLabel(hour: number) {
  return `${String(hour).padStart(2, "0")}:00`
}

const compact = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
})

/** A short axis or legend number with Latin digits: "86.4K", "1.2M", "950". */
export function compactNumber(value: number) {
  return compact.format(value)
}

/**
 * A round top for a value axis (1, 2, 2.5 or 5 times a power of ten) at or
 * above `value`, so four equal steps land on plain numbers.
 */
export function niceMax(value: number) {
  if (!(value > 0)) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find((factor) => factor * power >= value)
  return (step ?? 10) * power
}

/** A number from an exact decimal string, for drawing only (figures stay exact). */
export function chartNumber(value: string | number | null | undefined) {
  const number = typeof value === "number" ? value : Number(value ?? 0)
  return Number.isFinite(number) ? number : 0
}
