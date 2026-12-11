import { cn } from "cn"

const WIDTH = 72
const HEIGHT = 28

/**
 * A small trend line beside a figure (DESIGN.md Charts): no axis, no
 * labels, one 1.5px line in the card's chart colour. It only hints at the
 * shape; the figure beside it carries the meaning, so it is hidden from
 * screen readers. Fewer than two points draw nothing.
 */
export function Sparkline({
  values,
  tone = "cyan",
  className,
}: {
  values: readonly number[]
  /**
   * `cyan` for a figure going the right way, `neutral` for the rest;
   * `current` takes the text colour (a register figure's muted or red).
   */
  tone?: "cyan" | "neutral" | "current"
  className?: string
}) {
  if (values.length < 2) return null
  const max = Math.max(...values)
  const min = Math.min(...values)
  const span = max - min || 1
  const path = values
    .map((value, index) => {
      const x = (index * WIDTH) / (values.length - 1)
      const y = HEIGHT - 2 - ((value - min) / span) * (HEIGHT - 4)
      return `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(" ")
  return (
    <svg
      aria-hidden="true"
      data-slot="sparkline"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className={cn("h-7 w-18 shrink-0 overflow-visible", className)}
    >
      <path
        d={path}
        fill="none"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={
          tone === "cyan"
            ? "stroke-chart-cyan"
            : tone === "neutral"
              ? "stroke-chart-neutral"
              : "stroke-current"
        }
      />
    </svg>
  )
}
