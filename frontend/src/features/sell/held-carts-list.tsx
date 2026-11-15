import { useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  LeftToRightListBulletIcon,
  Money03Icon,
  Settings02Icon,
  ShoppingCart01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type {
  DatabaseColumn,
  DatabaseOption,
} from "@/components/database/database-model"
import { databaseTone } from "@/components/database/database-status"
import { IconTile } from "@/components/icon-tile"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { discardPosHeldCart } from "@/lib/api"
import { formatCount } from "@/lib/money"
import { formatQatarPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import type { PosHeldCartSummary } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { useHeldCartPages } from "./use-held-cart-pages"

type Cart = PosHeldCartSummary

/** Where this browser keeps the held sales table's columns. */
const HELD_SALES_STORAGE_KEY = "kawave.held-sales.views.v1"

const heldCartId = (cart: Cart) => cart.id
const heldCartName = (cart: Cart) => cart.party_name ?? "Walk-in customer"

/** The sale on screen came from this held sale; discarding it clears it. */
const HELD_STATUS: readonly DatabaseOption[] = [
  { value: "active", label: "On screen", tone: databaseTone("primary") },
  { value: "held", label: "Held", tone: databaseTone("muted") },
]

/**
 * The held sales table's columns on the shared database: the customer
 * first, then whether the sale is on screen, its size, its estimated
 * subtotal, who held it (books roles see everyone's) and when, and the
 * row's Resume and Discard. Every cell only shows.
 */
function heldColumns({
  booksRole,
  activeId,
  actions,
}: {
  booksRole: boolean
  activeId: string | undefined
  actions: (cart: Cart) => ReactNode
}): DatabaseColumn<Cart>[] {
  const statusOf = (cart: Cart) => (cart.id === activeId ? "active" : "held")
  const linesOf = (cart: Cart) =>
    `${cart.line_count} ${cart.line_count === 1 ? "line" : "lines"}`
  return [
    {
      id: "customer",
      label: "Customer",
      icon: ShoppingCart01Icon,
      width: 240,
      title: true,
      type: "text",
      value: heldCartName,
      cell: (cart, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <IconTile size="sm">
            <HugeiconsIcon icon={ShoppingCart01Icon} aria-hidden="true" />
          </IconTile>
          <DatabaseReadCell wrapped={wrapped}>
            <bdi
              className="min-w-0 truncate"
              title={cart.party_name ?? undefined}
            >
              {heldCartName(cart)}
            </bdi>
          </DatabaseReadCell>
        </span>
      ),
    },
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 130,
      type: "status",
      options: HELD_STATUS,
      value: statusOf,
      cell: (cart, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={statusOf(cart)}
          label="Status"
          options={HELD_STATUS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "lines",
      label: "Lines",
      icon: LeftToRightListBulletIcon,
      width: 100,
      type: "quantity",
      numeric: true,
      value: (cart) => cart.line_count,
      cell: (cart) => (
        <DatabaseReadCell numeric>{linesOf(cart)}</DatabaseReadCell>
      ),
    },
    {
      id: "subtotal",
      label: "Estimated subtotal",
      icon: Money03Icon,
      width: 160,
      type: "money",
      numeric: true,
      money: true,
      value: (cart) =>
        cart.estimated_gross ? Number(cart.estimated_gross) : null,
      cell: (cart) => (
        <DatabaseReadCell numeric>
          {cart.estimated_gross ? (
            <MoneyText value={cart.estimated_gross} />
          ) : (
            "Unavailable"
          )}
        </DatabaseReadCell>
      ),
    },
    ...(booksRole
      ? [
          {
            id: "heldBy",
            label: "Held by",
            icon: UserIcon,
            width: 160,
            type: "text",
            value: (cart: Cart) => cart.created_by_name,
            cell: (cart: Cart, wrapped: boolean) => (
              <DatabaseReadCell wrapped={wrapped}>
                <bdi className="truncate">{cart.created_by_name}</bdi>
              </DatabaseReadCell>
            ),
          } satisfies DatabaseColumn<Cart>,
        ]
      : []),
    {
      id: "heldOn",
      label: "Held on",
      icon: Calendar03Icon,
      width: 170,
      type: "date",
      value: (cart) => cart.created_at,
      cell: (cart) => (
        <DatabaseReadCell>
          <time dateTime={cart.created_at}>
            {formatQatarPostedOn(cart.created_at)}
          </time>
        </DatabaseReadCell>
      ),
    },
    {
      id: "actions",
      label: "Actions",
      icon: Settings02Icon,
      width: 200,
      noRules: true,
      value: () => null,
      cell: (cart) => <DatabaseReadCell>{actions(cart)}</DatabaseReadCell>,
    },
  ]
}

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
  const [discard, setDiscard] = useState<Cart | null>(null)
  const deletion = useBusinessMutation({
    mutationFn: (cart: Cart) =>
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
  const columns = heldColumns({
    booksRole,
    activeId,
    actions: (cart) => (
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
  })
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
        <DatabaseInlineTable
          label="Held sales"
          storageKey={HELD_SALES_STORAGE_KEY}
          columns={columns}
          rows={items}
          rowId={heldCartId}
          rowLabel={heldCartName}
          empty="No held sales yet. Hold a sale to save it here and come back to it later."
          footer={heldTotal(items.length, Boolean(pages.hasNextPage))}
          stackOnPhones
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
