import { useEffect, useRef } from "react"
import type { CashSessionView } from "@/lib/types"

/** Synchronize automatic attribution with the queried tills, preserving explicit choices. */
export function useDefaultSaleTill({
  sessions,
  value,
  onChange,
  locked,
}: {
  sessions: readonly CashSessionView[] | undefined
  value: string
  onChange: (cashSessionId: string) => void
  locked: boolean
}) {
  const automaticValue = useRef<string | null>(null)
  const openSessions = sessions?.filter((session) => session.status === "open")
  const defaultTillId = openSessions?.length === 1 ? openSessions[0]!.id : ""

  useEffect(() => {
    if (locked || !sessions || (value && value !== automaticValue.current))
      return
    if (value === defaultTillId) return
    automaticValue.current = defaultTillId
    onChange(defaultTillId)
  }, [locked, sessions, value, defaultTillId, onChange])

  return {
    markTouched: () => {
      automaticValue.current = null
    },
  }
}
