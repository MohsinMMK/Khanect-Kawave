import { businessQueryKey } from "@/lib/session-runtime"

/**
 * Query keys for register totals and invoice follow-up (activity, reminders,
 * share links). They sit under the `documents` prefix so the invalidations
 * that refresh registers and documents after posting, payments and returns
 * refresh these too. Quote activity sits under `sales-work` for the same
 * reason.
 */
export function salesSummaryQueryKey(range: {
  date_from?: string
  date_to?: string
}) {
  return businessQueryKey([
    "documents",
    "sales-summary",
    range.date_from ?? "",
    range.date_to ?? "",
  ] as const)
}

export function invoiceActivityQueryKey(documentId: string) {
  return businessQueryKey(["documents", documentId, "activity"] as const)
}

export function invoiceRemindersQueryKey(documentId: string) {
  return businessQueryKey(["documents", documentId, "reminders"] as const)
}

export function invoiceShareLinksQueryKey(documentId: string) {
  return businessQueryKey(["documents", documentId, "share-links"] as const)
}

export function quoteActivityQueryKey(workId: string) {
  return businessQueryKey(["sales-work", workId, "activity"] as const)
}
