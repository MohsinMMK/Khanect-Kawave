import { useMemo, useState, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"

/**
 * The search field of a New sale finder (Find a device, Find an accessory):
 * its list drops down under it with the rows the finder has narrowed to.
 * Choosing a row closes the list and clears the search; the finder decides
 * what the pick fills.
 */
export function FinderSearch<T extends { id: string }>({
  id,
  label,
  placeholder,
  triggerLabel,
  listLabel,
  shown,
  query,
  onQueryChange,
  itemLabel,
  renderItem,
  disabled,
  onChoose,
}: {
  id: string
  label: string
  placeholder: string
  triggerLabel: string
  listLabel: string
  /** The rows the list holds, already filtered and limited. */
  shown: readonly T[]
  query: string
  onQueryChange: (query: string) => void
  itemLabel: (item: T) => string
  renderItem: (item: T) => ReactNode
  disabled: boolean
  onChoose: (item: T) => void
}) {
  const [open, setOpen] = useState(false)
  const byId = useMemo(
    () => new Map(shown.map((item) => [item.id, item])),
    [shown]
  )
  const shownIds = useMemo(() => shown.map((item) => item.id), [shown])

  function choose(itemId: string | null) {
    const item = itemId ? byId.get(itemId) : undefined
    if (!item) return
    setOpen(false)
    onQueryChange("")
    onChoose(item)
  }

  return (
    <Field>
      <FieldLabel id={`${id}-label`} htmlFor={id}>
        {label}
      </FieldLabel>
      <Combobox<string>
        items={shownIds}
        filteredItems={shownIds}
        value={null}
        onValueChange={choose}
        inputValue={query}
        onInputValueChange={(next, details) => {
          // Choosing asks to fill the search with the row's name; the pick
          // shows elsewhere instead, so keep the typed search.
          if (
            details.reason === "input-clear" ||
            details.reason === "item-press"
          )
            return
          onQueryChange(next)
          if (next) setOpen(true)
        }}
        open={open && shown.length > 0}
        onOpenChange={setOpen}
        itemToStringLabel={(itemId) => {
          const item = byId.get(itemId)
          return item ? itemLabel(item) : ""
        }}
        autoHighlight
        disabled={disabled}
      >
        <ComboboxInput
          id={id}
          className="w-full"
          placeholder={placeholder}
          autoComplete="off"
          enterKeyHint="search"
          triggerLabel={triggerLabel}
          disabled={disabled}
        />
        {/* The search is gone once a pick lands; the pick moves focus. */}
        <ComboboxContent finalFocus={false}>
          <ComboboxList aria-label={listLabel}>
            {(itemId: string) => {
              const item = byId.get(itemId)
              if (!item) return null
              return (
                <ComboboxItem key={itemId} value={itemId}>
                  {renderItem(item)}
                </ComboboxItem>
              )
            }}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  )
}

/**
 * The finder's status line: the count summary, or the load error with Retry;
 * Clear resets a narrowed search and its filters.
 */
export function FinderStatus({
  summary,
  failed,
  narrowed,
  disabled,
  onRetry,
  onClear,
}: {
  summary: string
  failed: boolean
  narrowed: boolean
  disabled?: boolean
  onRetry: () => void
  onClear: () => void
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2">
      {failed ? (
        <FieldError>{summary}</FieldError>
      ) : (
        <FieldDescription role="status">{summary}</FieldDescription>
      )}
      {failed ? (
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          Retry
        </Button>
      ) : narrowed ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={onClear}
        >
          Clear
        </Button>
      ) : null}
    </div>
  )
}
