import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { useRecordRecent } from "@/components/nav-memory"
import { QueryGate } from "@/components/query-state"
import { MissingPinOffer } from "@/components/missing-pin-offer"
import { isNotFound } from "@/lib/http"
import { RecordPage } from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { fetchSalesWorkItem } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { QuoteEditorPage } from "./quote-editor-page"
import { QuotePage } from "./quote-page"

/**
 * `/quotes/$workId`: loads the full saved record, then shows the editor for
 * a draft and the record's full page once issued, accepted or closed.
 * While it loads, or when it cannot, the full page's frame shows with Back
 * under a neutral label, since the kind is not known yet.
 */
export function QuoteWorkPage({
  workId,
  done,
  onClearDone,
}: {
  workId: string
  done?: "issued" | "accepted"
  onClearDone?: () => void
}) {
  const navigate = useNavigate()
  const goBack = useRecordPageBack(() => {
    void navigate({ to: "/quotes" })
  })
  const work = useQuery({
    queryKey: keys.salesWorkItem(workId),
    queryFn: () => fetchSalesWorkItem(workId),
  })
  // An opened quote joins the sidebar's Recent list once it has loaded.
  useRecordRecent(
    work.data
      ? {
          href: `/quotes/${work.data.id}`,
          label: work.data.party_name
            ? `${work.data.work_number} · ${work.data.party_name}`
            : work.data.work_number,
          kind: "quote",
        }
      : null
  )
  if (work.data)
    return work.data.status === "draft" ? (
      <QuoteEditorPage key={work.data.id} work={work.data} />
    ) : (
      <QuotePage
        key={work.data.id}
        work={work.data}
        query={work}
        done={done}
        onClearDone={onClearDone}
      />
    )
  return (
    // The kind (quote, sales order) is not known until the record loads.
    <RecordPage label="Quote or order" onBack={goBack}>
      <div className="px-4 py-6 sm:px-6">
        <QueryGate
          isPending={work.isPending}
          error={work.error}
          errorTitle="Could not open this quote"
          onRetry={() => void work.refetch()}
          isRetrying={work.isFetching}
        >
          {null}
        </QueryGate>
        {isNotFound(work.error) ? (
          <MissingPinOffer href={`/quotes/${workId}`} />
        ) : null}
      </div>
    </RecordPage>
  )
}
