import { Link } from "@tanstack/react-router"

import { MoneyText } from "@/components/money-text"
import { PeriodField } from "@/components/period-field"
import { ErrorAlert } from "@/components/query-state"
import { SettlementFields } from "@/components/settlement-fields"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { QuoteRevisionPanel } from "@/features/sales/quote-revision-panel"
import { SalesReservationsPanel } from "@/features/sales/sales-reservations-panel"
import { settlementsDraftTotal, type SettlementDraft } from "@/lib/settlement"
import type { AuthUser, SalesWorkItem } from "@/lib/types"
import { QuotePlanningHeader } from "./quote-planning-header"
import { kindLabel, statusLabel } from "./quote-lines"

export type QuoteTransition = {
  action: "issue" | "accept" | "cancel"
  priceAction?: "refresh" | "keep"
}

export type RevisionAvailability = "frozen" | "legacy" | "unknown"

/** Fulfillment draft and its derived validity, owned by the workspace. */
export type QuoteFulfillmentDraft = {
  periodId: string
  onPeriodChange: (periodId: string) => void
  quantities: Record<string, string>
  onQuantityChange: (lineId: string, quantity: string) => void
  settlement: SettlementDraft
  onSettlementChange: (settlement: SettlementDraft) => void
  reviewing: boolean
  onReviewingChange: (reviewing: boolean) => void
  total: string
  settlementMatches: boolean
  valid: boolean
  posting: boolean
  onPost: () => void
}

/**
 * Saved planned-sale detail: captured/current comparison, lifecycle actions,
 * quote revisions, reservations and the fulfillment posting boundary.
 */
export function QuoteDetailView({
  selected,
  user,
  canAccept,
  busy,
  isLocked,
  actionError,
  revisionAvailability,
  onRevisionAvailability,
  onBack,
  onEdit,
  onTransition,
  onRefreshSelected,
  onReloadSelected,
  fulfillment,
}: {
  selected: SalesWorkItem
  user: AuthUser | null | undefined
  canAccept: boolean
  busy: boolean
  /** True while a detail request is in flight; checked synchronously. */
  isLocked: () => boolean
  actionError: unknown
  revisionAvailability: RevisionAvailability | null
  onRevisionAvailability: (availability: RevisionAvailability) => void
  onBack: () => void
  onEdit: () => void
  onTransition: (transition: QuoteTransition) => void
  onRefreshSelected: () => void
  onReloadSelected: () => Promise<void>
  fulfillment: QuoteFulfillmentDraft
}) {
  const canFulfill =
    selected.status === "accepted" || selected.status === "partially_fulfilled"
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <QuotePlanningHeader
        title={selected.work_number}
        description={`${kindLabel(selected.kind)} · ${statusLabel(selected.status)}`}
        action={
          <Button
            type="button"
            variant="outline"
            aria-label="Back to list"
            size="header-action"
            disabled={busy}
            onClick={() => {
              if (!isLocked()) onBack()
            }}
          >
            <span className="md:hidden">Back</span>
            <span className="hidden md:inline">Back to list</span>
          </Button>
        }
      />
      {actionError ? <ErrorAlert error={actionError} /> : null}
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-6">
        <Alert>
          <AlertTitle>Non-reserving workflow</AlertTitle>
          <AlertDescription>
            Saving or accepting this work does not reserve stock and does not
            post accounting. Availability is guaranteed only when a fulfillment
            sale posts.
          </AlertDescription>
        </Alert>
        {selected.has_price_changes || selected.has_availability_changes ? (
          <Alert variant="destructive">
            <AlertTitle>
              {selected.status === "draft" || selected.status === "issued"
                ? "Current catalog differs"
                : "Live conditions changed"}
            </AlertTitle>
            <AlertDescription>
              {selected.status === "draft" || selected.status === "issued"
                ? "Review every highlighted line. Acceptance requires an explicit choice to keep the captured prices or refresh to current prices."
                : "The accepted snapshot remains fixed. Availability is checked again when a fulfillment posts."}
              {(selected.status === "draft" || selected.status === "issued") &&
              selected.has_availability_changes ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={onRefreshSelected}
                >
                  Refresh current conditions
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}
        <Card>
          <CardHeader>
            <CardTitle>{selected.party_name ?? "Walk-in customer"}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-4">
              <div className="overflow-x-auto">
                <Table className="w-full min-w-[720px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead>Captured</TableHead>
                      <TableHead>Current</TableHead>
                      <TableHead>Remaining</TableHead>
                      <TableHead>Availability</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selected.lines.map((line) => (
                      <TableRow key={line.id}>
                        <TableCell wrap>
                          <div className="font-medium">{line.item_name}</div>
                          <div className="text-muted-foreground">
                            {line.sku ?? line.kind}
                          </div>
                        </TableCell>
                        <TableCell>
                          <MoneyText value={line.unit_price} />
                        </TableCell>
                        <TableCell
                          tone={line.price_changed ? "destructive" : "default"}
                        >
                          {line.current_unit_price ? (
                            <MoneyText value={line.current_unit_price} />
                          ) : (
                            "No saved price"
                          )}
                        </TableCell>
                        <TableCell>
                          {line.remaining_quantity}{" "}
                          {line.base_unit_symbol ?? ""}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              line.available ? "secondary" : "destructive"
                            }
                          >
                            {line.available
                              ? "Available now"
                              : (line.availability_reason ?? "Unavailable")}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm text-muted-foreground">
                  Version {selected.version} · Updated{" "}
                  {new Date(selected.updated_at).toLocaleString()}
                </span>
                <strong>
                  Captured total <MoneyText value={selected.total} />
                </strong>
              </div>
              {selected.keep_preview || selected.refresh_preview ? (
                <div className="flex flex-col gap-1 text-sm" aria-live="polite">
                  {selected.keep_preview ? (
                    <div>
                      Accept captured prices: gross{" "}
                      <MoneyText value={selected.keep_preview.gross} /> ·
                      discount{" "}
                      <MoneyText value={selected.keep_preview.discount} /> · net{" "}
                      <MoneyText value={selected.keep_preview.net} />
                    </div>
                  ) : null}
                  {selected.refresh_preview ? (
                    <div>
                      Refresh prices and accept: gross{" "}
                      <MoneyText value={selected.refresh_preview.gross} /> ·
                      discount{" "}
                      <MoneyText value={selected.refresh_preview.discount} /> ·
                      net <MoneyText value={selected.refresh_preview.net} />
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </CardContent>
        </Card>
        <div className="flex flex-wrap gap-2">
          {selected.status === "draft" ? (
            <Button variant="outline" onClick={onEdit}>
              Edit draft
            </Button>
          ) : null}
          {selected.kind === "quotation" &&
          selected.status === "draft" &&
          !user?.capabilities?.includes("sales_document_issue") ? (
            <Button
              onClick={() => {
                onTransition({ action: "issue" })
              }}
            >
              Issue quotation
            </Button>
          ) : null}
          {canAccept &&
          ((selected.kind === "quotation" &&
            selected.status === "issued" &&
            (!user?.capabilities?.includes("sales_document_issue") ||
              revisionAvailability === "legacy")) ||
            (selected.kind === "sales_order" &&
              selected.status === "draft")) ? (
            <>
              <Button
                disabled={selected.has_availability_changes}
                onClick={() => {
                  onTransition({ action: "accept", priceAction: "keep" })
                }}
              >
                {selected.keep_preview
                  ? `Accept captured prices · QAR ${selected.keep_preview.net}`
                  : "Accept captured prices"}
              </Button>
              {selected.has_price_changes &&
              selected.lines
                .filter((line) => line.price_changed)
                .every((line) => line.current_unit_price !== null) ? (
                <Button
                  variant="outline"
                  disabled={selected.has_availability_changes}
                  onClick={() => {
                    onTransition({ action: "accept", priceAction: "refresh" })
                  }}
                >
                  {selected.refresh_preview
                    ? `Refresh prices and accept · QAR ${selected.refresh_preview.net}`
                    : "Refresh prices and accept"}
                </Button>
              ) : null}
            </>
          ) : null}
          {!(["fulfilled", "cancelled"] as string[]).includes(
            selected.status
          ) ? (
            <Button
              variant="outline"
              onClick={() => {
                onTransition({ action: "cancel" })
              }}
            >
              Cancel
            </Button>
          ) : null}
        </div>
        {selected.kind === "quotation" &&
        user?.capabilities?.includes("sales_document_read") ? (
          <QuoteRevisionPanel
            key={selected.id}
            work={selected}
            canApprove={canAccept}
            canIssue={user.capabilities.includes("sales_document_issue")}
            canSend={user.capabilities.includes("delivery_request")}
            canExport={user.capabilities.includes("document_export")}
            onChanged={onReloadSelected}
            onAvailability={onRevisionAvailability}
          />
        ) : null}
        <SalesReservationsPanel
          work={selected}
          canReserve={canAccept}
          onChanged={onRefreshSelected}
        />
        {canFulfill ? (
          <Card>
            <CardHeader>
              <CardTitle>Post a fulfillment sale</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-5">
                <Alert>
                  <AlertTitle>Posting boundary</AlertTitle>
                  <AlertDescription>
                    This is the only step that reduces stock and posts the sale
                    to accounting. Partial quantities stay open on the order.
                  </AlertDescription>
                </Alert>
                {fulfillment.reviewing ? (
                  <div className="flex flex-col gap-4">
                    <Alert>
                      <AlertTitle>
                        Ready to post QAR {fulfillment.total}
                      </AlertTitle>
                      <AlertDescription>
                        Confirming creates the sale, reduces stock, and posts
                        its settlement and accounting entries. This cannot be
                        edited as a draft afterward.
                      </AlertDescription>
                    </Alert>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        onClick={() => {
                          if (!isLocked()) fulfillment.onReviewingChange(false)
                        }}
                      >
                        Back to payment
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() => {
                          fulfillment.onPost()
                        }}
                      >
                        {fulfillment.posting
                          ? "Posting…"
                          : "Confirm and post fulfillment"}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <PeriodField
                      id="sales-work-period"
                      value={fulfillment.periodId}
                      onChange={fulfillment.onPeriodChange}
                    />
                    <div className="grid gap-3">
                      {selected.lines
                        .filter((line) => Number(line.remaining_quantity) > 0)
                        .map((line) => (
                          <Field key={line.id}>
                            <FieldLabel htmlFor={`fulfill-${line.id}`}>
                              {line.item_name} · up to {line.remaining_quantity}
                            </FieldLabel>
                            <FieldDescription>
                              {line.fulfillment_value_mode ===
                              "legacy_per_movement"
                                ? "Legacy order: each movement uses historical per-movement rounding."
                                : line.remaining_net_entitlement !== null &&
                                    line.remaining_net_entitlement !== undefined
                                  ? `Frozen net remaining: QAR ${line.remaining_net_entitlement}${line.fulfilled_net_entitlement ? ` · already fulfilled QAR ${line.fulfilled_net_entitlement}` : ""}`
                                  : `Frozen gross remaining: QAR ${line.remaining_amount ?? line.line_amount}`}
                            </FieldDescription>
                            <Input
                              id={`fulfill-${line.id}`}
                              inputMode="decimal"
                              value={fulfillment.quantities[line.id] ?? ""}
                              onChange={(event) =>
                                fulfillment.onQuantityChange(
                                  line.id,
                                  event.target.value
                                )
                              }
                              placeholder="0"
                            />
                          </Field>
                        ))}
                    </div>
                    <SettlementFields
                      value={fulfillment.settlement}
                      onChange={fulfillment.onSettlementChange}
                      allowOnAccount={Boolean(selected.party_id)}
                      showCashSession
                    />
                    {!fulfillment.settlementMatches &&
                    settlementsDraftTotal(
                      fulfillment.settlement,
                      Boolean(selected.party_id)
                    ) !== "0.00" ? (
                      <p className="text-sm text-destructive">
                        Settlement must equal QAR {fulfillment.total}.
                      </p>
                    ) : null}
                    <Button
                      disabled={
                        !fulfillment.valid || !fulfillment.settlementMatches
                      }
                      onClick={() => {
                        if (!isLocked()) fulfillment.onReviewingChange(true)
                      }}
                    >
                      Review fulfillment
                    </Button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        ) : null}
        {selected.fulfillments.length ? (
          <Card>
            <CardHeader>
              <CardTitle>Posted invoices</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-2">
                {selected.fulfillments.map((item) => (
                  <Link
                    key={item.id}
                    to="/documents/$documentId"
                    params={{ documentId: item.document_id }}
                    aria-disabled={busy || undefined}
                    tabIndex={busy ? -1 : undefined}
                    onClick={(event) => {
                      if (isLocked()) event.preventDefault()
                    }}
                    className="flex items-center justify-between rounded-lg border p-3 hover:bg-muted"
                  >
                    <span>{item.document_number}</span>
                    <MoneyText value={item.total} />
                  </Link>
                ))}
              </div>
            </CardContent>
          </Card>
        ) : null}
      </fieldset>
    </div>
  )
}
