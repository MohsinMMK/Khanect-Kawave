import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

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
}: {
  id: string
  value: string
  onChange: (value: string) => void
  placeholder: string
  options: { value: string; label: string }[]
  disabled?: boolean
  "aria-invalid"?: boolean
  "aria-describedby"?: string
  clearLabel?: string
}) {
  const emptyValue = "__app_select_empty__"
  const selectableOptions = clearLabel
    ? [{ value: emptyValue, label: clearLabel }, ...options]
    : options
  return (
    <Select
      value={value || null}
      onValueChange={(next) =>
        onChange(!next || next === emptyValue ? "" : next)
      }
      disabled={disabled}
      items={selectableOptions}
    >
      <SelectTrigger
        id={id}
        className="w-full min-w-0"
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start">
        <SelectGroup>
          {selectableOptions.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
