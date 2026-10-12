import { IconTile } from "@/components/icon-tile"
import { RecordPanel } from "@/components/ui/record-panel"
import { ArrowRight01Icon, Package01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"

import { CopyableId } from "@/components/copyable-id"
import { MoneyText } from "@/components/money-text"
import { ReadOnlyDetailDrawer } from "@/components/read-only-detail-drawer"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { buttonVariants } from "@/components/ui/button"
import { SectionTitle } from "@/components/workspace-heading"
import { staffLabel } from "@/lib/staff-labels"
import type { StockMovement } from "@/lib/types"
import { cn } from "@/lib/utils"

import {
  formatOccurredAt,
  movementLabel,
  movementLocation,
  movementQuantity,
} from "./stock-movement-display"

function DetailRow({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] gap-3 border-b border-border/70 py-3 last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-medium break-words" dir="auto">
        {children}
      </dd>
    </div>
  )
}

function DetailsBody({
  movement,
  deviceLabel,
}: {
  movement: StockMovement
  deviceLabel: (deviceId: string) => string
}) {
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 text-sm">
        <div className="mb-4 flex min-w-0 items-start gap-3 border-b pb-4">
          <IconTile>
            <HugeiconsIcon
              icon={Package01Icon}
              size={21}
              strokeWidth={1.6}
              aria-hidden="true"
            />
          </IconTile>
          <div className="min-w-0">
            <SectionTitle level={3} size="sm" className="break-words">
              {movement.product_name} · {movement.variant_name}
            </SectionTitle>
            <p
              className="mt-1 text-xs break-all text-muted-foreground"
              dir="auto"
            >
              {movement.sku}
            </p>
          </div>
        </div>
        <dl>
          <DetailRow label="Type">{movementLabel(movement)}</DetailRow>
          <DetailRow label="Date (Qatar time)">
            <span className="tabular-nums" dir="ltr">
              {formatOccurredAt(movement.occurred_at)}
            </span>
          </DetailRow>
          <DetailRow label="Location">{movementLocation(movement)}</DetailRow>
          <DetailRow label="Quantity">
            <span className="tabular-nums" dir="ltr">
              {movementQuantity(movement)}
            </span>
          </DetailRow>
          <DetailRow label="Value">
            <MoneyText value={movement.value_amount} />
          </DetailRow>
          <DetailRow label="Unit cost">
            <MoneyText value={movement.unit_cost} />
          </DetailRow>
          {movement.device_id ? (
            <DetailRow label="Device">
              {deviceLabel(movement.device_id)}
            </DetailRow>
          ) : null}
          <DetailRow label="Source">
            {movement.document_number ??
              (movement.document_type
                ? staffLabel(movement.document_type)
                : "No document")}
          </DetailRow>
          <DetailRow label="By">
            {movement.actor_username || "System"}
          </DetailRow>
          {movement.reason ? (
            <DetailRow label="Reason">{movement.reason}</DetailRow>
          ) : null}
        </dl>
        {movement.journal_id ? (
          <div className="mt-4">
            <CopyableId value={movement.journal_id} label="Accounting entry" />
          </div>
        ) : null}
        {movement.location_provenance === "legacy_current_shop_backfill" ? (
          <Alert variant="warning" className="mt-4">
            <AlertDescription>
              Added during an upgrade. The original location was not recorded.
            </AlertDescription>
          </Alert>
        ) : null}
      </div>
      {movement.document_id ? (
        <div className="shrink-0 border-t bg-background px-4 py-4">
          <Link
            to="/documents/$documentId"
            params={{ documentId: movement.document_id }}
            className={cn(
              buttonVariants({ variant: "outline" }),
              "w-full justify-between"
            )}
          >
            Open source document
            <HugeiconsIcon
              icon={ArrowRight01Icon}
              size={16}
              strokeWidth={1.8}
              className="rtl:rotate-180"
              aria-hidden="true"
            />
          </Link>
        </div>
      ) : null}
    </>
  )
}

export function StockMovementDetails({
  movement,
  wide,
  open,
  onClose,
  deviceLabel,
}: {
  movement: StockMovement | null
  wide: boolean
  open: boolean
  onClose: () => void
  /** Names a device by IMEI or serial number, never its record id. */
  deviceLabel: (deviceId: string) => string
}) {
  if (wide) {
    return movement ? (
      <RecordPanel
        aria-label="Selected stock history details"
        render={<aside />}
        className="flex h-[38rem] min-w-0 flex-col"
      >
        <div className="shrink-0 border-b px-4 py-4">
          <SectionTitle>Details</SectionTitle>
        </div>
        <DetailsBody movement={movement} deviceLabel={deviceLabel} />
      </RecordPanel>
    ) : null
  }

  return (
    <ReadOnlyDetailDrawer
      open={open && movement !== null}
      onOpenChange={(nextOpen) => !nextOpen && onClose()}
      title="Stock history details"
      description="What changed and the record it came from."
      closeLabel="Close details"
      height="compact"
    >
      {movement ? (
        <DetailsBody movement={movement} deviceLabel={deviceLabel} />
      ) : null}
    </ReadOnlyDetailDrawer>
  )
}
