import { useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  DeliveryReturn01Icon,
  PackageIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"
import type { UseQueryResult } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import {
  DatabaseQuantityCell,
  DatabaseReadCell,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import { DatabaseLinesTable } from "@/components/database/database-lines-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { PeriodField } from "@/components/period-field"
import { QueryGate } from "@/components/query-state"
import { RecordPage, RecordPageSection } from "@/components/record-page"
import type { SheetLayoutChoice } from "@/components/record-sheet-model"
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
import { DatabasePageBody } from "@/components/ui/database"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { RecordActionsMenu } from "@/features/sales-documents/record-actions-menu"
import type { InventoryTransfer, TransferSummary } from "@/lib/types"
import { addQuantity, displayQuantity, subQuantity } from "@/lib/money"
import {
  DEFAULT_TRANSFER_VIEWS,
  TRANSFER_VIEWS_STORAGE_KEY,
  transferColumns,
} from "./transfer-database"
import { transferRoute } from "./transfer-register-model"
import { stockReasonPickerOptions } from "./stock-reasons"

/*
 * One transfer over the Transfers register (`transfer=<id>`): the shared
 * database peek (DESIGN.md "Database views"), or (when the viewer chose
 * Full page) a page in place of the register. The send, receive, return,
 * loss and discard actions stay in transfers-workspace.tsx because they
 * share the page's posting guard; this file lays them out. The API has no
 * way to edit a draft, and a sent transfer is a posted stock record, so
 * the page's properties only show.
 */

export const TRANSFER_LAYOUT_STORAGE_KEY = "kawave.transfers.sheet-layout"

const LOSS_REASONS = stockReasonPickerOptions(["loss", "damage", "other"])

function remaining(line: {
  dispatched_quantity: string
  received_quantity: string
  returned_quantity: string
  lost_quantity: string
}) {
  const settled = [
    line.received_quantity,
    line.returned_quantity,
    line.lost_quantity,
  ].reduce((sum, quantity) => addQuantity(sum, quantity), "0")
  return displayQuantity(subQuantity(line.dispatched_quantity, settled))
}

/**
 * The transfer's peek or full page around its properties and items. A
 * transfer outside the register's list shows from its own detail.
 */
export function TransferSheet({
  transferId,
  row,
  locationName,
  onClose,
  locked,
  alerts,
  detail,
  items,
  sheetLayout,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
}: {
  /** The open transfer (`transfer=<id>`). */
  transferId: string | undefined
  /** Its register row, once the list holds it. */
  row: TransferSummary | undefined
  locationName: (id: string) => string
  /** Closing waits while an unconfirmed movement is held (`locked`). */
  onClose: () => void
  /** An unconfirmed send, receive, return or loss holds the transfer open. */
  locked: boolean
  /** Action errors and the retry for an unconfirmed movement. */
  alerts: ReactNode
  detail: UseQueryResult<InventoryTransfer>
  /** `TransferItems`, once the transfer has loaded. */
  items: ReactNode
  /** The viewer's Drawer or Full page choice, held by the workspace. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the transfer when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (transferId: string) => void
}) {
  const page = presentation === "page"
  const exit = useDatabasePeekExit(Boolean(transferId) && !page)
  // A closing peek keeps its last transfer on screen without asking again.
  const [last, setLast] = useState({ id: transferId, row })
  const current: TransferSummary | undefined =
    row ?? (detail.data?.id === transferId ? detail.data : undefined)
  if (transferId && (transferId !== last.id || current !== last.row))
    setLast({ id: transferId, row: current })
  const shownId = transferId ?? last.id
  const shown = transferId ? current : last.row
  const missing = (
    <QueryGate
      isPending={detail.isPending}
      error={detail.error}
      onRetry={() => detail.refetch()}
      isRetrying={detail.isFetching}
      errorTitle="Could not load transfer"
    >
      {null}
    </QueryGate>
  )
  const actions = (
    <RecordActionsMenu
      label={shown ? `More for ${transferRoute(shown, locationName)}` : "More"}
      place={page ? "page" : "peek"}
      layout={page ? "page" : sheetLayout.layout}
      showLayout={sheetLayout.showMenu}
      onLayoutChange={sheetLayout.setLayout}
    >
      {null}
    </RecordActionsMenu>
  )
  const headerActions = sheetLayout.showMenu ? actions : undefined

  if (page)
    return (
      <RecordPage
        label="Transfer"
        onBack={onBack ?? onClose}
        backDisabled={locked}
        headerActions={headerActions}
        aside={
          shown && items ? (
            <RecordPageSection icon={PackageIcon} label="Items">
              {items}
            </RecordPageSection>
          ) : undefined
        }
      >
        <DatabasePageBody>
          {alerts}
          {shown ? (
            <>
              {/* The page title names the route; the heading is for screen
                  readers. */}
              <h1 className="sr-only">{transferRoute(shown, locationName)}</h1>
              <TransferPage
                key={shown.id}
                row={shown}
                locationName={locationName}
              />
            </>
          ) : (
            missing
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !shownId) return null
  return (
    <DatabasePeek
      label={`${shown ? transferRoute(shown, locationName) : "Transfer"}, transfer page`}
      noun="transfer"
      ids={ids}
      currentId={shownId}
      onSwitch={onSwitch}
      // An unconfirmed movement holds the peek open for the identical retry.
      onClose={() => {
        if (!locked) onClose()
      }}
      closing={exit.closing}
      editedAt={shown?.updated_at}
      actions={headerActions}
    >
      <div className="flex min-w-0 flex-col gap-6">
        {alerts}
        {shown ? (
          <>
            <TransferPage
              key={shown.id}
              row={shown}
              locationName={locationName}
            />
            {items ? (
              <div className="flex min-w-0 flex-col gap-4">
                <SectionTitle size="sm" level={3}>
                  Items
                </SectionTitle>
                {items}
              </div>
            ) : null}
          </>
        ) : (
          missing
        )}
      </div>
    </DatabasePeek>
  )
}

/**
 * The transfer's page, like a Notion database page: its tile and route
 * (read only: set when it was drafted), then the register's columns as
 * properties. The peek adds the items below; the full page shows them
 * beside the page.
 */
function TransferPage({
  row,
  locationName,
}: {
  row: TransferSummary
  locationName: (id: string) => string
}) {
  return (
    <div className="flex flex-col gap-4">
      <DatabasePageTitle
        leading={
          <IconTile size="hero">
            <HugeiconsIcon icon={DeliveryReturn01Icon} aria-hidden="true" />
          </IconTile>
        }
        value={transferRoute(row, locationName)}
        label="From → To"
      />
      <TransferProperties row={row} locationName={locationName} />
    </div>
  )
}

/**
 * The Transfers register's columns as the page's properties, in the open
 * view's order and names: hiding, renaming or moving one here changes the
 * table too. Every value only shows.
 */
function TransferProperties({
  row,
  locationName,
}: {
  row: TransferSummary
  locationName: (id: string) => string
}) {
  const views = useDatabaseViews(
    TRANSFER_VIEWS_STORAGE_KEY,
    DEFAULT_TRANSFER_VIEWS,
    "status"
  )
  const columns = transferColumns(locationName)
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label="Transfer properties"
      idPrefix={`transfer-${row.id}`}
    />
  )
}

/** The loss write-off fields, held by the workspace. */
type TransferLossFields = {
  period: string
  reason: string
  note: string
  onPeriodChange: (value: string) => void
  onReasonChange: (value: string) => void
  onNoteChange: (value: string) => void
}

type TransferLine = InventoryTransfer["lines"][number]

/**
 * A draft's or a finished transfer's lines as read-only database columns:
 * the item and its running quantities, then the quantity (or Done).
 */
function transferLineColumns({
  itemName,
  deviceName,
  quantityHeader,
  settled,
}: {
  itemName: (variantId: string) => string
  deviceName: (deviceId: string) => string
  quantityHeader: string
  settled: boolean
}): DatabaseColumn<TransferLine>[] {
  const lineText = (row: TransferLine) =>
    `${itemName(row.variant_id)}${row.device_id ? ` · ${deviceName(row.device_id)}` : ""}`
  return [
    {
      id: "line",
      label: "Line",
      icon: Tag01Icon,
      width: 460,
      type: "text",
      noRules: true,
      title: true,
      value: lineText,
      cell: (row) => (
        <DatabaseReadCell wrapped>
          <div>
            <p className="text-xs text-muted-foreground">{lineText(row)}</p>
            <p>
              Asked for {displayQuantity(row.requested_quantity)} · Sent{" "}
              {displayQuantity(row.dispatched_quantity)} · Received{" "}
              {displayQuantity(row.received_quantity)} · Sent back{" "}
              {displayQuantity(row.returned_quantity)} · Lost{" "}
              {displayQuantity(row.lost_quantity)}
            </p>
          </div>
        </DatabaseReadCell>
      ),
    },
    {
      id: "action",
      label: quantityHeader,
      icon: PackageIcon,
      width: 160,
      type: "quantity",
      noRules: true,
      numeric: true,
      value: (row) => Number(row.requested_quantity),
      cell: (row) => (
        <DatabaseReadCell numeric>
          {settled ? (
            <span className="text-xs text-muted-foreground">Done</span>
          ) : (
            <bdi dir="ltr">{displayQuantity(row.requested_quantity)}</bdi>
          )}
        </DatabaseReadCell>
      ),
    },
  ]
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
      {transfer.status === "draft" || settled ? (
        // A draft's quantities and a finished transfer's lines only show.
        <DatabaseInlineTable
          label="Transfer lines"
          storageKey="kawave.transfer-lines.views.v1"
          columns={transferLineColumns({
            itemName,
            deviceName,
            quantityHeader:
              transfer.status === "draft" ? "Quantity to send" : "Quantity",
            settled,
          })}
          rows={transfer.lines}
          rowId={(row) => row.id}
          rowLabel={(row) => itemName(row.variant_id)}
          empty="This transfer has no lines."
        />
      ) : (
        // On its way: only the quantity to receive or send back is open.
        <DatabaseLinesTable
          label="Transfer lines"
          storageKey="kawave.transfer-lines.moving.views.v1"
          columns={transferLineColumns({
            itemName,
            deviceName,
            quantityHeader: "Quantity",
            settled,
          }).map((column) =>
            column.id === "action"
              ? {
                  ...column,
                  cell: (row: TransferLine) => (
                    <DatabaseQuantityCell
                      label={`Quantity to move for ${itemName(row.variant_id)}`}
                      placeholder={remaining(row)}
                      disabled={locked}
                      value={quantities[row.id] ?? ""}
                      onChange={(value) => onQuantityChange(row.id, value)}
                    />
                  ),
                }
              : column
          )}
          rows={transfer.lines}
          rowId={(row) => row.id}
          rowLabel={(row) => itemName(row.variant_id)}
          empty="This transfer has no lines."
        />
      )}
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
