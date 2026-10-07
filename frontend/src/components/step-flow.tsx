import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react"

import { Button } from "@/components/ui/button"
import { TaskActionBar } from "@/components/task-action-bar"
import { useStepSheetClose } from "@/hooks/use-step-sheet-close"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { cn } from "@/lib/utils"

type Step = {
  title: string
  description: string
  titleAction?: ReactNode
  valid?: boolean
  hint?: string
  inlineNavigation?: boolean
}
const StepContext = createContext(0)
const NavigationContext = createContext<{
  disabled: boolean
  hint?: string
  next: () => void
} | null>(null)

/** Places the same guarded Continue action beside a task summary. */
export function StepContinue({
  children = "Continue",
  className,
}: {
  children?: ReactNode
  className?: string
}) {
  const navigation = useContext(NavigationContext)
  const hintId = useId()
  if (!navigation) return null
  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        className={className}
        disabled={navigation.disabled}
        aria-describedby={navigation.hint ? hintId : undefined}
        onClick={navigation.next}
      >
        {children}
      </Button>
      {navigation.hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {navigation.hint}
        </p>
      ) : null}
    </div>
  )
}

/** Draft values belong to the caller so going back never clears completed work. */
export function StepFlow({
  steps,
  pending = false,
  children,
  compact = false,
  step,
  onStepChange,
  onClose,
  finalAction,
  fill = false,
}: {
  steps: Step[]
  pending?: boolean
  children: ReactNode
  compact?: boolean
  /**
   * Controlled active step. Omit to keep step state inside the flow
   * (default behavior). A controlled step requires onStepChange and
   * survives remounts of the flow, e.g. responsive sheet replacement.
   */
  step?: number
  onStepChange?: (step: number) => void
  onClose?: () => void
  finalAction?: ReactNode
  fill?: boolean
}) {
  const sheetClose = useStepSheetClose()
  const closeAction = onClose ?? sheetClose
  const [requestedStep, setRequestedStep] = useState(step ?? 0)
  const requestStep = (next: number) => {
    // Uncontrolled flows keep notifying through the effect below, exactly
    // as before; controlled flows report to the owner holding the step.
    if (step === undefined) setRequestedStep(next)
    else onStepChange?.(next)
  }
  const baseStep = step ?? requestedStep
  // Recheck prerequisites after background refreshes as well as user edits.
  const invalidPrevious = steps.findIndex(
    (entry, index) => index < baseStep && entry.valid === false
  )
  if (step === undefined && invalidPrevious >= 0)
    setRequestedStep(invalidPrevious)
  const activeStep = invalidPrevious < 0 ? baseStep : invalidPrevious
  const current = steps[activeStep]
  const heading = useRef<HTMLHeadingElement>(null)
  const previousStep = useRef(activeStep)
  const titleId = useId()
  const hintId = useId()

  useEffect(() => {
    onStepChange?.(activeStep)
  }, [activeStep, onStepChange])

  useEffect(() => {
    if (previousStep.current !== activeStep) {
      heading.current?.focus()
      heading.current?.scrollIntoView?.({ block: "nearest" })
      previousStep.current = activeStep
    }
  }, [activeStep])

  if (!current) return null

  return (
    <section
      aria-labelledby={titleId}
      className={`flex w-full min-w-0 flex-col gap-5 ${compact ? "" : "max-w-4xl"} ${fill ? "min-h-full flex-1" : ""}`}
    >
      <header className="flex items-center gap-3">
        {activeStep > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Back"
            disabled={pending}
            onClick={() => requestStep(activeStep - 1)}
            className="shrink-0"
          >
            <HugeiconsIcon
              icon={ArrowLeft01Icon}
              className="rtl:rotate-180"
              aria-hidden="true"
            />
          </Button>
        ) : null}
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <h2
            ref={heading}
            id={titleId}
            tabIndex={-1}
            className="min-w-0 font-heading text-lg font-semibold outline-none"
          >
            {current.title}
          </h2>
          {current.titleAction}
        </div>
        <div
          role="progressbar"
          aria-label="Task progress"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={activeStep + 1}
          aria-valuetext={`Step ${activeStep + 1} of ${steps.length}`}
          className="flex shrink-0 flex-col items-center gap-1.5 rounded-full border px-3 py-2"
        >
          <span aria-hidden="true" className="text-xs font-medium tabular-nums">
            {activeStep + 1} / {steps.length}
          </span>
          <span aria-hidden="true" className="flex gap-1">
            {steps.map((step, index) => (
              <span
                key={step.title}
                className={cn(
                  "h-1 w-4 rounded-full transition-colors duration-200 motion-reduce:transition-none",
                  index <= activeStep ? "bg-primary" : "bg-muted-foreground/25"
                )}
              />
            ))}
          </span>
        </div>
      </header>
      <fieldset disabled={pending} className="min-w-0">
        <StepContext.Provider value={activeStep}>
          <NavigationContext.Provider
            value={{
              disabled:
                pending ||
                current.valid === false ||
                activeStep === steps.length - 1,
              hint: current.valid === false ? current.hint : undefined,
              next: () => {
                if (
                  !pending &&
                  current.valid !== false &&
                  activeStep < steps.length - 1
                )
                  requestStep(activeStep + 1)
              },
            }}
          >
            {children}
          </NavigationContext.Provider>
        </StepContext.Provider>
      </fieldset>
      {current.valid === false && current.hint && !current.inlineNavigation ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {current.hint}
        </p>
      ) : null}
      {!current.inlineNavigation &&
      (closeAction || activeStep < steps.length - 1 || finalAction) ? (
        <TaskActionBar
          layout={closeAction ? "paired" : "single"}
          contained={Boolean(sheetClose)}
        >
          {closeAction ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={closeAction}
            >
              Close
            </Button>
          ) : null}
          {activeStep < steps.length - 1 ? (
            <Button
              type="button"
              disabled={pending || current.valid === false}
              aria-describedby={current.valid === false ? hintId : undefined}
              onClick={() => requestStep(activeStep + 1)}
            >
              Continue
            </Button>
          ) : (
            finalAction
          )}
        </TaskActionBar>
      ) : null}
    </section>
  )
}

export function StepPanel({
  step,
  children,
}: {
  step: number
  children: ReactNode
}) {
  return useContext(StepContext) === step ? (
    <div className="flex min-w-0 flex-col gap-5">{children}</div>
  ) : null
}
