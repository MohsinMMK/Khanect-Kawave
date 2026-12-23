import { useEffect, useRef, type ReactNode } from "react"
import { Add01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { SELECT_ACTION_VALUE, useSelectAction } from "@/hooks/use-select-action"

export function AppSelect({
  id,
  value,
  onChange,
  placeholder,
  options,
  disabled,
  readOnly,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  "aria-busy": ariaBusy,
  "aria-label": ariaLabel,
  clearLabel,
  action,
  dir,
  width = "full",
}: {
  id: string
  value: string
  onChange: (value: string) => void
  placeholder: string
  /** `media` is a small picture shown before the label, such as a logo. */
  options: { value: string; label: string; media?: ReactNode }[]
  disabled?: boolean
  /**
   * Keeps the shown choice while one is being saved: the list can still be
   * opened and browsed, but nothing else is taken, and the field keeps the
   * focus, which `disabled` would drop.
   */
  readOnly?: boolean
  "aria-invalid"?: boolean
  "aria-describedby"?: string
  "aria-busy"?: boolean
  /** Names the select when no visible label points at its `id` (a row of repeated selects). */
  "aria-label"?: string
  clearLabel?: string
  /**
   * A last choice that starts something instead of choosing a value (New
   * category). It runs once the list has closed, so a field it opens keeps
   * the focus, and the chosen value stays as it was.
   */
  action?: { label: string; onSelect: () => void }
  /** Forces the text direction of the field and its list (ids and amounts that must read left to right). */
  dir?: "ltr" | "rtl"
  /** `fit` sizes the field to its choices for a toolbar row; `full` (default) fills its column. */
  width?: "full" | "fit"
}) {
  const emptyValue = "__app_select_empty__"
  const { choose, onOpenChangeComplete } = useSelectAction(() =>
    action?.onSelect()
  )
  const selectableOptions: typeof options = clearLabel
    ? [{ value: emptyValue, label: clearLabel }, ...options]
    : options
  const selected = value
    ? options.find((option) => option.value === value)
    : undefined
  const selectedMedia = selected?.media
  // A choice that leaves the list after it was picked, such as an invoice paid
  // meanwhile, is dropped with what depends on it. Base UI is given no value
  // then (see below), so it can't. A list nobody opened keeps what was stored.
  const opened = useRef(false)
  const listed = useRef("")
  useEffect(() => {
    if (selected) {
      listed.current = value
    } else if (opened.current && value && listed.current === value) {
      listed.current = ""
      onChange("")
    }
  })
  return (
    <Select
      // A value no choice carries (a list still loading, a choice since
      // removed) shows the placeholder, never its raw id.
      value={selected ? value : null}
      onValueChange={(next) => {
        if (next === SELECT_ACTION_VALUE) {
          choose()
          return
        }
        onChange(!next || next === emptyValue ? "" : next)
      }}
      onOpenChange={(open) => {
        if (open) opened.current = true
      }}
      onOpenChangeComplete={onOpenChangeComplete}
      disabled={disabled}
      readOnly={readOnly}
      items={
        action
          ? [
              ...selectableOptions,
              { value: SELECT_ACTION_VALUE, label: action.label },
            ]
          : selectableOptions
      }
    >
      <SelectTrigger
        id={id}
        className={cn("min-w-0", width === "fit" ? "w-fit" : "w-full")}
        dir={dir}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-busy={ariaBusy}
        aria-label={ariaLabel}
      >
        {selectedMedia}
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start" dir={dir}>
        <SelectGroup>
          {selectableOptions.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.media}
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
        {action ? (
          <>
            <SelectSeparator />
            <SelectGroup>
              <SelectItem value={SELECT_ACTION_VALUE}>
                <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                {action.label}
              </SelectItem>
            </SelectGroup>
          </>
        ) : null}
      </SelectContent>
    </Select>
  )
}
