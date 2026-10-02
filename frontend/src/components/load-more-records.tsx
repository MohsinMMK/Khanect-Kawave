import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

export function LoadMoreRecords({
  hasMore,
  pending,
  onLoad,
  label = "Load more",
  pendingLabel = "Loading…",
}: {
  hasMore: boolean
  pending: boolean
  onLoad: () => void
  label?: string
  pendingLabel?: string
}) {
  if (!hasMore) return null
  return (
    <div className="flex justify-center" aria-busy={pending}>
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={onLoad}
      >
        {pending ? <Spinner data-icon="inline-start" /> : null}
        {pending ? pendingLabel : label}
      </Button>
    </div>
  )
}
