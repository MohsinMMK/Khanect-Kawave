import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { useHeldCart } from "./use-held-cart"
import { HeldCartsList } from "./held-carts-list"

/** The held sales (or open orders) shown in place of the sale. */
export function SellHeldList({
  resumeError,
  resumePending,
  onReload,
  everyones,
  tables,
  locked,
  isLocked,
  onResume,
  active,
  onActiveDiscarded,
}: {
  resumeError: unknown
  resumePending: boolean
  onReload: () => void
  everyones: boolean
  tables: boolean
  locked: boolean
  isLocked: () => boolean
  onResume: (id: string) => void
  active: ReturnType<typeof useHeldCart>["active"]
  onActiveDiscarded: () => void
}) {
  return (
    <>
      {resumeError ? (
        <>
          <ErrorAlert error={resumeError} />
          <Button variant="outline" onClick={onReload}>
            Reload held sales
          </Button>
        </>
      ) : null}
      {resumePending ? (
        <p role="status" className="flex items-center gap-2">
          <Spinner />
          Opening held sale…
        </p>
      ) : null}
      <HeldCartsList
        everyones={everyones}
        tables={tables}
        locked={locked}
        isLocked={isLocked}
        onResume={onResume}
        activeId={active?.id}
        activeVersion={active?.version}
        onDiscarded={(id) => {
          if (id === active?.id) onActiveDiscarded()
        }}
      />
    </>
  )
}
