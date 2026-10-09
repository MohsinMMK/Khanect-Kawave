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

/** The route must retain `step` in validateSearch; other search fields are preserved. */
export function useStepSearchParam(count: number) {
  const search: Record<string, unknown> = useSearch({ strict: false })
  const navigate = useNavigate()
  const step = stepIndex(search.step, count) ?? 0
  const setStep = useCallback(
    (next: number) => {
      const normalized = (stepIndex(next + 1, count) ?? 0) + 1
      void navigate({
        to: ".",
        replace: true,
        search: (previous) => ({ ...previous, step: normalized }),
      })
    },
    [count, navigate]
  )

  useEffect(() => {
    if (search.step !== undefined && stepIndex(search.step, count) === null)
      setStep(0)
  }, [count, search.step, setStep])

  return { step, setStep }
}
