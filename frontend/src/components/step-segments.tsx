import { cn } from "cn"

/**
 * A stepped dialog's progress (owner approval, 12 Dec 2026, Create agent):
 * one short bar per step, filled up to the current one, and "2/5" after
 * them. It only shows where the person is; Back and Continue move.
 */
export function StepSegments({
  label,
  count,
  current,
  text,
  className,
}: {
  /** What the steps are for, read aloud with the position. */
  label: string
  count: number
  /** The current step, from 1. */
  current: number
  /** The visible position, e.g. "2/5". */
  text: string
  className?: string
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={current}
      aria-valuetext={text}
      data-slot="step-segments"
      className={cn("flex items-center gap-3", className)}
    >
      <div className="flex flex-1 items-center gap-1">
        {Array.from({ length: count }, (_, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={cn(
              "h-1 flex-1 rounded-full transition-colors duration-(--duration-moderate) ease-(--ease-standard) motion-reduce:transition-none",
              index < current ? "bg-primary" : "bg-muted"
            )}
          />
        ))}
      </div>
      <span
        aria-hidden="true"
        className="text-xs text-muted-foreground tabular-nums"
      >
        {text}
      </span>
    </div>
  )
}
