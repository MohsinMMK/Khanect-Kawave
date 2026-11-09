import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback, useMemo } from "react"

import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import {
  accountQueryKeys,
  fetchOnboardingMarks,
  resetOnboardingMarks,
  saveOnboardingMark,
  type OnboardingMarks,
} from "@/lib/account-api"
import { useAuth } from "@/lib/auth"

/** The names the app marks; the server accepts any short lowercase name. */
export type OnboardingMark =
  | "welcome"
  | "tour.shell"
  | "tip.add-item"
  | "tip.sell"
  | "tip.purchase"

function readMarks(value: unknown): ReadonlySet<string> | null {
  if (!value || typeof value !== "object") return null
  const marks = (value as { marks?: unknown }).marks
  if (!Array.isArray(marks)) return null
  return new Set(marks.filter((mark) => typeof mark === "string"))
}

/**
 * What first-run help this person has already seen, kept on their account so
 * it follows them to every device (`/api/account/onboarding`).
 *
 * Until the list loads, or when it cannot load, everything counts as seen:
 * help never appears on a guess and never blocks work. Marking is optimistic
 * and quiet; a failed save only means the help may show once more.
 */
export function useOnboarding() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const enabled =
    Boolean(user) && !waitingForAccess(user) && !needsFirstPassword(user)
  const query = useQuery({
    queryKey: accountQueryKeys.onboarding(),
    queryFn: ({ signal }) => fetchOnboardingMarks(signal),
    enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  })
  const marks = useMemo(() => readMarks(query.data), [query.data])

  const seen = useCallback(
    (mark: OnboardingMark) => marks === null || marks.has(mark),
    [marks]
  )

  const mark = useCallback(
    (name: OnboardingMark) => {
      queryClient.setQueryData<OnboardingMarks>(
        accountQueryKeys.onboarding(),
        (current) => {
          const known = readMarks(current)
          if (!known || known.has(name)) return current
          return { marks: [...known, name] }
        }
      )
      saveOnboardingMark(name).catch(() => undefined)
    },
    [queryClient]
  )

  // Show tips again: the server forgets only the `tip.*` marks.
  const reset = useCallback(async () => {
    await resetOnboardingMarks()
    queryClient.setQueryData<OnboardingMarks>(
      accountQueryKeys.onboarding(),
      (current) => {
        const known = readMarks(current)
        return {
          marks: known
            ? [...known].filter((mark) => !mark.startsWith("tip."))
            : [],
        }
      }
    )
  }, [queryClient])

  return { ready: enabled && marks !== null, seen, mark, reset }
}
