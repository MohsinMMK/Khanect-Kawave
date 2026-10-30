import { useRef, type ReactNode } from "react"
import { Add01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

/** The value of a list's last "New …" choice; never saved. */
export const SELECT_ACTION_VALUE = "__app_select_action__"

export function AppSelect({
  id,
  value,
  onChange,
  placeholder,
  options,
  disabled,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  clearLabel,
  action,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  placeholder: string
  /** `media` is a small picture shown before the label, such as a logo. */
  options: { value: string; label: string; media?: ReactNode }[]
  disabled?: boolean
  "aria-invalid"?: boolean
  "aria-describedby"?: string
  clearLabel?: string
  /**
   * A last choice that starts something instead of choosing a value (New
   * category). It runs once the list has closed, so a field it opens keeps
   * the focus, and the chosen value stays as it was.
   */
  action?: { label: string; onSelect: () => void }
}) {
  const emptyValue = "__app_select_empty__"
  const actionChosen = useRef(false)
  const selectableOptions: typeof options = clearLabel
    ? [{ value: emptyValue, label: clearLabel }, ...options]
    : options
  const selectedMedia = value
    ? options.find((option) => option.value === value)?.media
    : null
  return (
    <Select
      value={value || null}
      onValueChange={(next) => {
        if (next === SELECT_ACTION_VALUE) {
          actionChosen.current = true
          return
        }
        onChange(!next || next === emptyValue ? "" : next)
      }}
      onOpenChangeComplete={(open) => {
        if (open || !actionChosen.current) return
        actionChosen.current = false
        action?.onSelect()
      }}
      disabled={disabled}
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
        className="w-full min-w-0"
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
      >
        {selectedMedia}
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start">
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
