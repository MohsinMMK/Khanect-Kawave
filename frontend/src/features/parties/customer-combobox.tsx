import { useId, useMemo, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon } from "@hugeicons/core-free-icons"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { PartyCreateSheet } from "./party-create-sheet"
import {
  customerMatches,
  isSelectableCustomer,
  selectedCustomerLabel,
  type CustomerChoice,
} from "./customer-search"

/** Sentinel item for the trailing "Add customer" row. */
const ADD_CUSTOMER = "__add_customer__"

/**
 * Customer picker for document editors. Searches active customers by name,
 * phone or email; the last row offers Add customer “typed text”, which opens
 * PartyCreateSheet prefilled and selects the saved or reused profile.
 *
 * A selected inactive or missing customer stays visible with its state but
 * is never offered for a new selection. A customer with overdue receivables
 * shows a warning; the server still decides credit when posting.
 */
export function CustomerCombobox({
  value,
  onChange,
  parties,
  disabled = false,
  label = "Customer",
  placeholder = "Walk-in customer",
  id,
  canAdd = true,
  labelHidden = false,
  clearable = true,
  description,
}: {
  /** Selected party id, or null for walk-in. */
  value: string | null
  onChange: (partyId: string | null) => void
  parties: readonly CustomerChoice[]
  disabled?: boolean
  label?: string
  placeholder?: string
  id?: string
  /** False when the person may not add customers; the Add row is hidden. */
  canAdd?: boolean
  /** Keeps the label for screen readers only, beside a visible row label. */
  labelHidden?: boolean
  /** False when the document must keep a customer (no walk-in). */
  clearable?: boolean
  /** Visible help under the field, linked to the input. */
  description?: string
}) {
  const generatedId = useId()
  const inputId = id ?? `${generatedId}-customer`
  const hintId = `${generatedId}-hint`
  const descriptionId = `${generatedId}-description`
  const [query, setQuery] = useState("")
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetName, setSheetName] = useState("")
  const [sheetKey, setSheetKey] = useState(0)

  const selectable = useMemo(
    () => parties.filter(isSelectableCustomer),
    [parties]
  )
  const selected = value
    ? parties.find((party) => party.id === value)
    : undefined
  const selectedUnavailable = Boolean(
    value && (!selected || !isSelectableCustomer(selected))
  )
  const selectedLabel = value ? selectedCustomerLabel(value, parties) : ""
  const trimmedQuery = query.trim()
  const offerAdd =
    canAdd && trimmedQuery.length > 0 && trimmedQuery !== selectedLabel
  const items = useMemo(
    () => [
      ...selectable.map((party) => party.id),
      ...(offerAdd ? [ADD_CUSTOMER] : []),
    ],
    [selectable, offerAdd]
  )

  function labelFor(partyId: string): string {
    if (partyId === ADD_CUSTOMER) return `Add customer “${trimmedQuery}”`
    return selectedCustomerLabel(partyId, parties)
  }

  function openQuickCustomer() {
    setSheetName(trimmedQuery)
    setSheetKey((current) => current + 1)
    setSheetOpen(true)
  }

  return (
    <Field data-disabled={disabled || undefined}>
      <FieldLabel
        htmlFor={inputId}
        className={labelHidden ? "sr-only" : undefined}
      >
        {label}
      </FieldLabel>
      <Combobox<string>
        items={items}
        value={value}
        onValueChange={(next) => {
          if (next === ADD_CUSTOMER) {
            openQuickCustomer()
            return
          }
          onChange(next ?? null)
        }}
        itemToStringLabel={labelFor}
        filter={(partyId, search) =>
          partyId === ADD_CUSTOMER ||
          customerMatches(
            selectable.find((party) => party.id === partyId) ?? {
              id: partyId,
              display_name: "",
              is_customer: false,
              is_active: false,
            },
            search
          )
        }
        onInputValueChange={setQuery}
        disabled={disabled}
        autoHighlight
      >
        <ComboboxInput
          id={inputId}
          placeholder={placeholder}
          showClear={clearable && Boolean(value)}
          clearProps={{ "aria-label": "Clear customer" }}
          disabled={disabled}
          className="w-full"
          triggerLabel="Show customers"
          aria-describedby={
            [
              description ? descriptionId : null,
              selectedUnavailable ? hintId : null,
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
        />
        <ComboboxContent>
          <ComboboxEmpty>
            {canAdd && !trimmedQuery
              ? "Type a name to add a customer"
              : "No matching customers"}
          </ComboboxEmpty>
          <ComboboxList>
            {(partyId: string) =>
              partyId === ADD_CUSTOMER ? (
                <ComboboxItem key={partyId} value={partyId}>
                  <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                  {labelFor(partyId)}
                </ComboboxItem>
              ) : (
                <CustomerOption
                  key={partyId}
                  party={selectable.find((party) => party.id === partyId)}
                  partyId={partyId}
                />
              )
            }
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {description ? (
        <FieldDescription id={descriptionId}>{description}</FieldDescription>
      ) : null}
      {selectedUnavailable ? (
        <FieldDescription id={hintId}>
          {selected
            ? "This customer is no longer active. Choose an active customer for a new document."
            : "This customer is no longer listed. Choose an active customer for a new document."}
        </FieldDescription>
      ) : null}
      {selected?.has_overdue_receivables ? (
        <Alert variant="warning">
          <AlertTitle>This customer has overdue unpaid invoices</AlertTitle>
          <AlertDescription>
            Warning only. The credit limit is checked when you save.
          </AlertDescription>
        </Alert>
      ) : null}
      <PartyCreateSheet
        key={sheetKey}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        origin="sale"
        kind="customer"
        existingParties={[...parties]}
        initialName={sheetName}
        onSelected={(partyId) => onChange(partyId)}
      />
    </Field>
  )
}

function CustomerOption({
  party,
  partyId,
}: {
  party: CustomerChoice | undefined
  partyId: string
}) {
  const contact = [party?.phone, party?.email].filter(Boolean).join(" · ")
  return (
    <ComboboxItem value={partyId}>
      <span className="flex min-w-0 flex-col">
        <span dir="auto">{party?.display_name ?? partyId}</span>
        {contact ? (
          <span className="text-xs font-normal text-muted-foreground">
            <bdi dir="ltr">{contact}</bdi>
          </span>
        ) : null}
      </span>
    </ComboboxItem>
  )
}
