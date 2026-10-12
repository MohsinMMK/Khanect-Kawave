import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { useRecordRecent } from "@/components/nav-memory"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { WorkspaceHeader, WorkspaceTitle } from "@/components/workspace-heading"
import { fetchSalesWorkItem } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { QuoteEditorPage } from "./quote-editor-page"
import { QuoteRecordPage } from "./quote-record-page"

/**
 * `/quotes/$workId`: loads the full saved record, then shows the editor for
 * a draft and the record page once issued, accepted or closed.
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
      <QuoteRecordPage
        key={work.data.id}
        work={work.data}
        done={done}
        onClearDone={onClearDone}
      />
    )
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceHeader>
        <WorkspaceTitle compact>Quote</WorkspaceTitle>
      </WorkspaceHeader>
      {work.isError ? (
        <>
          <ErrorAlert
            error={work.error}
            title="Could not open this quote"
            onRetry={() => void work.refetch()}
          />
          <Link
            to="/quotes"
            className={cn(buttonVariants({ variant: "outline" }), "self-start")}
          >
            Back to quotes
          </Link>
        </>
      ) : (
        <LoadingBlock label="Loading quote" />
      )}
    </div>
  )
}
