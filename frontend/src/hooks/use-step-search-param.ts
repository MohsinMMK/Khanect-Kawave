import { useCallback, useEffect } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"

function stepIndex(value: unknown, count: number): number | null {
  const number =
    typeof value === "number" ||
    (typeof value === "string" && value.trim() !== "")
      ? Number(value)
      : NaN
  return Number.isInteger(number) && number >= 1 && number <= count
    ? number - 1
    : null
}

type StepSearchOptions = {
  /**
   * Push a history entry for an in-range step change so browser Back and
   * Forward move between steps. An absent step is replaced with step 1, and
   * invalid or out-of-range values still replace. Callers that omit this keep
   * replacement navigation. Pass `"replace"` to `setStep` for a correction,
   * such as a deep link pulled back to an unmet required step.
   */
  pushHistory?: boolean
}

/** The route must retain `step` in validateSearch; other search fields are preserved. */
export function useStepSearchParam(count: number, options?: StepSearchOptions) {
  const pushHistory = options?.pushHistory ?? false
  const search: Record<string, unknown> = useSearch({ strict: false })
  const navigate = useNavigate()
  const step = stepIndex(search.step, count) ?? 0
  const setStep = useCallback(
    (next: number, mode?: "replace") => {
      const parsed = stepIndex(next + 1, count)
      const normalized = (parsed ?? 0) + 1
      const current = stepIndex(search.step, count)
      const urlInvalid = search.step !== undefined && current === null
      // Already on this step. StepFlow reports the active step on mount;
      // pushing that again would grow history without a step change.
      if (!urlInvalid && current === (parsed ?? 0)) return
      // Absent, invalid, out-of-range, and explicit replacements stay
      // replacement navigation. Only an in-range change pushes, and only
      // when the caller asked for history.
      const replace =
        mode === "replace" ||
        !pushHistory ||
        parsed === null ||
        urlInvalid ||
        search.step === undefined
      void navigate({
        to: ".",
        replace,
        search: (previous) => ({ ...previous, step: normalized }),
      })
    },
    [count, navigate, pushHistory, search.step]
  )

  useEffect(() => {
    if (search.step !== undefined && stepIndex(search.step, count) === null)
      setStep(0)
    else if (pushHistory && search.step === undefined) setStep(0, "replace")
  }, [count, pushHistory, search.step, setStep])

  return { step, setStep }
}
