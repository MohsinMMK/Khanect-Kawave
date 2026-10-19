import { useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  DeliveryReturn01Icon,
  DeliveryTruck01Icon,
  Location01Icon,
  Note01Icon,
  PackageIcon,
} from "@hugeicons/core-free-icons"
import type { UseQueryResult } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { PeriodField } from "@/components/period-field"
import { QueryGate } from "@/components/query-state"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageSection,
} from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import type { SheetLayoutChoice } from "@/components/record-sheet-model"
import { SheetLayoutMenu } from "@/components/record-sheet-parts"
import { RecordsTable } from "@/components/records-table"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import type { InventoryTransfer } from "@/lib/types"
import { displayQuantity } from "@/lib/money"
import { formatQatar } from "@/lib/qatar"
import { TransferStatus } from "./transfer-register"

/*
 * One transfer over the Transfers register (`transfer=<id>`), as a drawer or
 * (when the viewer chose Full page) a page in place of the register. The
 * send, receive, return, loss and discard actions stay in
 * transfers-workspace.tsx because they share the page's posting guard; this
 * file lays them out.
 */

export const TRANSFER_LAYOUT_STORAGE_KEY = "kawave.transfers.sheet-layout"

const LOSS_REASONS = [
  { value: "loss", label: "Loss" },
  { value: "damage", label: "Damage" },
  { value: "other", label: "Other (note required)" },
]

function remaining(line: {
  dispatched_quantity: string
  received_quantity: string
  returned_quantity: string
  lost_quantity: string
}) {
  const value =
    Number(line.dispatched_quantity) -
    Number(line.received_quantity) -
    Number(line.returned_quantity) -
    Number(line.lost_quantity)
  return displayQuantity(value.toFixed(4))
}

/** The transfer's sheet or full page around its details and items. */
export function TransferSheet({
  open,
  onClose,
  title,
  locked,
  alerts,
  shown,
  detail,
  details,
  items,
  sheetLayout,
  presentation = "drawer",
  onBack,
  dirty = false,
  onDiscard,
}: {
  open: boolean
  onClose: () => void
  /** The route, for example "Shop → Store". */
  title: string
  /** An unconfirmed send, receive, return or loss holds the transfer open. */
  locked: boolean
  /** Action errors and the retry for an unconfirmed movement. */
  alerts: ReactNode
  /** A transfer is open or still sliding away, so its detail loads. */
  shown: boolean
  detail: UseQueryResult<InventoryTransfer>
  /** `TransferDetails`, once the transfer has loaded. */
  details: ReactNode
  /** `TransferItems`, once the transfer has loaded. */
  items: ReactNode
  /** The viewer's Drawer or Full page choice, held by the workspace. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the transfer when left out. */
  onBack?: () => void
  /** Typed quantities or loss entries: closing the drawer asks first. */
  dirty?: boolean
  /** Clears those entries when the person discards them. */
  onDiscard?: () => void
}) {
  const page = presentation === "page"
  const loaded = Boolean(details)
  const gate = (children: ReactNode) =>
    shown ? (
      <QueryGate
        isPending={detail.isPending}
        error={detail.error}
        onRetry={() => detail.refetch()}
        isRetrying={detail.isFetching}
        errorTitle="Could not load transfer"
      >
        {children}
      </QueryGate>
    ) : null
  const headerActions = sheetLayout.showMenu ? (
    <SheetLayoutMenu
      layout={page ? "page" : "drawer"}
      onLayoutChange={sheetLayout.setLayout}
    />
  ) : undefined

  if (page)
    return (
      <RecordPage
        label="Transfer"
        onBack={onBack ?? onClose}
        backDisabled={locked}
        headerActions={headerActions}
        aside={
          loaded ? (
            <RecordPageSection icon={PackageIcon} label="Items">
              {items}
            </RecordPageSection>
          ) : undefined
        }
      >
        <RecordPageIdentity
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={DeliveryReturn01Icon} aria-hidden="true" />
            </IconTile>
          }
          title={title}
          description="Transfer"
        />
        <RecordPageDetails>
          {alerts}
          {gate(loaded ? <RecordSections>{details}</RecordSections> : null)}
        </RecordPageDetails>
      </RecordPage>
    )

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      headerLayout="record"
      descriptionFit="yield"
      titleLeading={
        <IconTile size="drawer">
          <HugeiconsIcon
            icon={DeliveryReturn01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description="Transfer"
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={headerActions}
      // An unconfirmed send, receive, return or loss holds the sheet open
      // for the identical retry, as it held every other transfer closed.
      pending={locked}
      dirty={dirty}
      onDiscard={onDiscard}
      footer={null}
    >
      <div className="flex min-w-0 flex-col gap-6">
        {open ? alerts : null}
        {gate(
          loaded ? (
            <RecordSections>
              {details}
              <div className="flex min-w-0 flex-col gap-4">
                <SectionTitle size="sm" level={3}>
                  Items
                </SectionTitle>
                {items}
              </div>
            </RecordSections>
          ) : null
        )}
      </div>
    </FormSheet>
  )
}

/** Where the transfer goes, its status, note and dates. */
export function TransferDetails({
  transfer,
  locationName,
}: {
  transfer: InventoryTransfer
  locationName: (id: string) => string
}) {
  return (
    <RecordSection title="Details">
      <RecordRow icon={Location01Icon} label="From">
        {locationName(transfer.source_location_id)}
      </RecordRow>
      <RecordRow icon={Location01Icon} label="To">
        {locationName(transfer.dest_location_id)}
      </RecordRow>
      <RecordRow icon={CheckmarkCircle02Icon} label="Status">
        <TransferStatus status={transfer.status} />
      </RecordRow>
      <RecordRow icon={Note01Icon} label="Note">
        {transfer.note.trim() ? transfer.note : <NotAdded />}
      </RecordRow>
      <RecordRow icon={Calendar03Icon} label="Created">
        {formatQatar(transfer.created_at)}
      </RecordRow>
      <RecordRow icon={DeliveryTruck01Icon} label="Sent">
        {transfer.dispatched_at ? (
          formatQatar(transfer.dispatched_at)
        ) : (
          <NotAdded>Not sent yet</NotAdded>
        )}
      </RecordRow>
      {transfer.completed_at ? (
        <RecordRow icon={CheckmarkCircle02Icon} label="Finished">
          {formatQatar(transfer.completed_at)}
        </RecordRow>
      ) : null}
    </RecordSection>
  )
}

/** The loss write-off fields, held by the workspace. */
export type TransferLossFields = {
  period: string
  reason: string
  note: string
  onPeriodChange: (value: string) => void
  onReasonChange: (value: string) => void
  onNoteChange: (value: string) => void
}

/**
 * The transfer's lines with the quantity to move, then what can happen next
 * (the sheet or full page names the section):
 * send or discard a draft, receive or send back the rest, and (owner only)
 * write off stock lost on the way.
 */
export function TransferItems({
  transfer,
  itemName,
  deviceName,
  canManage,
  canWriteOff,
  locked,
  quantities,
  onQuantityChange,
  sending,
  onSend,
  discarding,
  onDiscard,
  onReceive,
  onReturn,
  loss,
  writingOff,
  onWriteOff,
}: {
  transfer: InventoryTransfer
  itemName: (variantId: string) => string
  /** Names a device by IMEI or serial number, never its record id. */
  deviceName: (deviceId: string) => string
  canManage: boolean
  /** Owners write off stock lost on the way. */
  canWriteOff: boolean
  locked: boolean
  quantities: Record<string, string>
  onQuantityChange: (lineId: string, value: string) => void
  sending: boolean
  onSend: () => void
  discarding: boolean
  onDiscard: () => void
  onReceive: () => void
  onReturn: () => void
  loss: TransferLossFields
  writingOff: boolean
  onWriteOff: () => void
}) {
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const settled =
    transfer.status === "received" ||
    transfer.status === "closed" ||
    transfer.status === "cancelled"
  return (
    <section aria-label="Items" className="flex min-w-0 flex-col gap-4">
      <div className="min-w-0 overflow-x-auto">
        <RecordsTable
          rows={transfer.lines}
          caption="Transfer lines"
          emptyTitle="No lines"
          emptyDescription="This transfer has no lines."
          columns={[
            {
              id: "line",
              header: "Line",
              wrap: true,
              cell: (row) => (
                <div>
                  <p className="text-xs text-muted-foreground">
                    {itemName(row.variant_id)}
                    {row.device_id ? ` · ${deviceName(row.device_id)}` : ""}
                  </p>
                  <p>
                    Asked for {displayQuantity(row.requested_quantity)} · Sent{" "}
                    {displayQuantity(row.dispatched_quantity)} · Received{" "}
                    {displayQuantity(row.received_quantity)} · Sent back{" "}
                    {displayQuantity(row.returned_quantity)} · Lost{" "}
                    {displayQuantity(row.lost_quantity)}
                  </p>
                </div>
              ),
            },
            {
              id: "action",
              header:
                transfer.status === "draft" ? "Quantity to send" : "Quantity",
              width: "compact",
              cell: (row) =>
                settled ? (
                  <span className="text-xs text-muted-foreground">Done</span>
                ) : transfer.status === "draft" ? (
                  <bdi dir="ltr">{displayQuantity(row.requested_quantity)}</bdi>
                ) : (
                  <Input
                    disabled={locked}
                    aria-label={`Quantity to move for ${itemName(row.variant_id)}`}
                    placeholder={remaining(row)}
                    inputMode="decimal"
                    value={quantities[row.id] ?? ""}
                    onChange={(event) =>
                      onQuantityChange(row.id, event.target.value)
                    }
                  />
                ),
            },
          ]}
        />
      </div>
      {!settled ? (
        <div className="grid gap-3">
          {canManage && transfer.status === "draft" ? (
            <p className="text-xs text-muted-foreground">
              Sending takes every item, in full, out of the From location. It
              stays on its way until it is received.
            </p>
          ) : null}
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              {transfer.status === "draft" ? (
                <>
                  <Button
                    type="button"
                    onClick={onSend}
                    disabled={sending || discarding || locked}
                  >
                    {sending ? "Sending" : "Send transfer"}
                  </Button>
                  <AlertDialog
                    open={confirmDiscard}
                    onOpenChange={setConfirmDiscard}
                  >
                    <AlertDialogTrigger
                      disabled={sending || discarding || locked}
                      render={<Button type="button" variant="outline" />}
                    >
                      Discard draft
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Discard this draft?</AlertDialogTitle>
                        <AlertDialogDescription>
                          No stock moves. The transfer stays in Done as
                          discarded and can't be sent.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Keep draft</AlertDialogCancel>
                        <AlertDialogAction
                          type="button"
                          variant="destructive"
                          onClick={() => {
                            setConfirmDiscard(false)
                            onDiscard()
                          }}
                        >
                          Discard draft
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </>
              ) : (
                <>
                  <Button type="button" onClick={onReceive} disabled={locked}>
                    Receive
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={onReturn}
                    disabled={locked}
                  >
                    Send the rest back
                  </Button>
                </>
              )}
            </div>
          ) : null}
          {canWriteOff && transfer.status !== "draft" ? (
            <RecordPanel
              aria-label="Lost in transit"
              render={<section />}
              padding="sm"
              spacing="compact"
              className="grid"
            >
              <SectionTitle size="sm" level={4}>
                Write off stock lost in transit (owner only)
              </SectionTitle>
              <fieldset
                disabled={locked}
                className="grid gap-3 @2xl/form-sheet:grid-cols-3"
              >
                <PeriodField
                  id="transfer-loss-period"
                  value={loss.period}
                  onChange={loss.onPeriodChange}
                />
                <Field>
                  <FieldLabel htmlFor="transfer-loss-reason">Reason</FieldLabel>
                  <AppSelect
                    id="transfer-loss-reason"
                    value={loss.reason}
                    onChange={loss.onReasonChange}
                    placeholder="Select reason"
                    options={LOSS_REASONS}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="transfer-loss-note">
                    Note
                    {loss.reason === "other" ? " (required)" : ""}
                  </FieldLabel>
                  <Input
                    id="transfer-loss-note"
                    value={loss.note}
                    onChange={(event) => loss.onNoteChange(event.target.value)}
                    maxLength={500}
                  />
                </Field>
              </fieldset>
              <div>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={onWriteOff}
                  disabled={locked}
                >
                  {writingOff ? "Saving" : "Write off lost stock"}
                </Button>
              </div>
            </RecordPanel>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {transfer.status === "cancelled"
            ? "Draft discarded. No stock was moved."
            : "Received transfers cannot change. To move stock back, create a new transfer from the other location."}
        </p>
      )}
    </section>
  )
}
