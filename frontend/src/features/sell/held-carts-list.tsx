import { useHeldCartPages } from "./use-held-cart-pages"
import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { discardPosHeldCart } from "@/lib/api"
import { formatCount } from "@/lib/money"
import { formatQatarPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import type { PosHeldCartSummary } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"
import { HugeiconsIcon } from "@hugeicons/react"
import { ShoppingCart01Icon } from "@hugeicons/core-free-icons"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ErrorAlert } from "@/components/query-state"
import { IconTile } from "@/components/icon-tile"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { StatusDot } from "@/components/register-cells"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog"

export function HeldCartsList({
  booksRole,
  locked,
  isLocked,
  activeId,
  activeVersion,
  onResume,
  onDiscarded,
}: {
  booksRole: boolean
  locked: boolean
  isLocked: () => boolean
  activeId?: string
  /** The open cart's newest acknowledged version (after a CAS save). */
  activeVersion?: number
  onResume: (id: string) => void
  onDiscarded?: (id: string) => void
}) {
  const pages = useHeldCartPages(true)
  const queryClient = useQueryClient()
  const [discard, setDiscard] = useState<PosHeldCartSummary | null>(null)
  const deletion = useBusinessMutation({
    mutationFn: (cart: PosHeldCartSummary) =>
      discardPosHeldCart(
        cart.id,
        cart.id === activeId && activeVersion !== undefined
          ? activeVersion
          : cart.version
      ),
    onSuccess: async (_result, cart) => {
      setDiscard(null)
      onDiscarded?.(cart.id)
      await queryClient.invalidateQueries({ queryKey: keys.posHeldCarts })
    },
  })
  const items = pages.data?.pages.flatMap((page) => page.items) ?? []
  // A failed Load more keeps the held sales already shown on screen.
  const loadFailed = pages.isError && !pages.isFetchNextPageError
  const actionsLocked = locked || deletion.isPending
  const columns: RecordsTableColumn<PosHeldCartSummary>[] = [
    {
      id: "customer",
      header: "Customer",
      cell: (cart) => (
        <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68">
          <IconTile size="sm">
            <HugeiconsIcon icon={ShoppingCart01Icon} aria-hidden="true" />
          </IconTile>
          <bdi
            className="min-w-0 truncate"
            title={cart.party_name ?? undefined}
          >
            {cart.party_name ?? "Walk-in customer"}
          </bdi>
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      kind: "status",
      hideOnMobile: true,
      // The sale on screen came from this held sale; discarding it clears it.
      cell: (cart) =>
        cart.id === activeId ? (
          <StatusDot tone="primary">On screen</StatusDot>
        ) : (
          <StatusDot tone="muted">Held</StatusDot>
        ),
    },
    {
      id: "lines",
      header: "Lines",
      numeric: true,
      hideOnMobile: true,
      cell: (cart) =>
        `${cart.line_count} ${cart.line_count === 1 ? "line" : "lines"}`,
    },
    {
      id: "subtotal",
      header: "Estimated subtotal",
      numeric: true,
      width: "money",
      cell: (cart) =>
        cart.estimated_gross ? (
          <MoneyText value={cart.estimated_gross} />
        ) : (
          "Unavailable"
        ),
    },
    ...(booksRole
      ? [
          {
            id: "heldBy",
            header: "Held by",
            hideOnMobile: true,
            cell: (cart: PosHeldCartSummary) => (
              <bdi className="truncate">{cart.created_by_name}</bdi>
            ),
          },
        ]
      : []),
    {
      id: "heldOn",
      header: "Held on",
      hideOnMobile: true,
      cell: (cart) => (
        <time dateTime={cart.created_at}>
          {formatQatarPostedOn(cart.created_at)}
        </time>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      kind: "actions",
      cell: (cart) => (
        <span className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={actionsLocked}
            onClick={() => {
              if (!isLocked()) onResume(cart.id)
            }}
          >
            Resume
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={actionsLocked}
            onClick={() => {
              if (!isLocked()) {
                deletion.reset()
                setDiscard(cart)
              }
            }}
          >
            Discard
          </Button>
        </span>
      ),
    },
  ]
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-label="Held sales">
      <p className="text-sm text-muted-foreground">
        {booksRole ? "Everyone’s held sales" : "Your held sales"}
      </p>
      {pages.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : null}
      {loadFailed ? (
        <>
          <ErrorAlert error={pages.error} />
          <Button variant="outline" onClick={() => void pages.refetch()}>
            Reload held sales
          </Button>
        </>
      ) : null}
      {!pages.isPending && !loadFailed ? (
        <RecordsTable
          fit={false}
          density="register"
          rows={items}
          columns={columns}
          caption="Held sales"
          emptyKind="nothing-yet"
          emptyTitle="No held sales yet"
          emptyDescription="Hold a sale to save it here and come back to it later."
          selectedRowId={activeId}
          columnFit
          pinFirstColumn
          footer={heldTotal(items.length, Boolean(pages.hasNextPage))}
        />
      ) : null}
      <LoadMoreRecords
        hasMore={Boolean(pages.hasNextPage)}
        pending={pages.isFetchingNextPage}
        label="Load more held sales"
        pendingLabel="Loading held sales…"
        onLoad={() => void pages.fetchNextPage()}
      />
      {pages.isFetchNextPageError ? (
        <p role="alert" className="text-sm text-destructive">
          More held sales could not be loaded. Use Load more held sales to
          retry.
        </p>
      ) : null}
      <AlertDialog
        open={discard !== null}
        onOpenChange={(next) => {
          if (!next && !deletion.isPending) setDiscard(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this held sale?</AlertDialogTitle>
            <AlertDialogDescription>
              It will no longer appear under Held sales. Nothing is sold or
              charged.{" "}
              {discard?.id === activeId
                ? "This also clears the sale on screen."
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deletion.error ? (
            <>
              <ErrorAlert error={deletion.error} />
              <Button
                variant="outline"
                disabled={deletion.isPending}
                onClick={() => {
                  setDiscard(null)
                  void pages.refetch()
                }}
              >
                Reload held sales
              </Button>
            </>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletion.isPending}>
              Keep held sale
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={locked || deletion.isPending}
              onClick={(event) => {
                event.preventDefault()
                if (discard && !isLocked()) deletion.mutate(discard)
              }}
            >
              {deletion.isPending ? "Discarding…" : "Discard held sale"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

/** The table's total line; more pages make the count a lower bound. */
function heldTotal(count: number, more: boolean) {
  const shown = `${formatCount(count)}${more ? "+" : ""}`
  return `Total: ${shown} held ${count === 1 && !more ? "sale" : "sales"}`
}
