import { useState, type ReactNode } from "react"
import type { IconSvgElement } from "@hugeicons/react"
import {
  Briefcase01Icon,
  Building03Icon,
  InformationCircleIcon,
  Location01Icon,
  Mail01Icon,
  MapsLocation01Icon,
  SmartPhone01Icon,
  UserCircleIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { InlineField, type InlineEditor } from "@/components/inline-field"
import { Badge } from "@/components/ui/badge"
import {
  partyEmailProblem as emailProblem,
  partyEntityType,
  partyPhoneProblem as phoneProblem,
  type PartyCommercialProfile,
} from "@/lib/party-profile"
import { formatPhone } from "@/lib/phone-number"
import type { Party, PartyEntityType } from "@/lib/types"

const SUPPLIER_ROLE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "only", label: "Supplier only" },
  { value: "also", label: "Also a customer" },
]

const CUSTOMER_ROLE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "only", label: "Customer only" },
  { value: "also", label: "Also a supplier" },
]

import { mapLinkLabel } from "./party-contact-links"
import { type PartyExtraContactField } from "./party-request"
import {
  EmailActions,
  ExtraContacts,
  MapActions,
  MapLinkText,
  MAX_EXTRA_CONTACTS,
  PhoneActions,
} from "./party-sheet-fields"
import {
  ENTITY_OPTIONS,
  entityTypeLabel,
  entityTypeValue,
  profileProblem,
  usePartyFieldSave,
} from "./party-sheet-model"

/**
 * The detail rows a customer and a supplier share, each edited in place,
 * for their Details to place in their own order: name, type, legal name,
 * mobiles, emails, location, address, about and the contact person's rows.
 * Legal name, location and address show for a company, or once set.
 */
export function usePartyDetailFields(party: Party, canEdit: boolean) {
  const saveField = usePartyFieldSave(party)
  const company = partyEntityType(party) === "company"
  const [adding, setAdding] = useState<PartyExtraContactField | null>(null)
  // The + beside a main mobile or email, while there is room for one more.
  const addTo = (field: PartyExtraContactField) =>
    canEdit && !adding && (party[field]?.length ?? 0) < MAX_EXTRA_CONTACTS
      ? () => setAdding(field)
      : undefined
  const extras = (field: PartyExtraContactField) => (
    <ExtraContacts
      party={party}
      field={field}
      canEdit={canEdit}
      adding={adding === field}
      onAdd={addTo(field)}
      onAddDone={() => setAdding(null)}
    />
  )
  const map = party.map_url ? mapLinkLabel(party.map_url, party.address) : null

  const profileField = (
    field: keyof PartyCommercialProfile,
    props: {
      icon: IconSvgElement
      label: string
      addLabel: string
      editor?: InlineEditor
      display?: ReactNode
      actions?: ReactNode
    }
  ) => (
    <InlineField
      {...props}
      value={party[field] ?? ""}
      canEdit={canEdit}
      validate={(value) => profileProblem(party, field, value)}
      onSave={(value) => saveField({ field, value })}
    />
  )

  const hasContactPerson = Boolean(
    party.contact_name ||
    party.contact_role ||
    party.contact_phone ||
    party.contact_email ||
    party.contact_extra_phones?.length ||
    party.contact_extra_emails?.length
  )

  return {
    company,
    saveField,
    // A company's editor can add one; a saved contact person always shows,
    // even after the party becomes a person.
    showContactPerson: (company && canEdit) || hasContactPerson,
    /** On the supplier sheet: whether they also buy from the shop. */
    alsoCustomer: (
      <InlineField
        icon={UserCircleIcon}
        label="Also"
        value={party.is_customer ? "also" : "only"}
        display={
          party.is_customer ? (
            <Badge variant="outline">Also a customer</Badge>
          ) : (
            "Supplier only"
          )
        }
        addLabel="Supplier only"
        canEdit={canEdit}
        editor={{ kind: "select", options: SUPPLIER_ROLE_OPTIONS }}
        onSave={(value) =>
          saveField({ field: "is_customer", value: value === "also" })
        }
      />
    ),
    /** On the customer sheet: whether they also sell to the shop. */
    alsoSupplier: (
      <InlineField
        icon={UserCircleIcon}
        label="Also"
        value={party.is_supplier ? "also" : "only"}
        display={
          party.is_supplier ? (
            <Badge variant="outline">Also a supplier</Badge>
          ) : (
            "Customer only"
          )
        }
        addLabel="Customer only"
        canEdit={canEdit}
        editor={{ kind: "select", options: CUSTOMER_ROLE_OPTIONS }}
        onSave={(value) =>
          saveField({ field: "is_supplier", value: value === "also" })
        }
      />
    ),
    name: (
      <InlineField
        icon={UserIcon}
        label="Name"
        value={party.display_name}
        addLabel="Add name"
        canEdit={canEdit}
        editor={{ kind: "text", maxLength: 200 }}
        validate={(value) => (value.trim() ? undefined : "Enter a name.")}
        onSave={(value) => saveField({ field: "display_name", value })}
      />
    ),
    type: (
      <InlineField
        icon={company ? Building03Icon : UserIcon}
        label="Type"
        // Not yet classified stays blank, so choosing Person saves it too.
        value={entityTypeValue(partyEntityType(party))}
        display={entityTypeLabel(partyEntityType(party))}
        addLabel={entityTypeLabel("unknown")}
        canEdit={canEdit}
        editor={{ kind: "select", options: ENTITY_OPTIONS }}
        onSave={(value) =>
          saveField({ field: "entity_type", value: value as PartyEntityType })
        }
      />
    ),
    legalName:
      company || party.legal_name
        ? profileField("legal_name", {
            icon: Building03Icon,
            label: "Legal name",
            addLabel: "Add legal name",
            editor: { kind: "text", maxLength: 200 },
          })
        : null,
    /** The main mobile and the more saved under it. */
    mobiles: (
      <>
        <InlineField
          icon={SmartPhone01Icon}
          label="Mobile"
          value={party.phone ?? ""}
          display={<bdi>{formatPhone(party.phone ?? "")}</bdi>}
          addLabel="Add mobile"
          canEdit={canEdit}
          editor={{ kind: "phone" }}
          validate={phoneProblem}
          onSave={(value) => saveField({ field: "phone", value })}
          actions={
            party.phone ? (
              <PhoneActions phone={party.phone} onAdd={addTo("extra_phones")} />
            ) : null
          }
        />
        {extras("extra_phones")}
      </>
    ),
    /** The main email and the more saved under it. */
    emails: (
      <>
        <InlineField
          icon={Mail01Icon}
          label="Email"
          value={party.email ?? ""}
          addLabel="Add email"
          canEdit={canEdit}
          editor={{ kind: "text", type: "email", maxLength: 254 }}
          validate={emailProblem}
          onSave={(value) => saveField({ field: "email", value })}
          actions={
            party.email ? (
              <EmailActions email={party.email} onAdd={addTo("extra_emails")} />
            ) : null
          }
        />
        {extras("extra_emails")}
      </>
    ),
    location:
      company || party.map_url
        ? profileField("map_url", {
            icon: Location01Icon,
            label: "Location",
            addLabel: "Paste a map link",
            editor: { kind: "text", type: "url", maxLength: 2000 },
            display: map ? <MapLinkText map={map} /> : undefined,
            actions:
              party.map_url && map ? (
                <MapActions
                  mapUrl={party.map_url}
                  label={map.label}
                  provider={map.provider}
                />
              ) : null,
          })
        : null,
    address:
      company || party.address
        ? profileField("address", {
            icon: MapsLocation01Icon,
            label: "Address",
            addLabel: "Add address",
            editor: { kind: "multiline", maxLength: 2000 },
          })
        : null,
    about: (
      <InlineField
        icon={InformationCircleIcon}
        label="About"
        value={party.notes}
        addLabel="Add a short description"
        canEdit={canEdit}
        editor={{ kind: "multiline", maxLength: 2000 }}
        onSave={(value) => saveField({ field: "notes", value })}
      />
    ),
    /** The contact person's rows, for a "Contact person" section. */
    contactPerson: (
      <>
        {profileField("contact_name", {
          icon: UserIcon,
          label: "Name",
          addLabel: "Add contact name",
          editor: { kind: "text", maxLength: 200 },
        })}
        {profileField("contact_role", {
          icon: Briefcase01Icon,
          label: "Job title",
          addLabel: "Add job title",
          editor: { kind: "text", maxLength: 200 },
        })}
        {profileField("contact_phone", {
          icon: SmartPhone01Icon,
          label: "Mobile",
          addLabel: "Add contact mobile",
          editor: { kind: "phone" },
          display: <bdi>{formatPhone(party.contact_phone ?? "")}</bdi>,
          actions: party.contact_phone ? (
            <PhoneActions
              phone={party.contact_phone}
              onAdd={addTo("contact_extra_phones")}
            />
          ) : null,
        })}
        {extras("contact_extra_phones")}
        {profileField("contact_email", {
          icon: Mail01Icon,
          label: "Email",
          addLabel: "Add contact email",
          editor: { kind: "text", type: "email", maxLength: 254 },
          actions: party.contact_email ? (
            <EmailActions
              email={party.contact_email}
              onAdd={addTo("contact_extra_emails")}
            />
          ) : null,
        })}
        {extras("contact_extra_emails")}
      </>
    ),
  }
}
