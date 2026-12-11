import { HugeiconsIcon } from "@hugeicons/react"
import { Tick02Icon } from "@hugeicons/core-free-icons"
import { cn } from "cn"

export type StepBarStep = { id: string; label: string }

const circle =
  "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums"

/**
 * The steps of a task across a header band (owner decision, 11 Dec 2026):
 * a tick for each finished step, the filled number for the current one and
 * an outlined number for the rest. A finished step goes back to itself when
 * `onStep` is given. On a narrow page only the current step keeps its name
 * in sight; the others keep theirs for screen readers.
 */
export function StepBar({
  label,
  steps,
  current,
  complete = false,
  onStep,
  disabled = false,
}: {
  /** What the steps are for, read aloud. */
  label: string
  steps: readonly StepBarStep[]
  /** The current step's id. */
  current: string
  /** The task is finished: every step shows its tick. */
  complete?: boolean
  onStep?: (id: string) => void
  disabled?: boolean
}) {
  const at = steps.findIndex((step) => step.id === current)
  return (
    <nav aria-label={label} className="w-full min-w-0">
      <ol className="flex min-w-0 items-center gap-3">
        {steps.map((step, index) => {
          const finished = complete || index < at
          const isCurrent = index === at
          const content = (
            <>
              <span
                className={cn(
                  circle,
                  finished
                    ? "bg-muted text-foreground"
                    : isCurrent
                      ? "bg-primary text-primary-foreground"
                      : "border text-muted-foreground"
                )}
              >
                {finished ? (
                  <HugeiconsIcon
                    icon={Tick02Icon}
                    size={14}
                    aria-hidden="true"
                  />
                ) : (
                  index + 1
                )}
              </span>
              <span
                className={cn(
                  "text-sm font-medium whitespace-nowrap",
                  !isCurrent && "max-md:sr-only",
                  !isCurrent && !finished && "text-muted-foreground"
                )}
              >
                {step.label}
                {finished ? <span className="sr-only">, done</span> : null}
              </span>
            </>
          )
          return (
            <li
              key={step.id}
              aria-current={isCurrent ? "step" : undefined}
              className={cn(
                "flex items-center gap-3",
                // From its own width, so every line gets the same share.
                index > 0 && "flex-auto"
              )}
            >
              {index > 0 ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-px min-w-2 flex-1",
                    finished || isCurrent
                      ? "bg-muted-foreground/50"
                      : "bg-border"
                  )}
                />
              ) : null}
              {finished && !complete && onStep ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onStep(step.id)}
                  className="relative flex items-center gap-2 rounded-full outline-none after:absolute after:-inset-2.5 hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none"
                >
                  {content}
                </button>
              ) : (
                <span className="relative flex items-center gap-2">
                  {content}
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
