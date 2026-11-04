import { useId, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

import { InlineField, type InlineEditor } from "@/components/inline-field"
import { RecordStatusField } from "@/components/record-status-field"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { restoreParty } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import {
  partyEmailProblem as emailProblem,
  partyEntityType,
  partyPhoneProblem as phoneProblem,
  type PartyCommercialProfile,
} from "@/lib/party-profile"
import { formatPhone } from "@/lib/phone-number"
import { refreshPartyViews } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import { useBusinessAction } from "@/lib/use-business-action"
import type { Party, PartyEntityType } from "@/lib/types"

const SUPPLIER_ROLE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "only", label: "Supplier only" },
  { value: "also", label: "Also a customer" },
]

const CUSTOMER_ROLE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "only", label: "Customer only" },
  { value: "also", label: "Also a supplier" },
]

import { PartyArchiveDialog } from "./party-archive-dialog"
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
  type PartyRecordKind,
} from "./party-sheet-model"

/**
 * The detail rows a customer and a supplier share, each edited in place,
 * for their Details to place in their own order: name, type, legal name,
 * mobiles, emails, location, address, about, Also, Status and the contact
 * person's rows. Legal name, location and address show for a company, or
 * once set. Only the owner archives or restores, and archiving asks for a
 * reason and the name first.
 */
export function usePartyDetailFields(
  party: Party,
  canEdit: boolean,
  kind: PartyRecordKind
) {
  const saveField = usePartyFieldSave(party, kind)
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const owner = user?.role === "owner"
  const [archiveOpen, setArchiveOpen] = useState(false)
  const statusFieldId = useId()
  const alsoFieldId = useId()
  // The role being removed while its "Stop treating..." question is open.
  const [roleRemoval, setRoleRemoval] = useState<{
    role: PartyRecordKind
    answer: (confirmed: boolean) => void
  } | null>(null)
  const askToRemove = (role: PartyRecordKind) => (value: string) =>
    value === "only"
      ? new Promise<boolean>((answer) => setRoleRemoval({ role, answer }))
      : true
  const answerRoleRemoval = (confirmed: boolean) => {
    roleRemoval?.answer(confirmed)
    setRoleRemoval(null)
  }
  // The server refuses a cashier's role removal when it would clear terms,
  // a pricing group or a credit limit the books roles set. A cashier never
  // sees credit limits, so for them a customer role on a supplier stays
  // read-only; adding a role is always allowed.
  const canRemoveCustomerRole = books
  const canRemoveSupplierRole =
    books || party.supplier_payment_terms_days == null
  const roleRemovalDialog = (
    <AlertDialog
      open={roleRemoval !== null}
      onOpenChange={(next) => {
        if (!next) answerRoleRemoval(false)
      }}
    >
      <AlertDialogContent
        size="sm"
        finalFocus={() => document.getElementById(alsoFieldId) ?? true}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            Stop treating {party.display_name} as a{" "}
            {roleRemoval?.role === "customer" ? "customer" : "supplier"}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {roleRemoval?.role === "customer"
              ? "They drop out of the Customers list and can no longer be picked for a sale. Their pricing group, payment terms and credit limit are cleared. Past records stay as they are."
              : "They drop out of the Suppliers list and can no longer be picked for a purchase or a supplier payment. Their supplier payment terms are cleared. Past records stay as they are."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            {roleRemoval?.role === "customer"
              ? "Keep as customer"
              : "Keep as supplier"}
          </AlertDialogCancel>
          <AlertDialogAction onClick={() => answerRoleRemoval(true)}>
            {roleRemoval?.role === "customer"
              ? "Make supplier only"
              : "Make customer only"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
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
      kind={kind}
      adding={adding === field}
      onAdd={addTo(field)}
      onAddDone={() => setAdding(null)}
    />
  )
  const map = party.map_url ? mapLinkLabel(party.map_url, party.address) : null

  const profileField = (
    field: keyof PartyCommercialProfile,
    props: {
      label: string
      placeholder?: string
      editor?: InlineEditor
      display?: ReactNode
      actions?: ReactNode
      half?: boolean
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

  // On the supplier sheet: whether they also buy from the shop.
  const alsoCustomer = (
    <InlineField
      label="Also"
      half
      value={party.is_customer ? "also" : "only"}
      display={
        party.is_customer ? (
          <Badge variant="outline">Also a customer</Badge>
        ) : (
          "Supplier only"
        )
      }
      canEdit={canEdit && (!party.is_customer || canRemoveCustomerRole)}
      editor={{ kind: "select", options: SUPPLIER_ROLE_OPTIONS }}
      id={alsoFieldId}
      confirm={party.is_customer ? askToRemove("customer") : undefined}
      onSave={(value) =>
        saveField({ field: "is_customer", value: value === "also" })
      }
    />
  )
  // On the customer sheet: whether they also sell to the shop.
  const alsoSupplier = (
    <InlineField
      label="Also"
      half
      value={party.is_supplier ? "also" : "only"}
      display={
        party.is_supplier ? (
          <Badge variant="outline">Also a supplier</Badge>
        ) : (
          "Customer only"
        )
      }
      canEdit={canEdit && (!party.is_supplier || canRemoveSupplierRole)}
      editor={{ kind: "select", options: CUSTOMER_ROLE_OPTIONS }}
      id={alsoFieldId}
      confirm={party.is_supplier ? askToRemove("supplier") : undefined}
      onSave={(value) =>
        saveField({ field: "is_supplier", value: value === "also" })
      }
    />
  )

  return {
    company,
    saveField,
    // A company's editor can add one; a saved contact person always shows,
    // even after the party becomes a person.
    showContactPerson: (company && canEdit) || hasContactPerson,
    /**
     * The Also row. A sheet opened for a party without that sheet's role
     * (a supplier-only party at /customers/$id) shows the role it does have,
     * so the row never claims "Customer only" for a supplier.
     */
    role: (
      <>
        {kind === "customer"
          ? party.is_customer
            ? alsoSupplier
            : alsoCustomer
          : party.is_supplier
            ? alsoCustomer
            : alsoSupplier}
        {roleRemovalDialog}
      </>
    ),
    status: (
      <>
        <RecordStatusField
          id={statusFieldId}
          active={party.is_active}
          canEdit={canEdit && owner}
          name={party.display_name}
          onArchive={() => setArchiveOpen(true)}
          onChange={async (active) => {
            if (!active) return
            await businessAction(() => restoreParty(party.id))
            await refreshPartyViews(queryClient, party.id)
          }}
          half
        />
        {owner ? (
          <PartyArchiveDialog
            party={party}
            open={archiveOpen}
            onOpenChange={setArchiveOpen}
            returnFocusId={statusFieldId}
            onArchived={async () => {
              toast.success("Archived. Find it in the Archived view.")
              await refreshPartyViews(queryClient, party.id)
            }}
          />
        ) : null}
      </>
    ),
    name: (
      <InlineField
        label="Name"
        value={party.display_name}
        half
        canEdit={canEdit}
        editor={{ kind: "text", maxLength: 200 }}
        validate={(value) => (value.trim() ? undefined : "Enter a name.")}
        onSave={(value) => saveField({ field: "display_name", value })}
      />
    ),
    type: (
      <InlineField
        label="Type"
        half
        // Not yet classified stays blank, so choosing Person saves it too.
        value={entityTypeValue(partyEntityType(party))}
        display={entityTypeLabel(partyEntityType(party))}
        placeholder={entityTypeLabel("unknown")}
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
            label: "Legal name",
            editor: { kind: "text", maxLength: 200 },
          })
        : null,
    /** The main mobile and the more saved under it. */
    mobiles: (
      <>
        <InlineField
          label="Mobile"
          value={party.phone ?? ""}
          display={<bdi>{formatPhone(party.phone ?? "")}</bdi>}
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
          label="Email"
          value={party.email ?? ""}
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
            label: "Location",
            placeholder: "Paste a map link",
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
            label: "Address",
            editor: { kind: "multiline", maxLength: 2000 },
          })
        : null,
    about: (
      <InlineField
        label="About"
        value={party.notes}
        canEdit={canEdit}
        editor={{ kind: "multiline", maxLength: 2000 }}
        onSave={(value) => saveField({ field: "notes", value })}
      />
    ),
    /** The contact person's rows, for a "Contact person" section. */
    contactPerson: (
      <>
        {profileField("contact_name", {
          label: "Name",
          editor: { kind: "text", maxLength: 200 },
          half: true,
        })}
        {profileField("contact_role", {
          label: "Job title",
          editor: { kind: "text", maxLength: 200 },
          half: true,
        })}
        {profileField("contact_phone", {
          label: "Mobile",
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
          label: "Email",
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
