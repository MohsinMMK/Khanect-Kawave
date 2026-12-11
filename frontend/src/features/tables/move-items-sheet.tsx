import { useId, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { CountStepper } from "@/components/quantity-stepper"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { optionsSummary } from "@/features/sell/item-options"
import { resumeHeldCart } from "@/features/sell/held-cart-content"
import { SellTablePicker } from "@/features/sell/sell-table-picker"
import { heldOrderName } from "@/features/sell/table-plan"
import { fetchPosHeldCart, movePosHeldItems } from "@/lib/api"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { PosHeldCartSummary } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { splits } from "./tables-model"

const NEW_ORDER = "new"

/** Moves an order's items to another order (a merge, when all go) or a new one. */
export function MoveItemsSheet({
  order,
  orders,
  onClose,
}: {
  order: PosHeldCartSummary | null
  orders: readonly PosHeldCartSummary[]
  onClose: () => void
}) {
  // Kept while the sheet animates out.
  const [shown, setShown] = useState(order)
  if (order && order !== shown) setShown(order)
  return shown ? (
    <MoveItems
      key={shown.id}
      open={order !== null}
      order={shown}
      others={orders.filter((other) => other.id !== shown.id)}
      onClose={onClose}
      onClosed={() => setShown(null)}
    />
  ) : null
}

function MoveItems({
  open,
  order,
  others,
  onClose,
  onClosed,
}: {
  open: boolean
  order: PosHeldCartSummary
  others: readonly PosHeldCartSummary[]
  onClose: () => void
  onClosed: () => void
}) {
  const id = useId()
  const queryClient = useQueryClient()
  // Read when the sheet opens; a change elsewhere meanwhile is refused.
  const cart = useQuery({
    queryKey: [...keys.posHeldCarts, "move", order.id],
    queryFn: async () => {
      const view = await fetchPosHeldCart(order.id)
      const { lines } = await resumeHeldCart(view, queryClient)
      return { view, lines }
    },
    gcTime: 0,
    staleTime: Infinity,
  })
  /** How many of each line move. */
  const [moved, setMoved] = useState<Readonly<Record<string, number>>>({})
  const [target, setTarget] = useState("")
  const [table, setTable] = useState("")
  const [newKey] = useState(() => newIdempotencyKey("move-items"))
  const rows = (cart.data?.view.content.lines ?? []).map((line, index) => {
    const shown = cart.data?.lines[index]
    return {
      id: line.client_line_id,
      label: shown?.label ?? "Item",
      options: shown?.kind === "accessory" ? optionsSummary(shown.options) : "",
      count: splits(line) ? Number(line.quantity) : 1,
      amount: line.kind === "accessory" ? (line.quantity ?? "") : "1",
    }
  })
  const chosen = rows.filter((row) => moved[row.id])
  const all =
    rows.length > 0 && rows.every((row) => moved[row.id] === row.count)
  const other = others.find((entry) => entry.id === target)
  const move = useBusinessMutation({
    mutationFn: () =>
      movePosHeldItems(order.id, {
        expected_version: cart.data!.view.version,
        lines: chosen.map((row) => ({
          client_line_id: row.id,
          ...(moved[row.id] === row.count
            ? {}
            : { quantity: String(moved[row.id]) }),
        })),
        to: other
          ? {
              kind: "order",
              held_cart_id: other.id,
              expected_version: other.version,
            }
          : {
              kind: "new",
              idempotency_key: newKey,
              ...(table.trim() ? { table_label: table.trim() } : {}),
            },
      }),
    onSuccess: ({ to }) => {
      const name = to.order_number ? `#${to.order_number}` : "the order"
      toast.success(all ? "Orders joined" : "Items moved", {
        description: `They are on ${other ? heldOrderName(other) : name} now.`,
      })
      onClose()
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.posHeldCarts }),
        queryClient.invalidateQueries({ queryKey: keys.kitchen }),
      ]),
  })
  const set = (row: string, count: number) =>
    setMoved((current) => ({ ...current, [row]: count }))
  const splitsAll = target === NEW_ORDER && all

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onCloseComplete={onClosed}
      title={`Move items from ${heldOrderName(order)}`}
      pending={move.isPending}
      form={{
        onSubmit: (event) => {
          event.preventDefault()
          if (chosen.length && (other || target === NEW_ORDER) && !splitsAll)
            move.mutate()
        },
      }}
      footer={(close) => (
        <>
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={
              !chosen.length ||
              !(other || target === NEW_ORDER) ||
              splitsAll ||
              move.isPending
            }
          >
            {move.isPending ? "Moving…" : all ? "Join orders" : "Move items"}
          </Button>
        </>
      )}
    >
      <QueryGate
        isPending={cart.isPending}
        error={cart.error}
        onRetry={() => void cart.refetch()}
        isRetrying={cart.isFetching}
        errorTitle="Could not open this order"
      >
        <div className="flex flex-col gap-4">
          <fieldset className="flex min-w-0 flex-col" disabled={move.isPending}>
            <legend className="sr-only">Items to move</legend>
            <label className="flex min-h-10 items-center gap-3 text-sm text-muted-foreground">
              <Checkbox
                checked={all}
                onCheckedChange={(checked) =>
                  setMoved(
                    checked
                      ? Object.fromEntries(
                          rows.map((row) => [row.id, row.count])
                        )
                      : {}
                  )
                }
              />
              All items
            </label>
            {rows.map((row) => (
              <div
                key={row.id}
                className="flex min-h-12 min-w-0 items-center gap-3 border-t py-2"
              >
                <label className="flex min-w-0 flex-1 items-center gap-3 text-sm">
                  <Checkbox
                    checked={Boolean(moved[row.id])}
                    onCheckedChange={(checked) =>
                      set(row.id, checked ? row.count : 0)
                    }
                  />
                  <span className="flex min-w-0 flex-col">
                    <bdi dir="auto" className="truncate">
                      {row.label}
                    </bdi>
                    {row.options ? (
                      <span className="truncate text-xs text-muted-foreground">
                        {row.options}
                      </span>
                    ) : null}
                  </span>
                </label>
                {row.count > 1 && moved[row.id] ? (
                  <div className="w-28 shrink-0">
                    <CountStepper
                      label={row.label}
                      count={String(moved[row.id])}
                      removes={false}
                      addDisabled={moved[row.id]! >= row.count}
                      onStep={(direction) =>
                        set(
                          row.id,
                          Math.min(
                            row.count,
                            Math.max(1, (moved[row.id] ?? 1) + direction)
                          )
                        )
                      }
                    />
                  </div>
                ) : null}
                <span className="w-10 shrink-0 text-end text-sm text-muted-foreground tabular-nums">
                  × {row.amount}
                </span>
              </div>
            ))}
          </fieldset>
          <Field>
            <FieldLabel htmlFor={`${id}-to`}>Move to</FieldLabel>
            <AppSelect
              id={`${id}-to`}
              value={target}
              placeholder="Choose an order"
              disabled={move.isPending}
              onChange={setTarget}
              options={[
                { value: NEW_ORDER, label: "New order" },
                ...others.map((entry) => ({
                  value: entry.id,
                  label: heldOrderName(entry),
                })),
              ]}
            />
          </Field>
          {target === NEW_ORDER &&
          (order.order_type ?? "dine_in") === "dine_in" ? (
            <Field>
              <FieldLabel htmlFor={`${id}-table`}>Table</FieldLabel>
              <SellTablePicker
                id={`${id}-table`}
                value={table || (order.table_label ?? "")}
                disabled={move.isPending}
                onChange={setTable}
              />
            </Field>
          ) : null}
          {splitsAll ? (
            <p role="status" className="text-sm text-muted-foreground">
              Leave at least one item on this order.
            </p>
          ) : null}
          {move.error ? <ErrorAlert error={move.error} /> : null}
        </div>
      </QueryGate>
    </FormSheet>
  )
}
