import { useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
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
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { PossibleMatches } from "./party-create-sheet"
import {
  findPossibleMatches,
  hasKind,
  type ExistingParty,
} from "./party-matches"
import { buildCreatePartyPayload } from "./party-request"

type SupplierType = "person" | "company"

type SupplierAddValues = {
  name: string
  phone: string
  email: string
  contactName: string
  contactRole: string
  contactPhone: string
  contactEmail: string
}

const EMPTY_VALUES: SupplierAddValues = {
  name: "",
  phone: "",
  email: "",
  contactName: "",
  contactRole: "",
  contactPhone: "",
  contactEmail: "",
}

const TYPE_CHOICES: readonly ChoiceTile<SupplierType>[] = [
  {
    value: "person",
    icon: UserIcon,
    label: "Person",
    hint: "Someone you buy stock from directly",
  },
  {
    value: "company",
    icon: Building03Icon,
    label: "Company",
    hint: "A business and the person you order from",
  },
]

/**
 * Adding a supplier inside the supplier sheet itself, as on Customers:
 * first Person or Company as two large choices, then the same one-line rows
 * the profile shows (name, mobile, email, and for a company its contact
 * person). Saving hands the new record's id to the sheet, which then shows
 * the full profile where everything else (address, payment terms, the
 * customer role) is added with Edit. A typed name, mobile or email that
 * matches an existing record offers it first, as the other add forms do.
 */
export function useSupplierAdd({
  active,
  onCreated,
}: {
  /** The sheet is open on the add form. */
  active: boolean
  /** The new (or reused) supplier's id: the sheet opens its profile. */
  onCreated: (partyId: string) => void
}) {
  const queryClient = useQueryClient()
  const [type, setType] = useState<SupplierType | null>(null)
  const [values, setValues] = useState<SupplierAddValues>(EMPTY_VALUES)
  const [submitted, setSubmitted] = useState(false)
  const [confirmedDistinct, setConfirmedDistinct] = useState(false)
  const [using, setUsing] = useState<ExistingParty | null>(null)
  // The register pages its own rows, so the full contact list loads only
  // while adding, to offer an existing record before a duplicate.
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: active,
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
  const matches = findPossibleMatches(parties.data ?? [], values)

  function reset() {
    setType(null)
    setValues(EMPTY_VALUES)
    setSubmitted(false)
    setConfirmedDistinct(false)
    setUsing(null)
    create.reset()
    addRole.reset()
  }

  async function finish(partyId: string) {
    await refreshPartyViews(queryClient)
    onCreated(partyId)
    reset()
  }

  const create = useMutation({
    mutationFn: () =>
      createParty(
        buildCreatePartyPayload({
          displayName: values.name,
          entityType: type ?? "person",
          isCustomer: false,
          isSupplier: true,
          phone: values.phone,
          email: values.email,
          notes: "",
          profile,
          books: false,
          customerGroupId: "",
          customerTermsDays: null,
          supplierTermsDays: null,
        })
      ),
    // The profile shows at once, without a loading step.
    onSuccess: (party) => {
      queryClient.setQueryData(keys.party(party.id), party)
      return finish(party.id)
    },
  })
  // A matching customer becomes a supplier too; the rest stays as it is.
  const addRole = useMutation({
    mutationFn: (party: ExistingParty) =>
      updateParty(party.id, {
        display_name: party.display_name,
        is_customer: party.is_customer === true,
        is_supplier: true,
      }),
    onSuccess: (party) => finish(party.id),
    // A failed attempt leaves Use free to try again.
    onError: () => setUsing(null),
  })
  const pending = create.isPending || addRole.isPending
  const failure = create.error ?? addRole.error

  function update(field: keyof SupplierAddValues, value: string) {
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
    field: keyof SupplierAddValues,
    props: {
      icon: IconSvgElement
      label: string
      kind?: "text" | "email" | "phone"
      problem?: string
      required?: boolean
    }
  ) => {
    const id = `new-supplier-${field}`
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

  const body =
    type === null ? (
      <ChoiceTiles
        intro="Who are you adding? You can change this later."
        choices={TYPE_CHOICES}
        onChoose={setType}
      />
    ) : (
      <RecordSections>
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
            htmlFor="new-supplier-type"
          >
            <NativeSelect
              id="new-supplier-type"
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
        <PossibleMatches
          idPrefix="new-supplier"
          kind="supplier"
          matches={matches}
          pending={pending}
          usingId={using?.id}
          confirmedDistinct={confirmedDistinct}
          onConfirmedDistinctChange={setConfirmedDistinct}
          onUse={async (party) => {
            setUsing(party)
            if (hasKind(party, "supplier")) await finish(party.id)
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

  return {
    /** The FormSheet settings for the add form. */
    sheet: {
      title: "Add supplier",
      // The profile's header band, with an icon where its picture goes.
      headerLayout: "record" as const,
      titleLeading: (
        <Avatar>
          <AvatarFallback>
            <HugeiconsIcon
              icon={
                type === null
                  ? UserAdd01Icon
                  : company
                    ? Building03Icon
                    : UserIcon
              }
              aria-hidden="true"
            />
          </AvatarFallback>
        </Avatar>
      ),
      dirty: Object.values(values).some((value) => value.trim() !== ""),
      pending,
      form: { onSubmit: submit, noValidate: true },
      footer:
        type === null ? null : (
          <Button type="submit" disabled={pending}>
            {create.isPending ? "Saving…" : "Save supplier"}
          </Button>
        ),
    },
    body,
    reset,
  }
}
