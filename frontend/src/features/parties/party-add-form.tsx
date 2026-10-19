import { useRef, useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { IconSvgElement } from "@hugeicons/react"
import {
  Briefcase01Icon,
  Building03Icon,
  Mail01Icon,
  SmartPhone01Icon,
  UserAdd01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { errorMessage } from "@/components/form-utils"
import { PhoneNumberInput } from "@/components/phone-number-input"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { ChoiceTiles, type ChoiceTile } from "@/components/record-sheet-parts"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { createParty, fetchParties, updateParty } from "@/lib/api"
import {
  emptyPartyProfile,
  partyEmailProblem,
  partyPhoneProblem,
  partyProfileErrors,
} from "@/lib/party-profile"
import { keys, refreshPartyViews } from "@/lib/query-keys"
import type { PartyEntityType } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { PossibleMatches } from "./party-sheet-fields"
import {
  findPossibleMatches,
  hasKind,
  type ExistingParty,
  type PartyKind,
} from "./party-matches"
import { buildCreatePartyPayload } from "./party-request"

/** Where an in-flow add form was opened. */
export type PartyOrigin = "sale" | "purchase" | "trade_in"

type PartyAddValues = {
  name: string
  phone: string
  email: string
  contactName: string
  contactRole: string
  contactPhone: string
  contactEmail: string
}

const EMPTY_VALUES: PartyAddValues = {
  name: "",
  phone: "",
  email: "",
  contactName: "",
  contactRole: "",
  contactPhone: "",
  contactEmail: "",
}

const WORDS: Record<
  PartyKind,
  {
    noun: string
    title: string
    personHint: string
    companyHint: string
    otherRole: string
  }
> = {
  customer: {
    noun: "customer",
    title: "Add customer",
    personHint: "Someone buying for themselves",
    companyHint: "A business and the person you deal with",
    otherRole: "Also a supplier",
  },
  supplier: {
    noun: "supplier",
    title: "Add supplier",
    personHint: "Someone you buy stock from directly",
    companyHint: "A business and the person you order from",
    otherRole: "Also a customer",
  },
  both: {
    noun: "customer",
    title: "Add trade-in customer",
    personHint: "Someone buying for themselves",
    companyHint: "A business and the person you deal with",
    otherRole: "",
  },
}

/**
 * Adding a customer or supplier, as the Customers sheet set it: Person or
 * Company as two large choices, then the same one-line rows the profile
 * shows (name, mobile, email, and for a company its contact person). Saving
 * hands the new record's id on; the profile is where everything else
 * (address, picture, terms) is added. A typed name, mobile or email that
 * matches an existing record offers it first (adding the missing role).
 *
 * In the middle of a sale, purchase or trade-in (`origin`), the type starts
 * as Person (Company for a supplier) so the name can be typed at once, and
 * More details holds the other role.
 */
export function usePartyAdd({
  kind,
  active,
  origin,
  initialName = "",
  existingParties,
  onCreated,
}: {
  kind: PartyKind
  /** The sheet is open on the add form. */
  active: boolean
  origin?: PartyOrigin
  /**
   * Prefills the name, e.g. from a combobox search. Read when the form
   * mounts, so callers remount it (by key) for each new prefill.
   */
  initialName?: string
  /** Records to check for a duplicate; when omitted they load while active. */
  existingParties?: readonly ExistingParty[]
  /** The new (or reused) record's id. */
  onCreated: (partyId: string) => void | Promise<void>
}) {
  const queryClient = useQueryClient()
  const words = WORDS[kind]
  const idPrefix = `new-${kind === "supplier" ? "supplier" : "customer"}`
  const startType: PartyEntityType | null = origin
    ? kind === "supplier"
      ? "company"
      : "person"
    : null
  const nameRef = useRef<HTMLInputElement>(null)
  const [type, setType] = useState<PartyEntityType | null>(startType)
  const [values, setValues] = useState<PartyAddValues>({
    ...EMPTY_VALUES,
    name: initialName,
  })
  const [alsoOtherRole, setAlsoOtherRole] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [confirmedDistinct, setConfirmedDistinct] = useState(false)
  const [using, setUsing] = useState<ExistingParty | null>(null)
  // Remounts the rows on reset: the mobile field keeps its own typed parts.
  const [round, setRound] = useState(0)
  // The registers page their own rows, so the full contact list loads only
  // while adding, to offer an existing record before a duplicate.
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: active && !existingParties,
  })
  const company = type === "company"
  const profile = {
    ...emptyPartyProfile,
    ...(company
      ? {
          contact_name: values.contactName,
          contact_role: values.contactRole,
          contact_phone: values.contactPhone,
          contact_email: values.contactEmail,
        }
      : {}),
  }
  const profileErrors = partyProfileErrors(profile)
  const problems = {
    name: values.name.trim() ? undefined : "Enter a name.",
    phone: partyPhoneProblem(values.phone),
    email: partyEmailProblem(values.email),
    contactPhone: profileErrors.contact_phone,
    contactEmail: profileErrors.contact_email,
  }
  const valid = Object.values(problems).every((problem) => !problem)
  const matches = findPossibleMatches(
    existingParties ?? parties.data ?? [],
    values
  )

  function reset() {
    setType(startType)
    setValues(EMPTY_VALUES)
    setAlsoOtherRole(false)
    setDetailsOpen(false)
    setSubmitted(false)
    setConfirmedDistinct(false)
    setUsing(null)
    setRound((current) => current + 1)
    create.reset()
    addRole.reset()
  }

  async function finish(partyId: string) {
    await refreshPartyViews(queryClient)
    await onCreated(partyId)
    reset()
  }

  const create = useMutation({
    mutationFn: () =>
      createParty(
        buildCreatePartyPayload({
          displayName: values.name,
          entityType: type ?? "person",
          isCustomer: kind !== "supplier" || alsoOtherRole,
          isSupplier: kind !== "customer" || alsoOtherRole,
          phone: values.phone,
          email: values.email,
          notes: "",
          profile,
          books: false,
          customerGroupId: "",
          customerTermsDays: null,
          supplierTermsDays: null,
          sourceContext: origin,
        })
      ),
    // The profile shows at once, without a loading step.
    onSuccess: (party) => {
      queryClient.setQueryData(keys.party(party.id), party)
      return finish(party.id)
    },
  })
  // A matching record gains the missing role; the rest stays as it is.
  const addRole = useMutation({
    mutationFn: (party: ExistingParty) =>
      updateParty(party.id, {
        display_name: party.display_name,
        is_customer: party.is_customer === true || kind !== "supplier",
        is_supplier: party.is_supplier === true || kind !== "customer",
      }),
    onSuccess: (party) => finish(party.id),
    // A failed attempt leaves Use free to try again.
    onError: () => setUsing(null),
  })
  const pending = create.isPending || addRole.isPending
  const failure = create.error ?? addRole.error

  function update(field: keyof PartyAddValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    if (field === "name" || field === "phone" || field === "email")
      setConfirmedDistinct(false)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    if (!valid || pending) return
    if (matches.length && !confirmedDistinct) return
    create.mutate()
  }

  const shownProblem = (problem: string | undefined) =>
    submitted ? problem : undefined

  const row = (
    field: keyof PartyAddValues,
    props: {
      icon: IconSvgElement
      label: string
      kind?: "text" | "email" | "phone"
      problem?: string
      required?: boolean
    }
  ) => {
    const id = `${idPrefix}-${field}`
    const problem = shownProblem(props.problem)
    const fieldProps = {
      id,
      disabled: pending,
      "aria-invalid": problem ? true : undefined,
      "aria-describedby": problem ? `${id}-error` : undefined,
    }
    return (
      <RecordFieldRow icon={props.icon} label={props.label} htmlFor={id}>
        {props.kind === "phone" ? (
          <PhoneNumberInput
            {...fieldProps}
            value={values[field]}
            maxLength={28}
            onChange={(value) => update(field, value)}
          />
        ) : (
          <Input
            {...fieldProps}
            ref={field === "name" ? nameRef : undefined}
            type={props.kind === "email" ? "email" : "text"}
            autoComplete="off"
            dir={props.kind === "email" ? "ltr" : "auto"}
            aria-required={props.required}
            maxLength={props.kind === "email" ? 254 : 200}
            value={values[field]}
            onChange={(event) => update(field, event.target.value)}
          />
        )}
        {problem ? <FieldError id={`${id}-error`}>{problem}</FieldError> : null}
      </RecordFieldRow>
    )
  }

  const typeChoices: readonly ChoiceTile<PartyEntityType>[] = [
    {
      value: "person",
      icon: UserIcon,
      label: "Person",
      hint: words.personHint,
    },
    {
      value: "company",
      icon: Building03Icon,
      label: "Company",
      hint: words.companyHint,
    },
  ]

  // In a sale or purchase, More details holds the other role. It stays open
  // once ticked, so the choice is never hidden.
  const moreDetails =
    origin && kind !== "both" ? (
      <Collapsible
        open={detailsOpen || alsoOtherRole}
        onOpenChange={setDetailsOpen}
      >
        <CollapsibleTrigger
          render={<Button type="button" variant="ghost" size="sm" />}
        >
          More details
        </CollapsibleTrigger>
        <CollapsibleContent>
          <Field orientation="horizontal">
            <Checkbox
              id={`${idPrefix}-other-role`}
              checked={alsoOtherRole}
              disabled={pending}
              onCheckedChange={(checked) => setAlsoOtherRole(checked)}
            />
            <FieldLabel htmlFor={`${idPrefix}-other-role`}>
              {words.otherRole}
            </FieldLabel>
          </Field>
        </CollapsibleContent>
      </Collapsible>
    ) : null

  const body =
    type === null ? (
      <ChoiceTiles
        intro="Who are you adding? You can change this later."
        choices={typeChoices}
        onChoose={setType}
      />
    ) : (
      <RecordSections key={round}>
        <RecordFieldSection title={company ? "Company" : "Contact"}>
          {row("name", {
            icon: company ? Building03Icon : UserIcon,
            label: "Name",
            problem: problems.name,
            required: true,
          })}
          <RecordFieldRow
            icon={company ? Building03Icon : UserIcon}
            label="Type"
            htmlFor={`${idPrefix}-type`}
          >
            <NativeSelect
              id={`${idPrefix}-type`}
              className="w-full"
              value={type}
              disabled={pending}
              onChange={(event) =>
                setType(event.target.value === "company" ? "company" : "person")
              }
            >
              <NativeSelectOption value="person">Person</NativeSelectOption>
              <NativeSelectOption value="company">Company</NativeSelectOption>
            </NativeSelect>
          </RecordFieldRow>
          {row("phone", {
            icon: SmartPhone01Icon,
            label: "Mobile",
            kind: "phone",
            problem: problems.phone,
          })}
          {row("email", {
            icon: Mail01Icon,
            label: "Email",
            kind: "email",
            problem: problems.email,
          })}
        </RecordFieldSection>
        {company ? (
          <RecordFieldSection title="Contact person">
            {row("contactName", { icon: UserIcon, label: "Name" })}
            {row("contactRole", { icon: Briefcase01Icon, label: "Job title" })}
            {row("contactPhone", {
              icon: SmartPhone01Icon,
              label: "Mobile",
              kind: "phone",
              problem: problems.contactPhone,
            })}
            {row("contactEmail", {
              icon: Mail01Icon,
              label: "Email",
              kind: "email",
              problem: problems.contactEmail,
            })}
          </RecordFieldSection>
        ) : null}
        {moreDetails}
        <PossibleMatches
          idPrefix={idPrefix}
          kind={kind}
          matches={matches}
          pending={pending}
          usingId={using?.id}
          confirmedDistinct={confirmedDistinct}
          onConfirmedDistinctChange={setConfirmedDistinct}
          onUse={async (party) => {
            setUsing(party)
            if (hasKind(party, kind)) await finish(party.id)
            else addRole.mutate(party)
          }}
        />
        {submitted && matches.length > 0 && !confirmedDistinct ? (
          <p role="alert" className="text-sm text-destructive">
            Use the existing record, or tick that this is a different one.
          </p>
        ) : null}
        {failure ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{errorMessage(failure)}</AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    )

  const typed = (Object.keys(values) as (keyof PartyAddValues)[]).some(
    (field) =>
      values[field].trim() !== (field === "name" ? initialName.trim() : "")
  )

  return {
    /** The header icon, where the new record's picture will go. */
    icon: type === null ? UserAdd01Icon : company ? Building03Icon : UserIcon,
    /** The RecordAddSheet settings for the add form. */
    sheet: {
      title: words.title,
      dirty:
        typed || alsoOtherRole || (startType !== null && type !== startType),
      pending,
      form: { onSubmit: submit, noValidate: true },
      footer:
        type === null ? null : (
          <Button type="submit" disabled={pending}>
            {create.isPending
              ? "Saving…"
              : origin
                ? "Save and select"
                : `Save ${words.noun}`}
          </Button>
        ),
    },
    body,
    reset,
    /** The name field, focused first when the form opens on it. */
    nameRef,
  }
}
