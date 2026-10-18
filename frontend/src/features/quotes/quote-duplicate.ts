/**
 * Duplicate a quotation, sales order or held cart into a new draft of the
 * same type for the same customer, with legacy held carts copied as quotations.
 * Accessory and service lines keep their
 * quantity (in the chosen transaction unit) and captured unit price; device
 * lines are left out because a device is sold once. The internal memo is
 * not copied. Nothing is reserved or posted.
 */
import { useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"

import {
  omittedDevicesMessage,
  plainQuantity,
} from "@/features/invoices/invoice-duplicate"
import { createSalesWork, fetchSalesWorkItem } from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type {
  SalesWorkItem,
  SalesWorkKind,
  SalesWorkLineWrite,
} from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

export type QuoteDuplicateBody = {
  kind: SalesWorkKind
  party_id: string | null
  memo: string
  warranty_policy_id: string | null
  lines: SalesWorkLineWrite[]
}

export function duplicateQuoteBody(
  work: Pick<SalesWorkItem, "kind" | "party_id" | "lines">
): { body: QuoteDuplicateBody; omittedDevices: number } {
  const lines: SalesWorkLineWrite[] = work.lines
    .filter((line) => line.kind !== "device" && !line.device_id)
    .map((line) => ({
      kind: line.kind,
      device_id: null,
      variant_id: line.variant_id ?? null,
      service_id: line.service_id ?? null,
      quantity: plainQuantity(line.transaction_quantity ?? line.quantity),
      unit_price: line.unit_price,
      pack_version_id: line.pack_version_id ?? null,
    }))
  return {
    body: {
      kind: work.kind === "held_cart" ? "quotation" : work.kind,
      party_id: work.party_id,
      memo: "",
      warranty_policy_id: null,
      lines,
    },
    omittedDevices: work.lines.length - lines.length,
  }
}

/** Shown when every line is a device, so the copy would be empty. */
export const QUOTE_DUPLICATE_ONLY_DEVICES =
  "Only device lines — a device is sold once"

/** Shown when the record has no lines at all. */
export const QUOTE_DUPLICATE_NO_ITEMS = "No items to copy"

/** Why a record cannot be duplicated, or undefined when it can. */
export function quoteDuplicateReason(
  work: Pick<SalesWorkItem, "lines">
): string | undefined {
  if (!work.lines.length) return QUOTE_DUPLICATE_NO_ITEMS
  return work.lines.some((line) => line.kind !== "device" && !line.device_id)
    ? undefined
    : QUOTE_DUPLICATE_ONLY_DEVICES
}

/**
 * Why a register row or panel subject cannot be duplicated: from its lines
 * when they are loaded, otherwise only an empty record is known up front
 * (a device-only record is refused when the copy reads it).
 */
export function quoteSubjectDuplicateReason(subject: {
  lines?: SalesWorkItem["lines"]
  line_count?: number
}): string | undefined {
  if (subject.lines) return quoteDuplicateReason({ lines: subject.lines })
  return subject.line_count === 0 ? QUOTE_DUPLICATE_NO_ITEMS : undefined
}

/**
 * Creates the duplicate and opens it at `/quotes/$workId`. Accepts a loaded
 * record or the id of one to read first (for register rows). A failed
 * attempt keeps its key so trying the same record again is idempotent.
 */
export function useDuplicateQuote() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const createKey = useIdempotencyKey("sales-work-copy")
  const attempt = useRef<{
    source: string
    key: string
    body: QuoteDuplicateBody
    omittedDevices: number
    label: string
  } | null>(null)
  const create = useMutation({
    mutationFn: async (source: SalesWorkItem | string) => {
      const sourceId = typeof source === "string" ? source : source.id
      if (attempt.current?.source !== sourceId) {
        const work =
          typeof source === "string" ? await fetchSalesWorkItem(source) : source
        const copy = duplicateQuoteBody(work)
        const reason = quoteDuplicateReason(work)
        if (reason) throw new Error(reason)
        attempt.current = {
          source: sourceId,
          key: createKey.key,
          body: copy.body,
          omittedDevices: copy.omittedDevices,
          label: work.work_number,
        }
      }
      const current = attempt.current
      const created = await createSalesWork({
        ...current.body,
        idempotency_key: current.key,
      })
      return { created, current }
    },
    onSuccess: ({ created, current }) => {
      attempt.current = null
      createKey.rotate()
      queryClient.setQueryData(keys.salesWorkItem(created.id), created)
      void queryClient.invalidateQueries({
        queryKey: businessQueryKey(["sales-work", "pages"]),
      })
      void queryClient.invalidateQueries({
        queryKey: businessQueryKey(["sales-work", "summary"]),
      })
      const omitted = omittedDevicesMessage(current.omittedDevices)
      toast.success(`New draft ${created.work_number} from ${current.label}`, {
        description: omitted
          ? `${omitted}. Check prices before sending.`
          : "Check prices before sending.",
        duration: omitted ? 10_000 : undefined,
      })
      void navigate({
        to: "/quotes/$workId",
        params: { workId: created.id },
      })
    },
    onError: (error) => {
      toast.error("Could not duplicate", {
        description:
          error instanceof Error ? error.message : "The draft was not created.",
      })
    },
  })

  return {
    duplicate: (source: SalesWorkItem | string) => {
      if (!create.isPending) create.mutate(source)
    },
    pending: create.isPending,
  }
}
