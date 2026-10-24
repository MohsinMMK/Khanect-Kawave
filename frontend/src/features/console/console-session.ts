import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useCallback, useEffect, useRef, useState } from "react"

import { useTheme } from "@/components/theme-provider"
import { useAppearance } from "@/lib/appearance-context"

import {
  consoleGone,
  consoleKeys,
  consoleSignedOut,
  fetchConsoleMe,
  needsStepUp,
  type ConsoleOperator,
} from "./console-api"

/** How long the frame trusts the operator it read before reading again. */
const CONSOLE_ME_STALE_MS = 60_000

/**
 * The signed-in operator. The route guard reads it first, so it is there on
 * the first render; a later 401 (idle lock, signed out elsewhere) sends the
 * page to sign-in.
 */
export function useConsoleOperator(): ConsoleOperator | undefined {
  const navigate = useNavigate()
  const me = useQuery({
    queryKey: consoleKeys.me,
    queryFn: ({ signal }) => fetchConsoleMe(signal),
    staleTime: CONSOLE_ME_STALE_MS,
    retry: false,
  })
  const signedOut = me.isError && consoleSignedOut(me.error)
  useEffect(() => {
    if (signedOut) void navigate({ to: "/console/sign-in", replace: true })
  }, [navigate, signedOut])
  return me.data
}

/**
 * The operator's saved language and theme come with the account, so they
 * follow it to every browser. They are applied once per sign-in; a change
 * on this device after that is saved to the account by the page that
 * makes it.
 */
export function useOperatorAppearance(operator: ConsoleOperator | undefined) {
  const { setPreferences } = useAppearance()
  const { setTheme } = useTheme()
  const applied = useRef<string | null>(null)
  useEffect(() => {
    if (!operator || applied.current === operator.operator_id) return
    applied.current = operator.operator_id
    setPreferences((current) =>
      current.language === operator.locale
        ? current
        : { ...current, language: operator.locale }
    )
    setTheme(operator.theme)
  }, [operator, setPreferences, setTheme])
}

/** A session that ended mid-action rereads the operator, so sign-in shows. */
export function useConsoleEnded() {
  const queryClient = useQueryClient()
  return useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: consoleKeys.me })
  }, [queryClient])
}

/**
 * Runs a protected action, and when the server asks for a fresh code
 * (`step_up_required`), keeps the action until the code is given and then
 * runs it again. `ask` is true while the code is wanted.
 */
export function useStepUp() {
  const [pending, setPending] = useState<null | (() => Promise<void>)>(null)
  const ended = useConsoleEnded()

  async function run(action: () => Promise<void>): Promise<boolean> {
    try {
      await action()
      return true
    } catch (error) {
      if (needsStepUp(error)) {
        setPending(() => action)
        return false
      }
      if (consoleGone(error) || consoleSignedOut(error)) ended()
      throw error
    }
  }

  return {
    ask: pending !== null,
    run,
    /** After a good code: the kept action, once. */
    resume: async () => {
      const action = pending
      setPending(null)
      if (action) await run(action)
    },
    cancel: () => setPending(null),
  }
}
