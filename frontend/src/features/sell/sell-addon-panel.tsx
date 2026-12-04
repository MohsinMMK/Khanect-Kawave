import { useEffect, useId, useRef, type ReactNode } from "react"

import { CountStepper } from "@/components/quantity-stepper"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { RecordPanel } from "@/components/ui/record-panel"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  addMoney,
  formatMoney,
  moneyEqual,
  multiplyMoneyByQuantity,
  zeroMoney,
} from "@/lib/money"
import type { OptionGroup } from "@/lib/types"

import {
  addonsComplete,
  chosenOptions,
  groupNeeds,
  groupRule,
  optionsTotal,
  type AddonDraft,
  type CartLineOption,
} from "./item-options"

const NONE = "__none__"

/**
 * A made-to-order item's add-ons on Sell (owner decisions D3, 2 Dec, and
 * 4 Dec 2026): the panel grows in place under the card, key or form that
 * asked for it, never as a pop-up. Each group is a row of chips: one choice
 * (with None while it is optional) or several up to the group's limit, each
 * with what it adds. A card's panel also offers its sizes and how many to
 * add. Escape or Cancel closes it; Add to sale stays until every required
 * group is chosen. A cart line's panel changes the line's add-ons in place
 * and saves them instead. The draft lives with the page, so scrolling the panel out
 * of view and back keeps the choices.
 */
export function SellAddonPanel({
  id,
  title,
  basePrice,
  groups,
  draft,
  onDraftChange,
  sizes,
  withQuantity = false,
  autoFocus = true,
  onFocused,
  confirmLabel = "Add to sale",
  fixedQuantity = "1",
  message,
  onCancel,
  onConfirm,
  className,
}: {
  /** The panel's id, for the button that opened it (aria-controls). */
  id: string
  /** The item's name with its size. */
  title: string
  /** One unit's own price, or null while it has none. */
  basePrice: string | null
  groups: readonly OptionGroup[]
  draft: AddonDraft
  onDraftChange: (draft: AddonDraft) => void
  /** The card's size picker, when the panel belongs to a card. */
  sizes?: ReactNode
  /** Whether staff choose how many to add here. */
  withQuantity?: boolean
  /** Whether the panel has just opened, so it takes focus once. */
  autoFocus?: boolean
  /** Called once the new panel has taken focus. */
  onFocused?: () => void
  /** The confirm button's words: Add to sale, or Save for a cart line. */
  confirmLabel?: string
  /** How many the total counts when staff do not choose it here. */
  fixedQuantity?: string
  /** Why the last confirm was refused, shown above the buttons. */
  message?: string | null
  onCancel: () => void
  onConfirm: (options: CartLineOption[], quantity: string) => void
  className?: string
}) {
  const baseId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const chosen = chosenOptions(groups, draft.selected)
  const complete = addonsComplete(groups, draft.selected)
  const quantity = withQuantity ? Math.max(1, draft.quantity) : 1
  const unit = basePrice ? addMoney(basePrice, optionsTotal(chosen)) : null
  const total = unit
    ? multiplyMoneyByQuantity(
        unit,
        withQuantity ? String(quantity) : fixedQuantity
      )
    : null

  // Opening moves focus into the panel and brings it into view, so the
  // keyboard carries on here. A panel drawn again as the grid scrolls back
  // to it leaves focus and the page where they are.
  useEffect(() => {
    const panel = panelRef.current
    if (!panel || !autoFocus) return
    panel.focus({ preventScroll: true })
    panel.scrollIntoView?.({ block: "nearest" })
    onFocused?.()
  }, [autoFocus, onFocused])

  function choose(group: OptionGroup, ids: readonly string[]) {
    onDraftChange({
      ...draft,
      selected: { ...draft.selected, [group.id]: ids },
    })
  }

  return (
    <RecordPanel
      ref={panelRef}
      id={id}
      variant="item"
      padding="default"
      role="region"
      aria-label={`Add-ons for ${title}`}
      tabIndex={-1}
      data-slot="sell-addon-panel"
      className={className}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        // Escape closes the panel, not the page or form around it.
        event.stopPropagation()
        event.preventDefault()
        onCancel()
      }}
    >
      <form
        noValidate
        className="flex flex-col gap-4 outline-none"
        onSubmit={(event) => {
          event.preventDefault()
          if (!complete) {
            onDraftChange({ ...draft, tried: true })
            return
          }
          onConfirm(chosen, String(quantity))
        }}
      >
        <p className="truncate text-sm font-medium">{title}</p>
        {groups.map((group) => {
          const list = draft.selected[group.id] ?? []
          const need = draft.tried ? groupNeeds(group, list) : null
          const labelId = `${baseId}-${group.id}`
          const single = group.max_choices === 1
          const optional = group.min_choices === 0
          const full = list.length >= group.max_choices
          return (
            <div key={group.id} className="flex min-w-0 flex-col gap-2">
              <p id={labelId} className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {group.name}
                </span>{" "}
                · {groupRule(group)}
              </p>
              <ToggleGroup
                aria-labelledby={labelId}
                aria-invalid={need ? true : undefined}
                variant="choice-chip"
                size="choice-chip"
                multiple={!single}
                value={single && optional && !list.length ? [NONE] : [...list]}
                onValueChange={(next: string[]) => {
                  if (single) {
                    const picked = next.find((value) => value !== NONE)
                    // Pressing the chosen chip again keeps it chosen.
                    if (next.length === 0) return
                    choose(group, picked ? [picked] : [])
                    return
                  }
                  if (next.length > group.max_choices) return
                  choose(group, next)
                }}
              >
                {single && optional ? (
                  <ToggleGroupItem value={NONE}>None</ToggleGroupItem>
                ) : null}
                {group.choices.map((choice) => (
                  <ToggleGroupItem
                    key={choice.id}
                    value={choice.id}
                    disabled={!single && full && !list.includes(choice.id)}
                  >
                    {choice.name}
                    {moneyEqual(choice.price, zeroMoney()) ? null : (
                      <span className="text-xs tabular-nums opacity-72">
                        +{formatMoney(choice.price)}
                      </span>
                    )}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              {need ? <FieldError>{need}</FieldError> : null}
            </div>
          )
        })}
        {sizes || withQuantity ? (
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            {sizes ? (
              <div className="flex h-8 min-w-0 items-center md:h-7">
                {sizes}
              </div>
            ) : null}
            {withQuantity ? (
              <div className="flex h-8 min-w-0 items-center md:h-7">
                <CountStepper
                  label={title}
                  count={String(quantity)}
                  removes={false}
                  onStep={(direction) =>
                    onDraftChange({
                      ...draft,
                      quantity: Math.max(1, quantity + direction),
                    })
                  }
                />
              </div>
            ) : null}
          </div>
        ) : null}
        {message ? <FieldError>{message}</FieldError> : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit">
            {confirmLabel}
            {total ? (
              <span className="tabular-nums">· {formatMoney(total)}</span>
            ) : null}
          </Button>
        </div>
      </form>
    </RecordPanel>
  )
}
