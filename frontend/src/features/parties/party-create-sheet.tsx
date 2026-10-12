import { useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RecordPanel } from "@/components/ui/record-panel"
import { Textarea } from "@/components/ui/textarea"
import { createParty, fetchCustomerGroups, updateParty } from "@/lib/api"
import {
  emptyPartyProfile,
  partyNameLabel,
  partyProfileErrors,
} from "@/lib/party-profile"
import { keys } from "@/lib/query-keys"
import type { Party } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { PartyEntityFields, type PartyEntityType } from "./party-entity-fields"
import { PartyProfileFields } from "./party-profile-fields"
import { buildCreatePartyPayload } from "./party-request"

type PartyOrigin = "sale" | "purchase" | "trade_in"
/** Who is being added: a buyer, a seller, or a trade-in person who is both. */
export type PartyKind = "customer" | "supplier" | "both"
type ExistingParty = Pick<
  Party,
  "id" | "display_name" | "is_customer" | "is_active"
> &
  Partial<Pick<Party, "is_supplier" | "phone" | "email">>

function parseTermsDays(value: string): {
  valid: boolean
  value: number | null
} {
  if (!value.trim()) return { valid: true, value: null }
  if (!/^\d+$/.test(value.trim())) return { valid: false, value: null }
  const days = Number(value.trim())
  return { valid: days <= 3650, value: days <= 3650 ? days : null }
}

function hasKind(party: ExistingParty, kind: PartyKind): boolean {
  const supplier = party.is_supplier === true
  if (kind === "both") return party.is_customer && supplier
  return kind === "customer" ? party.is_customer : supplier
}

const TITLES: Record<PartyKind, string> = {
  customer: "Add customer",
  supplier: "Add supplier",
  both: "Add trade-in customer",
}

/**
 * The one form for adding a customer or supplier, from its list page or in
 * the middle of a sale, purchase or trade-in. Customers start as a person
 * and suppliers as a company; name, phone and email come first and the rest
 * waits under More details. A name, phone or email that matches an existing
 * record offers that record (adding the missing role when needed) before a
 * second profile can be created.
 */
export function PartyCreateSheet({
  open,
  onOpenChange,
  origin,
  kind,
  existingParties,
  onSelected,
  initialName = "",
  books = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where the form was opened; omitted on the Customers and Suppliers pages. */
  origin?: PartyOrigin
  kind: PartyKind
  existingParties: readonly ExistingParty[]
  onSelected: (partyId: string) => void | Promise<void>
  /**
   * Prefills the name, e.g. from a combobox search. Read when the sheet
   * mounts, so callers remount it (by key) for each new prefill.
   */
  initialName?: string
  /** Owner or accountant: also offer pricing and payment terms. */
  books?: boolean
}) {
  const queryClient = useQueryClient()
  const nameInputRef = useRef<HTMLInputElement>(null)
  const defaultEntityType: PartyEntityType =
    kind === "supplier" ? "company" : "person"
  const [entityType, setEntityType] =
    useState<PartyEntityType>(defaultEntityType)
  const [commercialProfile, setCommercialProfile] = useState(emptyPartyProfile)
  const commercialErrors = partyProfileErrors(commercialProfile)
  const [name, setName] = useState(initialName)
  const [phone, setPhone] = useState("")
  const [email, setEmail] = useState("")
  const [notes, setNotes] = useState("")
  const [alsoOtherRole, setAlsoOtherRole] = useState(false)
  const [customerGroupId, setCustomerGroupId] = useState("")
  const [customerTerms, setCustomerTerms] = useState("")
  const [supplierTerms, setSupplierTerms] = useState("")
  const [confirmedDistinct, setConfirmedDistinct] = useState(false)
  const [matchingParty, setMatchingParty] = useState<ExistingParty | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const isCustomer = kind !== "supplier" || alsoOtherRole
  const isSupplier = kind !== "customer" || alsoOtherRole
  const customerGroups = useQuery({
    queryKey: keys.customerGroups,
    queryFn: fetchCustomerGroups,
    enabled: open && books && isCustomer,
  })
  const parsedCustomerTerms = parseTermsDays(customerTerms)
  const parsedSupplierTerms = parseTermsDays(supplierTerms)

  const normalizedName = name.trim().toLocaleLowerCase()
  const normalizedEmail = email.trim().toLocaleLowerCase()
  const phoneDigits = phone.replace(/\D/g, "")
  const possibleMatches = existingParties.filter(
    (party) =>
      (normalizedName !== "" &&
        party.display_name.trim().toLocaleLowerCase() === normalizedName) ||
      (normalizedEmail !== "" &&
        party.email?.trim().toLocaleLowerCase() === normalizedEmail) ||
      (phoneDigits !== "" && party.phone?.replace(/\D/g, "") === phoneDigits)
  )
  const activeMatches = possibleMatches.filter((party) => party.is_active)

  // More details holds everything past name, phone and email. It stays open
  // once a value or an error inside it needs to be seen.
  const detailsHaveValue =
    notes.trim() !== "" ||
    alsoOtherRole ||
    customerGroupId !== "" ||
    customerTerms.trim() !== "" ||
    supplierTerms.trim() !== "" ||
    Object.values(commercialProfile).some((value) => value.trim() !== "")
  const detailsHaveError =
    !parsedCustomerTerms.valid ||
    !parsedSupplierTerms.valid ||
    Object.keys(commercialErrors).length > 0
  const detailsExpanded = detailsOpen || detailsHaveValue || detailsHaveError

  async function finish(partyId: string) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.parties }),
      queryClient.invalidateQueries({ queryKey: keys.sellCustomers }),
    ])
    await onSelected(partyId)
    reset()
    onOpenChange(false)
  }

  const create = useMutation({
    mutationFn: () =>
      createParty(
        buildCreatePartyPayload({
          displayName: name,
          entityType,
          isCustomer,
          isSupplier,
          phone,
          email,
          notes,
          profile: commercialProfile,
          books,
          customerGroupId,
          customerTermsDays: parsedCustomerTerms.value,
          supplierTermsDays: parsedSupplierTerms.value,
          sourceContext: origin,
        })
      ),
    onSuccess: (party) => finish(party.id),
  })
  // Reusing a record that lacks the needed role adds the role and keeps the
  // rest of the record as it is.
  const addRole = useMutation({
    mutationFn: (party: ExistingParty) =>
      updateParty(party.id, {
        display_name: party.display_name,
        is_customer: party.is_customer || kind !== "supplier",
        is_supplier: party.is_supplier === true || kind !== "customer",
      }),
    onSuccess: (party) => finish(party.id),
  })
  const pending = create.isPending || addRole.isPending

  function reset() {
    setEntityType(defaultEntityType)
    setCommercialProfile(emptyPartyProfile)
    setName("")
    setPhone("")
    setEmail("")
    setNotes("")
    setAlsoOtherRole(false)
    setCustomerGroupId("")
    setCustomerTerms("")
    setSupplierTerms("")
    setConfirmedDistinct(false)
    setMatchingParty(null)
    setDetailsOpen(false)
    create.reset()
    addRole.reset()
  }

  const canCreate =
    name.trim().length > 0 &&
    (!possibleMatches.length || confirmedDistinct) &&
    !pending &&
    parsedCustomerTerms.valid &&
    parsedSupplierTerms.valid &&
    Object.keys(commercialErrors).length === 0
  const otherRoleLabel =
    kind === "customer" ? "Also a supplier" : "Also a customer"
  const error = create.error ?? addRole.error

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={TITLES[kind]}
      initialFocusRef={nameInputRef}
      dirty={Boolean(
        entityType !== defaultEntityType ||
        (initialName ? name.trim() !== initialName.trim() : name) ||
        phone ||
        email ||
        detailsHaveValue
      )}
      pending={pending}
      onDiscard={reset}
      footer={
        <Button type="submit" disabled={!canCreate}>
          {create.isPending
            ? "Saving…"
            : origin
              ? "Save and select"
              : kind === "supplier"
                ? "Save supplier"
                : "Save customer"}
        </Button>
      }
      form={{
        onSubmit: (event) => {
          event.preventDefault()
          if (canCreate) create.mutate()
        },
      }}
    >
      <FieldGroup density="comfortable">
        <PartyEntityFields
          idPrefix="new-party"
          partyLabel={kind === "supplier" ? "supplier" : "buyer"}
          value={entityType}
          onChange={setEntityType}
          disabled={pending}
        />
        <Field>
          <FieldLabel htmlFor="new-party-name">
            {partyNameLabel(entityType)}
          </FieldLabel>
          <Input
            ref={nameInputRef}
            id="new-party-name"
            required
            maxLength={200}
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setConfirmedDistinct(false)
            }}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="new-party-phone">Phone</FieldLabel>
          <Input
            id="new-party-phone"
            type="tel"
            autoComplete="tel"
            maxLength={32}
            value={phone}
            onChange={(event) => {
              setPhone(event.target.value)
              setConfirmedDistinct(false)
            }}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="new-party-email">Email</FieldLabel>
          <Input
            id="new-party-email"
            type="email"
            autoComplete="email"
            maxLength={254}
            value={email}
            onChange={(event) => {
              setEmail(event.target.value)
              setConfirmedDistinct(false)
            }}
          />
        </Field>
        {possibleMatches.length > 0 ? (
          <RecordPanel
            variant="muted"
            padding="sm"
            spacing="tight"
            className="flex flex-col"
          >
            <p className="font-medium">Possible existing record</p>
            <p className="text-foreground/70">
              Review the match before creating another profile.
            </p>
            {activeMatches.map((party) => {
              const ready = hasKind(party, kind)
              return (
                <Button
                  key={party.id}
                  type="button"
                  variant="outline"
                  className="w-full justify-start"
                  disabled={pending || matchingParty?.id === party.id}
                  onClick={async () => {
                    setMatchingParty(party)
                    if (ready) await finish(party.id)
                    else addRole.mutate(party)
                  }}
                >
                  {ready
                    ? `Use ${party.display_name}`
                    : kind === "supplier"
                      ? `Use ${party.display_name} as a supplier too`
                      : `Use ${party.display_name} as a customer too`}
                </Button>
              )
            })}
            {possibleMatches.some((party) => !party.is_active) ? (
              <p className="text-foreground/70">
                An archived match must be restored by an owner before reuse.
              </p>
            ) : null}
            <Field orientation="horizontal">
              <Checkbox
                id="new-party-distinct"
                checked={confirmedDistinct}
                onCheckedChange={(checked) => setConfirmedDistinct(checked)}
              />
              <FieldLabel htmlFor="new-party-distinct">
                This is a different person or business; create a separate
                record.
              </FieldLabel>
            </Field>
          </RecordPanel>
        ) : null}
        <Collapsible open={detailsExpanded} onOpenChange={setDetailsOpen}>
          <CollapsibleTrigger
            render={<Button type="button" variant="ghost" size="sm" />}
          >
            More details
          </CollapsibleTrigger>
          <CollapsibleContent>
            <FieldGroup density="comfortable">
              <PartyProfileFields
                disabled={pending}
                idPrefix="new-party-profile"
                entityType={entityType}
                value={commercialProfile}
                onChange={setCommercialProfile}
              />
              <Field>
                <FieldLabel htmlFor="new-party-notes">Internal note</FieldLabel>
                <Textarea
                  id="new-party-notes"
                  maxLength={2000}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                />
              </Field>
              {kind !== "both" ? (
                <Field orientation="horizontal">
                  <Checkbox
                    id="new-party-other-role"
                    checked={alsoOtherRole}
                    onCheckedChange={(checked) => setAlsoOtherRole(checked)}
                  />
                  <FieldLabel htmlFor="new-party-other-role">
                    {otherRoleLabel}
                  </FieldLabel>
                </Field>
              ) : null}
              {books ? (
                <FieldSet density="form">
                  <FieldLegend variant="label">
                    Pricing and payment terms
                  </FieldLegend>
                  {isCustomer ? (
                    <>
                      <Field>
                        <FieldLabel htmlFor="new-party-customer-group">
                          Customer group
                        </FieldLabel>
                        <AppSelect
                          id="new-party-customer-group"
                          value={customerGroupId}
                          onChange={setCustomerGroupId}
                          placeholder="Default or base price"
                          clearLabel="Default or base price"
                          options={(customerGroups.data ?? [])
                            .filter((group) => group.is_active)
                            .map((group) => ({
                              value: group.id,
                              label: group.name,
                            }))}
                        />
                      </Field>
                      <Field
                        data-invalid={!parsedCustomerTerms.valid || undefined}
                      >
                        <FieldLabel htmlFor="new-party-customer-terms">
                          Customer terms override (days)
                        </FieldLabel>
                        <Input
                          id="new-party-customer-terms"
                          value={customerTerms}
                          onChange={(event) =>
                            setCustomerTerms(event.target.value)
                          }
                          inputMode="numeric"
                          placeholder="Inherit group"
                          aria-invalid={!parsedCustomerTerms.valid}
                        />
                      </Field>
                    </>
                  ) : null}
                  {isSupplier ? (
                    <Field
                      data-invalid={!parsedSupplierTerms.valid || undefined}
                    >
                      <FieldLabel htmlFor="new-party-supplier-terms">
                        Supplier payment terms (days)
                      </FieldLabel>
                      <Input
                        id="new-party-supplier-terms"
                        value={supplierTerms}
                        onChange={(event) =>
                          setSupplierTerms(event.target.value)
                        }
                        inputMode="numeric"
                        placeholder="Due immediately"
                        aria-invalid={!parsedSupplierTerms.valid}
                      />
                    </Field>
                  ) : null}
                </FieldSet>
              ) : null}
            </FieldGroup>
          </CollapsibleContent>
        </Collapsible>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(error)}
          </p>
        ) : null}
      </FieldGroup>
    </FormSheet>
  )
}
