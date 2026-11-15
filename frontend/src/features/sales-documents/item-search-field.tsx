import { useId, useEffect, useRef, useState, type KeyboardEvent } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { BarcodeScanIcon } from "@hugeicons/core-free-icons"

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
import { InputGroupAddon, InputGroupButton } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { IdentifierCameraScanner } from "@/features/sell/identifier-camera-scanner"
import { ApiRequestError } from "@/lib/http"
import {
  readKeyboardWedgeConfig,
  shouldSubmitKeyboardWedge,
} from "@/lib/keyboard-wedge"
import type { DeviceView } from "@/lib/types"
import { UnitPickerDialog } from "./unit-picker-dialog"
import { canKeepScanFocus } from "./item-search-focus"
import {
  useItemLookup,
  type DeviceModel,
  type ItemResolution,
  type ItemSuggestion,
  type ResolvedItem,
} from "./use-item-lookup"

type BaseUIKeyboardEvent = KeyboardEvent<HTMLInputElement> & {
  preventBaseUIHandler?: () => void
}

/**
 * One field to add a document line by scan or search. The configured
 * keyboard-wedge suffix (or Enter) and a camera scan both try, in order, an
 * exact device IMEI or serial, a catalog barcode, an exact SKU, then a
 * single autocomplete match; several matches open the list for an explicit
 * choice. A serialized model (its box barcode, SKU or suggestion) opens a
 * unit picker of its available devices. A failed lookup keeps the code in
 * the field with the reason. Resolution reads only; nothing is reserved or
 * posted.
 */
export function ItemSearchField({
  onResolved,
  customerId,
  existingDeviceIds,
  disabled = false,
  label = "Add item",
  autoFocusOnMount = false,
  startCode,
}: {
  onResolved: (item: ResolvedItem) => void
  customerId: string | null
  /** Devices already on the document, rejected as duplicates. */
  existingDeviceIds?: readonly string[]
  disabled?: boolean
  label?: string
  /** One-shot focus from the just-created draft's consumed handoff. */
  autoFocusOnMount?: boolean
  /**
   * An item code to add once when the field opens (New invoice on a
   * catalog item): the same path as typing it, so a quantity item lands on
   * a line and a serialized one asks for its unit.
   */
  startCode?: string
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
  const [unitModel, setUnitModel] = useState<DeviceModel | null>(null)
  const highlighted = useRef<string | undefined>(undefined)
  const inFlight = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const [focusOnMount] = useState(autoFocusOnMount)
  const focusAttempted = useRef(false)
  useEffect(() => {
    if (!focusOnMount || focusAttempted.current) return
    focusAttempted.current = true
    if (canKeepScanFocus(inputRef.current)) inputRef.current?.focus()
  }, [focusOnMount])
  const suggestions = lookup.suggest(query)

  function add(item: ResolvedItem) {
    onResolved(item)
    setQuery("")
    setOpen(false)
  }

  async function run(work: () => Promise<ItemResolution | null>) {
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    setError(null)
    let choosingUnit = false
    try {
      const resolution = await work()
      if (resolution?.status === "found") add(resolution.item)
      if (resolution?.status === "choose_unit") {
        choosingUnit = true
        setOpen(false)
        setUnitModel(resolution.model)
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
      // Keep scanning only while the user has not moved to another control.
      if (!choosingUnit && canKeepScanFocus(inputRef.current))
        inputRef.current?.focus()
    }
  }

  function submitCode(rawCode: string) {
    const code = rawCode.trim()
    if (!code) {
      setError("Scan or type an item")
      return
    }
    void run(async () => {
      const outcome = await lookup.resolveCode(code)
      if (outcome.status === "found" || outcome.status === "choose_unit")
        return outcome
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

  const startAttempted = useRef(false)
  const catalogReady = !lookup.catalogPending
  useEffect(() => {
    if (!startCode || !catalogReady || disabled || startAttempted.current)
      return
    startAttempted.current = true
    submitCode(startCode)
    // One shot for the code the field opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startCode, catalogReady, disabled])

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
    submitCode(query)
  }

  function acceptCameraScan(code: string) {
    setQuery(code)
    setError(null)
    submitCode(code)
  }

  function pickUnit(device: DeviceView) {
    setUnitModel(null)
    void run(async () => ({
      status: "found",
      item: await lookup.resolveDevice(device),
    }))
  }

  function choose(value: string | null) {
    const suggestion = suggestions.find((item) => item.value === value)
    if (!suggestion) return
    // Close the list as soon as an item is chosen; nothing may stay open
    // (or reopen empty) while the item resolves or after it is added.
    setOpen(false)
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
        onInputValueChange={(next, details) => {
          // Closing the list (for example when typed digits stop matching)
          // asks to reset the field to the empty selection, and choosing an
          // item asks to fill it with the item's label; keep the typed or
          // scanned code instead. The field clears itself after adding.
          if (
            details.reason === "input-clear" ||
            details.reason === "item-press"
          )
            return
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
        disabled={disabled}
      >
        <ComboboxInput
          ref={inputRef}
          id={inputId}
          placeholder="Scan IMEI, serial or barcode, or search"
          autoComplete="off"
          showTrigger={false}
          disabled={disabled}
          readOnly={pending}
          aria-busy={pending}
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
        {/* The list opens only with suggestions, so it has no empty state:
            an empty "No matching items" popup could only linger after a
            choice. Unmatched codes are explained under the field instead. */}
        <ComboboxContent>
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
          Scan a barcode, IMEI or serial to add it straight away.
        </FieldDescription>
      )}
      {scannerOpen ? (
        <IdentifierCameraScanner
          title="Scan item"
          description="Point the camera at an IMEI, serial or product barcode. The item is added straight away."
          onOpenChange={setScannerOpen}
          onScan={acceptCameraScan}
        />
      ) : null}
      {unitModel ? (
        <UnitPickerDialog
          model={unitModel}
          existingDeviceIds={existingDeviceIds ?? []}
          onPick={pickUnit}
          onOpenChange={(next) => {
            if (!next) setUnitModel(null)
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
