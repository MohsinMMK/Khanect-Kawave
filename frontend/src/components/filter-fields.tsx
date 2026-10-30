import { useId, type ReactNode } from "react"
import { Calendar03Icon } from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { DatePickerField } from "@/components/date-picker-field"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

/**
 * A filter choice. `media` is a small picture before the label; `detail` is
 * a short muted fact after it on a chip, such as how many records match.
 */
export type FilterOption<Value extends string = string> = {
  value: Value
  label: string
  media?: ReactNode
  detail?: ReactNode
}

/**
 * Up to this many choices (besides Any) show at once as chips; a longer list
 * folds into a dropdown beside the filter's name, so the panel stays short.
 */
export const FILTER_CHIP_LIMIT = 4

const ANY_VALUE = "__filter_any__"

/**
 * One filter in the Filters panel: an icon and the filter's name on one row,
 * then its control. Sections after the first are divided by a hairline, so
 * each filter reads as its own group (owner direction, 30 Oct 2026). `aside`
 * puts a small control (a dropdown) at the end of the name row
 * instead of under it.
 */
export function FilterSection({
  icon,
  label,
  labelFor,
  labelId,
  aside,
  children,
}: {
  icon: IconSvgElement
  label: string
  /** The control the name labels, when it is a single field. */
  labelFor?: string
  /** The name's id, for a group of controls named by it. */
  labelId?: string
  aside?: ReactNode
  children?: ReactNode
}) {
  const Name = labelFor ? "label" : "span"
  return (
    <div
      data-slot="filter-section"
      className="flex min-w-0 flex-col gap-2.5 [[data-slot=filter-section]+&]:border-t [[data-slot=filter-section]+&]:border-border/60 [[data-slot=filter-section]+&]:pt-3"
    >
      <div className="flex min-h-9 min-w-0 items-center gap-2.5 max-md:min-h-11">
        <HugeiconsIcon
          icon={icon}
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <Name
          id={labelId}
          htmlFor={labelFor}
          className="min-w-0 flex-1 truncate text-sm font-medium"
        >
          {label}
        </Name>
        {aside ? (
          <div className="flex shrink-0 items-center">{aside}</div>
        ) : null}
      </div>
      {children}
    </div>
  )
}

/**
 * A one-choice filter. A few short choices show as chips under the name, Any
 * first, so they are read and changed in one tap; more than
 * `FILTER_CHIP_LIMIT` fold into a dropdown at the end of the name row. An
 * empty `value` is Any; without `anyLabel` one of the options is always
 * chosen.
 */
export function FilterChoice({
  id,
  icon,
  label,
  anyLabel,
  value,
  options,
  onChange,
  disabled,
}: {
  id: string
  icon: IconSvgElement
  label: string
  /** The choice that removes the filter, e.g. "Any type". */
  anyLabel?: string
  value: string
  options: readonly FilterOption[]
  onChange: (value: string) => void
  disabled?: boolean
}) {
  const labelId = useId()
  if (options.length > FILTER_CHIP_LIMIT) {
    return (
      <FilterSection
        icon={icon}
        label={label}
        labelFor={id}
        aside={
          <div className="w-40">
            <AppSelect
              id={id}
              placeholder={anyLabel ?? label}
              clearLabel={anyLabel}
              value={value}
              onChange={onChange}
              options={[...options]}
              disabled={disabled}
            />
          </div>
        }
      />
    )
  }
  return (
    <FilterSection icon={icon} label={label} labelId={labelId}>
      <ToggleGroup
        id={id}
        aria-labelledby={labelId}
        variant="choice-chip"
        size="choice-chip"
        disabled={disabled}
        value={[value || ANY_VALUE]}
        onValueChange={(next: string[]) => {
          // Pressing the chosen chip again keeps it; Any is how to clear.
          const chosen = next[0]
          if (chosen !== undefined) onChange(chosen === ANY_VALUE ? "" : chosen)
        }}
      >
        {anyLabel !== undefined ? (
          <ToggleGroupItem value={ANY_VALUE}>{anyLabel}</ToggleGroupItem>
        ) : null}
        {options.map((option) => (
          <ToggleGroupItem key={option.value} value={option.value}>
            {option.media}
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FilterSection>
  )
}

/**
 * A filter that takes any of a few choices at once: chips under the name, each
 * pressed on or off. None pressed is no filter.
 */
export function FilterChecks<Value extends string>({
  id,
  icon,
  label,
  value,
  options,
  onChange,
}: {
  id: string
  icon: IconSvgElement
  label: string
  value: readonly Value[]
  options: readonly FilterOption<Value>[]
  onChange: (value: Value[]) => void
}) {
  const labelId = useId()
  return (
    <FilterSection icon={icon} label={label} labelId={labelId}>
      <ToggleGroup
        id={id}
        aria-labelledby={labelId}
        variant="choice-chip"
        size="choice-chip"
        multiple
        value={[...value]}
        onValueChange={(next: string[]) =>
          onChange(
            options.flatMap((option) =>
              next.includes(option.value) ? [option.value] : []
            )
          )
        }
      >
        {options.map((option) => (
          <ToggleGroupItem key={option.value} value={option.value}>
            {option.media}
            {option.label}
            {/* A space keeps the count its own word to screen readers. */}
            {option.detail !== undefined ? " " : null}
            {option.detail !== undefined ? (
              <span className="tabular-nums opacity-70">{option.detail}</span>
            ) : null}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FilterSection>
  )
}

/**
 * A from–to date filter: one Date section with the two dates side by side.
 * Either date may be empty; each limits the other's calendar.
 */
export function FilterDateRange({
  idPrefix,
  label = "Date",
  fromLabel = "From",
  toLabel = "To",
  placeholder,
  from,
  to,
  onChange,
}: {
  idPrefix: string
  label?: string
  fromLabel?: string
  toLabel?: string
  placeholder?: string
  from: string | undefined
  to: string | undefined
  onChange: (patch: { from?: string; to?: string }) => void
}) {
  return (
    <FilterSection icon={Calendar03Icon} label={label}>
      <div className="grid grid-cols-2 gap-2">
        <DatePickerField
          id={`${idPrefix}-from`}
          label={fromLabel}
          placeholder={placeholder}
          value={from ?? ""}
          maxDate={to}
          onChange={(value) => onChange({ from: value || undefined })}
        />
        <DatePickerField
          id={`${idPrefix}-to`}
          label={toLabel}
          placeholder={placeholder}
          value={to ?? ""}
          minDate={from}
          onChange={(value) => onChange({ to: value || undefined })}
        />
      </div>
    </FilterSection>
  )
}
