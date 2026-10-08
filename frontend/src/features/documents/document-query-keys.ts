import { businessQueryKey } from "@/lib/session-runtime"

/** Shared query keys so the invoice header and its sections read one cache entry. */
export function documentBalancesQueryKey(documentId: string) {
  return businessQueryKey(["document-balances", documentId])
}

export function creditNotesQueryKey(documentId: string) {
  return businessQueryKey(["credit-notes", documentId])
}

export function documentDeliveriesQueryKey(documentId: string) {
  return businessQueryKey(["document-deliveries", documentId])
}
