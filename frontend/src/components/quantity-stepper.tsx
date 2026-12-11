import type { FocusEvent, KeyboardEvent, Ref } from "react"
import {
  Delete02Icon,
  MinusSignIcon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { useT } from "@/lib/i18n/i18n"

/** Up to 4 decimals without trailing zeroes, as quantities are typed. */
function formatQuantity(value: number): string {
  return String(Number(value.toFixed(4)))
}

/** The quantity one step away, or null when it would reach zero or below. */
function stepQuantity(value: string, direction: 1 | -1): string | null {
  const current = Number(value.trim())
  const base = Number.isFinite(current) ? current : 0
  const next = base + direction
  return next > 0 ? formatQuantity(next) : null
}

/**
 * A quantity field with decrease and increase buttons on either side, and
 * the Up and Down arrow keys stepping by one. Typing stays free (measured
 * stock takes decimals); the caller validates and saves. Steps never go to
 * zero or below.
 */
export function QuantityStepper({
  id,
  label,
  value,
  onValueChange,
  onStep,
  onBlur,
  onKeyDown,
  readOnly,
  disabled,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  size = "default",
}: {
  id: string
  /**
   * `compact`: a small raised pill (about 104px wide, 32px tall, 36px on a
   * phone) for a row inside an open cart line (owner direction, 11 Dec 2026).
   */
  size?: "default" | "compact"
  /** The item's name, for the field's and buttons' accessible names. */
  label: string
  value: string
  onValueChange: (value: string) => void
  /** Called with the new value after a button or arrow-key step. */
  onStep?: (value: string) => void
  onBlur?: (event: FocusEvent<HTMLInputElement>) => void
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
  readOnly?: boolean
  disabled?: boolean
  "aria-invalid"?: boolean
  "aria-describedby"?: string
}) {
  const lower = stepQuantity(value, -1)
  const higher = stepQuantity(value, 1)
  const t = useT()

  function step(next: string | null) {
    if (next === null || readOnly || disabled) return
    onValueChange(next)
    onStep?.(next)
  }

  const group = (
    <InputGroup data-disabled={disabled || undefined}>
      <InputGroupAddon align="inline-start">
        <InputGroupButton
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("shell.quantity.decrease", { label })}
          disabled={disabled || readOnly || lower === null}
          onClick={() => step(lower)}
        >
          <HugeiconsIcon icon={MinusSignIcon} aria-hidden="true" />
        </InputGroupButton>
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        aria-label={t("shell.quantity.field", { label })}
        className="text-center"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault()
            step(event.key === "ArrowUp" ? higher : lower)
            return
          }
          onKeyDown?.(event)
        }}
        readOnly={readOnly}
        disabled={disabled}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        inputMode="decimal"
        autoComplete="off"
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("shell.quantity.increase", { label })}
          disabled={disabled || readOnly || higher === null}
          onClick={() => step(higher)}
        >
          <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
  if (size !== "compact") return group
  // The raised pill is drawn by this wrapper; the group inside goes flat.
  return (
    <div className="inline-flex h-9 w-26 rounded-lg bg-foreground/8 md:h-8 [&_[data-slot=input-group]]:h-full [&_[data-slot=input-group]]:border-transparent [&_[data-slot=input-group]]:bg-transparent! [&_[data-slot=input-group]]:shadow-none [&_[data-slot=input-group]]:before:hidden">
      {group}
    </div>
  )
}

/**
 * A count with decrease and increase buttons and no typing, for a card
 * that already holds the item (Sell cards, owner decision 4 Dec 2026): Add
 * turns into this in place. At one, decrease becomes Remove. It fills its
 * row, so the buttons stay a full touch size on a two-column phone grid.
 * `counts` names something counted that is not a quantity (Sell's Guests):
 * its buttons read "One fewer" and "One more", and `min` is where − stops.
 */
export function CountStepper({
  label,
  count,
  onStep,
  disabled,
  addDisabled,
  removes = true,
  min = 1,
  counts = false,
  size = "default",
  ref,
}: {
  /** The item's name, for the group's and buttons' accessible names. */
  label: string
  /** What shows between the buttons; text that is not a number is below `min`. */
  count: string
  onStep: (direction: 1 | -1) => void
  disabled?: boolean
  /** Only + is off (a sold-out item): − can still lower or remove it. */
  addDisabled?: boolean
  /**
   * Whether stepping down from one removes the item (a card's line). A
   * count still being chosen (an add-on panel's) stops at `min` instead.
   */
  removes?: boolean
  /** Where − stops when it does not remove. */
  min?: number
  /** Names a count, not an item's quantity, for screen readers. */
  counts?: boolean
  /** `field`: as tall as an input, beside form fields. */
  size?: "default" | "field"
  ref?: Ref<HTMLDivElement>
}) {
  const t = useT()
  const atOne = Number(count) <= 1
  const atMin = !(Number(count) > min)
  const last = removes && atOne
  const names = counts
    ? {
        field: t("shell.count.field", { label }),
        decrease: t("shell.count.decrease", { label }),
        increase: t("shell.count.increase", { label }),
      }
    : {
        field: t("shell.quantity.field", { label }),
        decrease: t("shell.quantity.decrease", { label }),
        increase: t("shell.quantity.increase", { label }),
      }
  return (
    <div
      ref={ref}
      role="group"
      aria-label={names.field}
      data-slot="count-stepper"
      data-size={size}
      className={
        size === "field"
          ? "flex h-9 w-full min-w-0 items-center justify-between rounded-lg border border-input bg-background md:h-8"
          : "flex h-8 w-full min-w-0 items-center justify-between rounded-lg border border-input bg-background md:h-7"
      }
    >
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={
          last ? t("shell.quantity.remove", { label }) : names.decrease
        }
        disabled={disabled || (atMin && !removes)}
        onClick={() => onStep(-1)}
      >
        <HugeiconsIcon
          icon={last ? Delete02Icon : MinusSignIcon}
          aria-hidden="true"
        />
      </Button>
      <span
        aria-live="polite"
        className="min-w-0 truncate text-sm font-medium tabular-nums"
      >
        {count}
      </span>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={names.increase}
        disabled={disabled || addDisabled}
        onClick={() => onStep(1)}
      >
        <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
      </Button>
    </div>
  )
}
