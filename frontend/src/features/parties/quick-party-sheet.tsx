import { PartyEntityFields, type PartyEntityType } from "./party-entity-fields"
import { PartyProfileFields } from "./party-profile-fields"
import {
  emptyPartyProfile,
  partyNameLabel,
  partyProfileErrors,
  partyProfilePatch,
} from "@/lib/party-profile"
import { Checkbox } from "@/components/ui/checkbox"
import { RecordPanel } from "@/components/ui/record-panel"
import { useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { createParty } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Party } from "@/lib/types"

type PartyOrigin = "sale" | "purchase" | "trade_in"
type PartyKind = "customer" | "supplier" | "both"
type ExistingParty = Pick<
  Party,
  "id" | "display_name" | "is_customer" | "is_active"
> &
  Partial<Pick<Party, "is_supplier" | "phone" | "email">>

export function QuickPartySheet({
  open,
  onOpenChange,
  origin,
  kind,
  existingParties,
  onSelected,
  initialName = "",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  origin: PartyOrigin
  kind: PartyKind
  existingParties: ExistingParty[]
  onSelected: (partyId: string) => void | Promise<void>
  /**
   * Prefills the name, e.g. from a combobox search. Read when the sheet
   * mounts, so callers remount it (by key) for each new prefill.
   */
  initialName?: string
}) {
  const queryClient = useQueryClient()
  const nameInputRef = useRef<HTMLInputElement>(null)
  const [entityType, setEntityType] = useState<PartyEntityType>("person")
  const [commercialProfile, setCommercialProfile] = useState(emptyPartyProfile)
  const commercialErrors = partyProfileErrors(commercialProfile)
  const [name, setName] = useState(initialName)
  const [phone, setPhone] = useState("")
  const [email, setEmail] = useState("")
  const [notes, setNotes] = useState("")
  const [confirmedDistinct, setConfirmedDistinct] = useState(false)
  const [matchingParty, setMatchingParty] = useState<ExistingParty | null>(null)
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
  const eligibleMatches = possibleMatches.filter(
    (party) =>
      party.is_active &&
      (kind === "both"
        ? party.is_customer && party.is_supplier
        : kind === "customer"
          ? party.is_customer
          : party.is_supplier)
  )
  const create = useMutation({
    mutationFn: () =>
      createParty({
        display_name: name.trim(),
        entity_type: entityType,
        ...partyProfilePatch(commercialProfile),
        is_customer: kind !== "supplier",
        is_supplier: kind !== "customer",
        phone: phone.trim(),
        email: email.trim(),
        notes: notes.trim(),
        source_context: origin,
      }),
    onSuccess: async (party) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.parties }),
        queryClient.invalidateQueries({ queryKey: keys.sellCustomers }),
      ])
      await onSelected(party.id)
      reset()
      onOpenChange(false)
    },
  })

  function reset() {
    setEntityType("person")
    setCommercialProfile(emptyPartyProfile)
    setName("")
    setPhone("")
    setEmail("")
    setNotes("")
    setConfirmedDistinct(false)
    setMatchingParty(null)
    create.reset()
  }

  const roleLabel = kind === "both" ? "trade-in customer" : kind
  const canCreate =
    name.trim().length > 0 &&
    (!possibleMatches.length || confirmedDistinct) &&
    !create.isPending &&
    Object.keys(commercialErrors).length === 0

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={`Add ${roleLabel}`}
      initialFocusRef={nameInputRef}
      dirty={Boolean(
        entityType !== "person" ||
        (initialName ? name.trim() !== initialName.trim() : name) ||
        phone ||
        email ||
        notes ||
        Object.values(commercialProfile).some(Boolean)
      )}
      pending={create.isPending}
      onDiscard={reset}
      footer={
        <Button type="submit" disabled={!canCreate}>
          {create.isPending ? "Saving…" : "Save and select"}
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
          idPrefix="quick-party"
          value={entityType}
          onChange={setEntityType}
          disabled={create.isPending}
        />
        <Field>
          <FieldLabel htmlFor="quick-party-name">
            {partyNameLabel(entityType)}
          </FieldLabel>
          <Input
            ref={nameInputRef}
            id="quick-party-name"
            required
            maxLength={200}
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setConfirmedDistinct(false)
            }}
          />
        </Field>
        {entityType === "company" ||
        Object.values(commercialProfile).some(Boolean) ? (
          <PartyProfileFields
            disabled={create.isPending}
            idPrefix="quick-party-profile"
            entityType={entityType}
            value={commercialProfile}
            onChange={setCommercialProfile}
          />
        ) : null}
        <Field>
          <FieldLabel htmlFor="quick-party-phone">Phone</FieldLabel>
          <Input
            id="quick-party-phone"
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
          <FieldLabel htmlFor="quick-party-email">Email</FieldLabel>
          <Input
            id="quick-party-email"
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
        <Field>
          <FieldLabel htmlFor="quick-party-notes">Internal note</FieldLabel>
          <Textarea
            id="quick-party-notes"
            maxLength={2000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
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
            {eligibleMatches.map((party) => (
              <Button
                key={party.id}
                type="button"
                variant="outline"
                className="w-full justify-start"
                disabled={matchingParty?.id === party.id}
                onClick={async () => {
                  setMatchingParty(party)
                  await onSelected(party.id)
                  reset()
                  onOpenChange(false)
                }}
              >
                Use {party.display_name}
              </Button>
            ))}
            {possibleMatches.some((party) => !party.is_active) ? (
              <p className="text-foreground/70">
                An archived match must be restored by an owner before reuse.
              </p>
            ) : null}
            {possibleMatches
              .filter(
                (party) =>
                  !eligibleMatches.some((eligible) => eligible.id === party.id)
              )
              .map((party) => (
                <a
                  key={party.id}
                  href={`/parties/${encodeURIComponent(party.id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block font-medium text-primary underline underline-offset-4"
                >
                  Review {party.display_name} and{" "}
                  {party.is_active ? "enable the required role" : "restore it"}
                </a>
              ))}
            <Field orientation="horizontal">
              <Checkbox
                id="quick-party-distinct"
                checked={confirmedDistinct}
                onCheckedChange={(checked) => setConfirmedDistinct(checked)}
              />
              <FieldLabel htmlFor="quick-party-distinct">
                This is a different person or business; create a separate
                record.
              </FieldLabel>
            </Field>
          </RecordPanel>
        ) : null}
        {create.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(create.error)}
          </p>
        ) : null}
      </FieldGroup>
    </FormSheet>
  )
}
