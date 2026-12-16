import type { ReactNode } from "react"

import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Radio, RadioGroup } from "@/components/ui/radio-group"

/** Radio rows that fill a framed Settings group, divided by its hairlines. */
export function AiChoices({
  label,
  value,
  onValueChange,
  disabled,
  tinted = false,
  children,
}: {
  label: string
  value: string
  onValueChange: (value: string) => void
  disabled?: boolean
  /** Shades the chosen row, for the choice the rest of the page follows. */
  tinted?: boolean
  children: ReactNode
}) {
  return (
    <RadioGroup
      aria-label={label}
      // The group's own row padding would keep the tint off the edges.
      data-flush=""
      data-tinted={tinted || undefined}
      className="group/choices"
      value={value}
      disabled={disabled}
      onValueChange={(next) => onValueChange(String(next))}
    >
      <div className="flex flex-col divide-y divide-border">{children}</div>
    </RadioGroup>
  )
}

/** One choice: the whole row selects it. */
export function AiChoiceRow({
  value,
  title,
  text,
  end,
  disabled = false,
}: {
  value: string
  title: string
  text?: string
  /** At the end of the row, such as a price. */
  end?: ReactNode
  disabled?: boolean
}) {
  return (
    <div className="group-data-tinted/choices:has-data-checked:bg-primary/5 has-data-disabled:opacity-64">
      <Item
        render={<label />}
        variant="list-row"
        size="row"
        interactive={disabled ? "none" : "button"}
      >
        <ItemMedia>
          <Radio value={value} disabled={disabled} />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle variant="multiline" dir="auto">
            {title}
          </ItemTitle>
          {text ? (
            <ItemDescription variant="multiline">{text}</ItemDescription>
          ) : null}
        </ItemContent>
        {end ? (
          <ItemActions>
            <span className="text-sm font-medium tabular-nums">{end}</span>
          </ItemActions>
        ) : null}
      </Item>
    </div>
  )
}
