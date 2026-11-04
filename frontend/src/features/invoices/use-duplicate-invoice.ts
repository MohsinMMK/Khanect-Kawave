import { useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "@/lib/toast"

import { useIdempotencyKey } from "@/lib/idempotency"
import {
  createInvoiceDraft,
  type InvoiceDraftContent,
} from "@/lib/invoice-drafts"
import { keys } from "@/lib/query-keys"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { omittedDevicesMessage } from "@/features/sales-documents/duplicate-lines"
import type { InvoiceDuplicate } from "./invoice-duplicate"
import { invoiceDraftLink } from "./invoice-links"

type DuplicateAttempt = {
  key: string
  /** Identifies the source and its saved state, e.g. a document id. */
  source: string
  label: string
  content: InvoiceDraftContent
  omittedDevices: number
}

/**
 * Creates a new invoice draft from a duplicate and opens it in the editor.
 * A failed attempt keeps its key and content, so trying the same source
 * again resends the identical request instead of creating a second draft.
 */
export function useDuplicateInvoiceDraft() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const createKey = useIdempotencyKey("invoice-draft-copy")
  const attempt = useRef<DuplicateAttempt | null>(null)
  const create = useMutation({
    mutationFn: (current: DuplicateAttempt) =>
      createInvoiceDraft({
        idempotency_key: current.key,
        content: current.content,
      }),
    onSuccess: (view, current) => {
      attempt.current = null
      createKey.rotate()
      queryClient.setQueryData(keys.invoiceDraft(view.id), view)
      void queryClient.invalidateQueries({ queryKey: keys.invoiceDraftPages })
      const omitted = omittedDevicesMessage(current.omittedDevices)
      toast.success(`New invoice draft from ${current.label}`, {
        description: omitted
          ? `${omitted}. Prices that changed since need confirmation.`
          : "Prices that changed since need confirmation.",
        duration: omitted ? 10_000 : undefined,
      })
      void navigate(invoiceDraftLink(view.id))
    },
    onError: (error) => {
      toast.error("Could not duplicate", {
        description:
          error instanceof Error ? error.message : "The draft was not created.",
      })
    },
  })

  function duplicate(
    copy: InvoiceDuplicate,
    { source, label }: { source: string; label: string }
  ) {
    if (create.isPending) return
    if (attempt.current?.source !== source)
      attempt.current = {
        key: createKey.key,
        source,
        label,
        content: copy.content,
        omittedDevices: copy.omittedDevices,
      }
    create.mutate(attempt.current)
  }

  return { duplicate, pending: create.isPending }
}
