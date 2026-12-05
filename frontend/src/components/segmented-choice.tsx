import { Toggle } from "@base-ui/react/toggle"
import { ToggleGroup } from "@base-ui/react/toggle-group"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import {
  SegmentedControl,
  SegmentedControlItem,
  type SegmentedControlSize,
} from "@/components/ui/segmented-control"

export type SegmentedChoiceOption = {
  value: string
  /** What the segment shows. */
  text: string
  /** The full name, when `text` is shortened (S for Small). */
  name?: string
  /** Shows the icon alone; `text` becomes the segment's name and tooltip. */
  icon?: IconSvgElement
  disabled?: boolean
}

/**
 * Pick exactly one of a few short choices, such as a product's sizes on a
 * Sell card: coss's segmented control with toggle-group meaning, so each
 * segment says whether it is pressed. The chosen one cannot be unpressed.
 * `fill` stretches the segments to equal widths across the row. The `tile`
 * size shows each option's icon with its word under it, as tall tiles
 * (Sell's Dine in, Takeaway and Delivery; owner direction, 5 Dec 2026);
 * every option needs an icon there.
 */
export function SegmentedChoice({
  label,
  value,
  options,
  onValueChange,
  size = "sm",
  fill = false,
}: {
  label: string
  value: string
  options: readonly SegmentedChoiceOption[]
  onValueChange: (value: string) => void
  size?: SegmentedControlSize
  fill?: boolean
}) {
  const stacked = size === "tile"
  return (
    <ToggleGroup
      aria-label={label}
      value={[value]}
      onValueChange={(next) => {
        const chosen = next[0]
        if (typeof chosen === "string" && chosen !== value)
          onValueChange(chosen)
      }}
      render={
        <SegmentedControl size={size} className={fill ? "w-full" : undefined} />
      }
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          aria-label={option.icon && !stacked ? option.text : option.name}
          title={option.icon && !stacked ? option.text : option.name}
          render={
            <SegmentedControlItem
              className={fill ? "min-w-0 flex-1" : undefined}
            />
          }
        >
          {option.icon && stacked ? (
            <>
              <HugeiconsIcon icon={option.icon} aria-hidden="true" />
              <span className="max-w-full truncate">{option.text}</span>
            </>
          ) : option.icon ? (
            <HugeiconsIcon icon={option.icon} aria-hidden="true" />
          ) : (
            <span className="truncate">{option.text}</span>
          )}
        </Toggle>
      ))}
    </ToggleGroup>
  )
}
