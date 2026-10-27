import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react"

import { Button } from "@/components/ui/button"
import { TaskActionBar } from "@/components/task-action-bar"
import { useStepSheetClose } from "@/hooks/use-step-sheet-close"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { cn } from "@/lib/utils"
import { SectionTitle } from "@/components/workspace-heading"
import { AccountStep } from "@/components/account-page"

type Step = {
  title: string
  description: string
  titleAction?: ReactNode
  valid?: boolean
  hint?: string
  optional?: boolean
  /** Optional step-specific cleanup before advancing. */
  onSkip?: () => void
}
const StepContext = createContext(0)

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
  variant = "default",
  onSkip,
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
  /**
   * `setup` is the guided first-run form (onboarding), drawn by
   * `AccountStep`: Back sits above the title, the step's description shows
   * under it, Continue spans the column and the page draws progress with
   * `StepDots` instead of the header.
   */
  variant?: "default" | "setup"
  /** Called with the zero-based optional step before advancing. */
  onSkip?: (step: number) => void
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
    (entry, index) =>
      index < baseStep && !entry.optional && entry.valid === false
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
  const canContinue =
    !pending && current.valid !== false && activeStep < steps.length - 1
  // Enter in a one-line field is Continue. The last step never posts from a
  // field (scanners end every read with Enter); only its button posts.
  const continueOnEnter = (event: KeyboardEvent<HTMLFieldSetElement>) => {
    if (!enterInField(event)) return
    event.preventDefault()
    if (canContinue) requestStep(activeStep + 1)
  }
  const skip =
    current.optional && activeStep < steps.length - 1
      ? () => {
          if (pending) return
          current.onSkip?.()
          onSkip?.(activeStep)
          requestStep(activeStep + 1)
        }
      : undefined

  const setup = variant === "setup"
  const continueButton = (
    <Button
      type="button"
      disabled={!canContinue}
      aria-describedby={
        current.valid === false && current.hint ? hintId : undefined
      }
      onClick={() => requestStep(activeStep + 1)}
    >
      Continue
    </Button>
  )
  const backButton =
    activeStep > 0 ? (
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
    ) : null
  const hint =
    current.valid === false && current.hint ? (
      <p id={hintId} className="text-sm text-muted-foreground">
        {current.hint}
      </p>
    ) : null
  const fields = (
    <fieldset
      disabled={pending}
      className="min-w-0"
      onKeyDown={continueOnEnter}
    >
      <StepContext.Provider value={activeStep}>{children}</StepContext.Provider>
    </fieldset>
  )
  const lastStep = activeStep >= steps.length - 1

  if (setup)
    return (
      <AccountStep
        title={current.title}
        titleAction={current.titleAction}
        headingRef={heading}
        description={current.description}
        onBack={activeStep > 0 ? () => requestStep(activeStep - 1) : undefined}
        backDisabled={pending}
        action={lastStep ? finalAction : continueButton}
        secondary={
          skip ? (
            <Button
              type="button"
              variant="link"
              size="text-link"
              disabled={pending}
              onClick={skip}
            >
              Skip for now
            </Button>
          ) : undefined
        }
      >
        {fields}
        {hint}
      </AccountStep>
    )

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "flex w-full min-w-0 flex-col gap-5",
        !compact && "max-w-4xl",
        fill && "min-h-full flex-1"
      )}
    >
      <header className="flex items-center gap-3">
        {backButton}
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <SectionTitle
            ref={heading}
            id={titleId}
            tabIndex={-1}
            className="outline-none"
          >
            {current.title}
          </SectionTitle>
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
                  "h-1 w-4 rounded-full transition-colors duration-(--duration-moderate) motion-reduce:transition-none",
                  index <= activeStep ? "bg-primary" : "bg-muted-foreground/25"
                )}
              />
            ))}
          </span>
        </div>
      </header>
      {fields}
      {hint}
      {closeAction || !lastStep || finalAction ? (
        // Inside a FormSheet the bar stays contained through its context.
        <TaskActionBar layout={closeAction ? "paired" : "single"}>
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
          {!lastStep ? (
            skip ? (
              <div className="flex flex-wrap items-center justify-end gap-3">
                <Button
                  type="button"
                  variant="link"
                  size="text-link"
                  disabled={pending}
                  onClick={skip}
                >
                  Skip for now
                </Button>
                {continueButton}
              </div>
            ) : (
              continueButton
            )
          ) : (
            finalAction
          )}
        </TaskActionBar>
      ) : null}
    </section>
  )
}

const ENTER_INPUT_TYPES = new Set([
  "text",
  "email",
  "tel",
  "url",
  "search",
  "number",
  "password",
])

/**
 * A plain Enter in a one-line text field. Text areas keep their new line,
 * comboboxes and pickers keep Enter for choosing, and IME composition and
 * modified Enter (editor shortcuts) are left alone.
 */
function enterInField(event: KeyboardEvent) {
  const target = event.target
  return (
    event.key === "Enter" &&
    !event.defaultPrevented &&
    !event.nativeEvent.isComposing &&
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    target instanceof HTMLInputElement &&
    ENTER_INPUT_TYPES.has(target.type) &&
    target.getAttribute("role") !== "combobox" &&
    target.getAttribute("aria-expanded") !== "true"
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

/**
 * Progress for a `setup` StepFlow, drawn by the page under the form: one dot
 * per step, filled up to the active one, read out as “Step n of N”.
 */
export function StepDots({
  step,
  count,
  label,
}: {
  /** Zero-based active step. */
  step: number
  count: number
  label: string
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={step + 1}
      aria-valuetext={`Step ${step + 1} of ${count}`}
      className="flex items-center justify-center gap-2"
    >
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          aria-hidden="true"
          className={cn(
            "size-2 rounded-full transition-colors duration-(--duration-moderate) motion-reduce:transition-none",
            index <= step ? "bg-primary" : "bg-muted-foreground/25"
          )}
        />
      ))}
    </div>
  )
}
