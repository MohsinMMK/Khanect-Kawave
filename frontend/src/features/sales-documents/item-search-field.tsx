import { useId, useRef, useState, type KeyboardEvent } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { BarcodeScanIcon } from "@hugeicons/core-free-icons"

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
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
import { InputGroupAddon, InputGroupButton } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { IdentifierCameraScanner } from "@/features/sell/identifier-camera-scanner"
import { ApiRequestError } from "@/lib/http"
import {
  readKeyboardWedgeConfig,
  shouldSubmitKeyboardWedge,
} from "@/lib/keyboard-wedge"
import {
  useItemLookup,
  type ItemSuggestion,
  type ResolvedItem,
} from "./use-item-lookup"

type BaseUIKeyboardEvent = KeyboardEvent<HTMLInputElement> & {
  preventBaseUIHandler?: () => void
}

/**
 * One field to add a document line by scan or search. The configured
 * keyboard-wedge suffix (or Enter) tries, in order, an exact device IMEI or
 * serial, a catalog barcode, then a single autocomplete match; several
 * matches open the list for an explicit choice. Choosing a suggestion adds
 * that item. The camera puts a reviewed identifier into the field without
 * adding it. Resolution reads only; nothing is reserved or posted.
 */
export function ItemSearchField({
  onResolved,
  customerId,
  existingDeviceIds,
  disabled = false,
  label = "Add item",
}: {
  onResolved: (item: ResolvedItem) => void
  customerId: string | null
  /** Devices already on the document, rejected as duplicates. */
  existingDeviceIds?: readonly string[]
  disabled?: boolean
  label?: string
}) {
  const id = useId()
  const inputId = `${id}-item`
  const errorId = `${id}-error`
  const lookup = useItemLookup({ customerId, existingDeviceIds })
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [scannerOpen, setScannerOpen] = useState(false)
  const highlighted = useRef<string | undefined>(undefined)
  const inFlight = useRef(false)
  const suggestions = lookup.suggest(query)

  async function run(work: () => Promise<ResolvedItem | null>) {
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    setError(null)
    try {
      const item = await work()
      if (item) {
        onResolved(item)
        setQuery("")
        setOpen(false)
      }
    } catch (caught) {
      setError(
        caught instanceof ApiRequestError || caught instanceof Error
          ? caught.message
          : "Item lookup failed"
      )
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  function submitCode() {
    const code = query.trim()
    if (!code) {
      setError("Scan or type an item")
      return
    }
    void run(async () => {
      const outcome = await lookup.resolveCode(code)
      if (outcome.status === "found") return outcome.item
      if (outcome.status === "rejected") {
        setError(outcome.message)
        return null
      }
      const matches = lookup.suggest(code)
      if (matches.length === 1) return lookup.resolveSuggestion(matches[0])
      if (matches.length > 1) {
        setOpen(true)
        setError(`${matches.length} items match. Choose one from the list.`)
        return null
      }
      setError(`No item matches “${code}”`)
      return null
    })
  }

  function onKeyDown(event: BaseUIKeyboardEvent) {
    if (
      event.nativeEvent.isComposing ||
      event.repeat ||
      highlighted.current !== undefined ||
      !shouldSubmitKeyboardWedge({
        key: event.key,
        suffix: readKeyboardWedgeConfig().suffix,
        value: query,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
      })
    )
      return
    event.preventDefault()
    event.preventBaseUIHandler?.()
    submitCode()
  }

  function choose(value: string | null) {
    const suggestion = suggestions.find((item) => item.value === value)
    if (!suggestion) return
    void run(() => lookup.resolveSuggestion(suggestion))
  }

  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <Combobox<string>
        items={suggestions.map((item) => item.value)}
        filteredItems={suggestions.map((item) => item.value)}
        value={null}
        onValueChange={choose}
        inputValue={query}
        onInputValueChange={(next) => {
          setQuery(next)
          setError(null)
        }}
        open={open && suggestions.length > 0}
        onOpenChange={setOpen}
        onItemHighlighted={(value) => {
          highlighted.current = value
        }}
        itemToStringLabel={(value) =>
          suggestions.find((item) => item.value === value)?.title ?? ""
        }
        disabled={disabled || pending}
      >
        <ComboboxInput
          id={inputId}
          placeholder="Scan IMEI, serial or barcode, or search"
          autoComplete="off"
          showTrigger={false}
          disabled={disabled || pending}
          className="w-full"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onKeyDown={onKeyDown}
        >
          <InputGroupAddon align="inline-end">
            {pending ? <Spinner aria-label="Looking up item" /> : null}
            <InputGroupButton
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Scan with camera"
              aria-haspopup="dialog"
              aria-expanded={scannerOpen}
              disabled={disabled || pending}
              onClick={() => setScannerOpen(true)}
            >
              <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden="true" />
            </InputGroupButton>
          </InputGroupAddon>
        </ComboboxInput>
        <ComboboxContent>
          <ComboboxEmpty>No matching items</ComboboxEmpty>
          <ComboboxList>
            {(value: string) => (
              <SuggestionOption
                key={value}
                suggestion={suggestions.find((item) => item.value === value)}
                value={value}
              />
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {error ? (
        <FieldError id={errorId}>{error}</FieldError>
      ) : (
        <FieldDescription>
          Scanners using the configured Enter or Tab suffix add the exact item.
        </FieldDescription>
      )}
      {scannerOpen ? (
        <IdentifierCameraScanner
          onOpenChange={setScannerOpen}
          onScan={(identifier) => {
            setQuery(identifier)
            setError(null)
          }}
        />
      ) : null}
    </Field>
  )
}

function SuggestionOption({
  suggestion,
  value,
}: {
  suggestion: ItemSuggestion | undefined
  value: string
}) {
  return (
    <ComboboxItem value={value}>
      <span className="flex min-w-0 flex-col">
        <span dir="auto">{suggestion?.title ?? value}</span>
        {suggestion?.detail ? (
          <span className="text-xs font-normal text-muted-foreground">
            <bdi dir="ltr">{suggestion.detail}</bdi>
          </span>
        ) : null}
      </span>
    </ComboboxItem>
  )
}
