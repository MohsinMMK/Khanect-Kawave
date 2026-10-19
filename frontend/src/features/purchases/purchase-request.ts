import { buildSettlements, type SettlementDraft } from "@/lib/settlement"
import type { AccessoryIntake, DeviceIntake } from "@/lib/types"

type PurchaseRequestInput = {
  dateInput: Record<string, unknown>
  idempotencyKey: string
  periodId: string
  partyId: string
  source: string
  devices: DeviceIntake[]
  accessories: AccessoryIntake[]
  settlement: SettlementDraft
  /** Internal note; sent only when it has text so blank bodies keep their bytes. */
  memo?: string
}

/**
 * Builds the direct-purchase POST body. The shape is the posting contract:
 * keep it byte-identical for the same inputs (see purchase-request.test.ts).
 */
export function buildPurchaseRequest(input: PurchaseRequestInput) {
  return {
    ...input.dateInput,
    idempotency_key: input.idempotencyKey,
    period_id: input.periodId,
    party_id: input.partyId,
    source: input.source,
    devices: input.devices,
    accessories: input.accessories,
    settlements: buildSettlements(input.settlement, true),
    ...(input.memo?.trim() ? { memo: input.memo.trim() } : {}),
  }
}
