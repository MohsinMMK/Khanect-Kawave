import type { StocktakeSummary } from "@/lib/types"

type StocktakeApproval = Pick<
  StocktakeSummary,
  "approval_reason" | "posted_document_id"
> & { posted_at?: string | null }

export function isStocktakeApproved(session: StocktakeApproval): boolean {
  // Zero-variance approval creates no document. The list readback carries its
  // committed approval reason; the detail readback also carries posted_at.
  return Boolean(
    session.posted_document_id ||
    session.posted_at ||
    session.approval_reason.trim()
  )
}
