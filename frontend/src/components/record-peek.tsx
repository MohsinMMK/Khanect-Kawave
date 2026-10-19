import { useRouterState } from "@tanstack/react-router"
import { lazy, Suspense, useMemo, useState, type ReactNode } from "react"

import {
  RecordPeekContext,
  type RecordPeek,
  type RecordPeekTarget,
} from "@/components/record-peek-model"

// The sheets load only when a record is first opened in place.
const RecordPeekSheets = lazy(() =>
  import("@/features/records/record-peek-sheets").then((module) => ({
    default: module.RecordPeekSheets,
  }))
)

/**
 * Lets the sidebar open a customer, supplier or device as a drawer over the
 * page in use, so closing it comes back to the same place.
 */
export function RecordPeekProvider({ children }: { children: ReactNode }) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const [opened, setOpened] = useState<{
    target: RecordPeekTarget
    pathname: string
  } | null>(null)
  const [loaded, setLoaded] = useState(false)
  // Following a link out of the drawer, or any move to another page, closes
  // it, so coming back never reopens it unasked.
  if (opened && opened.pathname !== pathname) setOpened(null)
  const target = opened && opened.pathname === pathname ? opened.target : null
  const value = useMemo<RecordPeek>(
    () => ({
      target,
      open: (next) => {
        setLoaded(true)
        setOpened({ target: next, pathname })
      },
      close: () => setOpened(null),
    }),
    [target, pathname]
  )
  return (
    <RecordPeekContext.Provider value={value}>
      {children}
      {loaded ? (
        <Suspense fallback={null}>
          <RecordPeekSheets target={target} onClose={value.close} />
        </Suspense>
      ) : null}
    </RecordPeekContext.Provider>
  )
}
