import {
  useRef,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react"
import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Kbd } from "@/components/ui/kbd"

type SearchFieldProps = Omit<
  ComponentProps<typeof InputGroupInput>,
  "value" | "onChange" | "className" | "ref"
> & {
  value: string
  onValueChange: (value: string) => void
  onClear?: () => void
  clearLabel?: string
  className?: string
  inputRef?: RefObject<HTMLInputElement | null>
  /** Desktop keyboard hint shown while the field is empty, e.g. "/". */
  shortcut?: string
  /** A button at the field's end, such as the camera for a scanned code. */
  end?: ReactNode
}

/** Shared search anatomy; callers retain filtering, debounce and draft scope. */
export function SearchField({
  value,
  onValueChange,
  onClear,
  clearLabel = "Clear search",
  className,
  inputRef,
  disabled,
  shortcut,
  end,
  ...props
}: SearchFieldProps) {
  const internalRef = useRef<HTMLInputElement>(null)
  const controlRef = inputRef ?? internalRef

  return (
    <InputGroup className={className} data-disabled={disabled || undefined}>
      <InputGroupInput
        autoComplete="off"
        {...props}
        ref={controlRef}
        aria-keyshortcuts={shortcut}
        value={value}
        disabled={disabled}
        onChange={(event) => onValueChange(event.target.value)}
      />
      <InputGroupAddon>
        <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
      </InputGroupAddon>
      {shortcut && !value ? (
        <InputGroupAddon align="inline-end" className="max-md:hidden">
          <Kbd aria-hidden="true">{shortcut}</Kbd>
        </InputGroupAddon>
      ) : null}
      {value ? (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-sm"
            aria-label={clearLabel}
            disabled={disabled}
            onClick={() => {
              if (onClear) onClear()
              else onValueChange("")
              controlRef.current?.focus()
            }}
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      ) : null}
      {end ? <InputGroupAddon align="inline-end">{end}</InputGroupAddon> : null}
    </InputGroup>
  )
}
