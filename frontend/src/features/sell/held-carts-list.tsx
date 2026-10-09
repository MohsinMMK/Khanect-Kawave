import { useHeldCartPages } from "./use-held-cart-pages"
import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { discardPosHeldCart } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { PosHeldCartSummary } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { ErrorAlert } from "@/components/query-state"
import { MoneyText } from "@/components/money-text"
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
      {pages.isError ? (
        <>
          <ErrorAlert error={pages.error} />
          <Button variant="outline" onClick={() => void pages.refetch()}>
            Reload held sales
          </Button>
        </>
      ) : null}
      {!pages.isPending && !pages.isError && items.length === 0 ? (
        <Empty kind="nothing-yet">
          <EmptyHeader>
            <EmptyTitle>No held sales yet</EmptyTitle>
            <EmptyDescription>
              Hold a cart to save it here and return to it later.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      <ul className="flex min-w-0 flex-col gap-4">
        {items.map((cart) => (
          <li
            key={cart.id}
            className="flex min-w-0 flex-col gap-2 border-b pb-4"
          >
            <p className="font-medium break-words">
              {cart.party_name ?? "Walk-in customer"}
            </p>
            <p className="text-sm text-muted-foreground">
              {cart.line_count} {cart.line_count === 1 ? "line" : "lines"} ·
              Estimated subtotal{" "}
              {cart.estimated_gross ? (
                <MoneyText value={cart.estimated_gross} />
              ) : (
                "Unavailable"
              )}
            </p>
            {booksRole ? (
              <p className="text-sm text-muted-foreground">
                Held by {cart.created_by_name}
              </p>
            ) : null}
            <time
              dateTime={cart.created_at}
              className="text-sm text-muted-foreground"
            >
              {new Date(cart.created_at).toLocaleString("en-QA", {
                timeZone: "Asia/Qatar",
              })}
            </time>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={locked || deletion.isPending}
                onClick={() => {
                  if (!isLocked()) onResume(cart.id)
                }}
              >
                Resume
              </Button>
              <Button
                variant="outline"
                disabled={locked || deletion.isPending}
                onClick={() => {
                  if (!isLocked()) {
                    deletion.reset()
                    setDiscard(cart)
                  }
                }}
              >
                Discard
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {pages.hasNextPage ? (
        <Button
          variant="outline"
          disabled={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          {pages.isFetchingNextPage ? "Loading…" : "Load more"}
        </Button>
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
              Remove it from Held. Its history stays saved. Nothing will be
              posted.{" "}
              {discard?.id === activeId
                ? "This also clears the current resumed sale."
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
