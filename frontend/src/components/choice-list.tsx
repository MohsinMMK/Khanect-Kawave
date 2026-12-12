import {
  cloneElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { cn } from "cn"

import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Radio, RadioGroup } from "@/components/ui/radio-group"

/**
 * A question's answers, one per row (owner decision, 11 Dec 2026): a picture,
 * a name and a chevron where one tap answers the question and moves on
 * (`ChoiceRow`), or a radio where the answer is kept and a later button
 * moves on (`ChoiceRadioGroup`). Rows are at least 56px tall; a hint makes
 * one taller.
 */
export function ChoiceList({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    // A row whose button is disabled (an answer still loading) is dimmed
    // here, as the Item primitive has no disabled look of its own.
    <ul
      aria-label={label}
      className="flex min-w-0 flex-col gap-1 *:has-disabled:pointer-events-none *:has-disabled:opacity-64"
    >
      {children}
    </ul>
  )
}

const ROW_CLASS_NAME = "min-h-14 w-full min-w-0 flex-nowrap"

/** The picture, name and hint of a row. */
function ChoiceRowText({
  leading,
  label,
  hint,
}: {
  leading?: ReactNode
  label: string
  hint?: ReactNode
}) {
  return (
    <>
      {leading ? <ItemMedia className="size-9">{leading}</ItemMedia> : null}
      <ItemContent className="min-w-0">
        <ItemTitle variant="multiline">
          <span className="wrap-anywhere">{label}</span>
        </ItemTitle>
        {hint ? <ItemDescription>{hint}</ItemDescription> : null}
      </ItemContent>
    </>
  )
}

/**
 * A row that answers the question and moves on: a button, or a link when
 * `render` is given. `selected` marks the answer already given.
 */
export function ChoiceRow({
  leading,
  label,
  hint,
  selected,
  render,
  className,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  leading: ReactNode
  label: string
  hint?: ReactNode
  /** The answer already given; leave out where nothing is kept. */
  selected?: boolean
  /** A link (or other element) to render in place of the button. */
  render?: ReactElement
}) {
  return (
    <Item
      size="sm"
      variant={selected ? "muted" : "default"}
      interactive="button"
      data-selected={selected || undefined}
      aria-current={selected ? "true" : undefined}
      className={cn(ROW_CLASS_NAME, className)}
      render={
        render ? (
          cloneElement(render as ReactElement<ComponentProps<"button">>, props)
        ) : (
          <button type="button" {...props} />
        )
      }
    >
      <ChoiceRowText leading={leading} label={label} hint={hint} />
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        size={16}
        aria-hidden="true"
        className="shrink-0 text-muted-foreground rtl:-scale-x-100"
      />
    </Item>
  )
}

/** One question with its answers as radios; the answer is kept until moved on. */
export function ChoiceRadioGroup({
  label,
  value,
  onValueChange,
  disabled,
  children,
}: {
  label: string
  value: string
  onValueChange: (value: string) => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onValueChange(String(next))}
    >
      {/* The rows sit as close as a ChoiceList's; the group's own gap is for
          short radio labels. */}
      <div className="flex flex-col gap-1">{children}</div>
    </RadioGroup>
  )
}

/**
 * One answer of a `ChoiceRadioGroup`: the whole row selects it, and the
 * radio's own dot shows the answer kept.
 */
export function ChoiceRadioRow({
  value,
  leading,
  label,
  hint,
  disabled,
}: {
  value: string
  leading?: ReactNode
  label: string
  hint?: ReactNode
  disabled?: boolean
}) {
  return (
    <Item
      render={<label />}
      size="sm"
      interactive="button"
      className={ROW_CLASS_NAME}
    >
      <ChoiceRowText leading={leading} label={label} hint={hint} />
      <Radio value={value} disabled={disabled} />
    </Item>
  )
}
