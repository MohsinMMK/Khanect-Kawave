import { type RecordsTableColumn } from "@/components/records-table"
import {
  ContactListCell,
  RecordLinkCell,
  TextCell,
} from "@/components/register-cells"
import { Badge } from "@/components/ui/badge"
import { contactList } from "@/lib/export-table"
import { partyEntityType } from "@/lib/party-profile"
import { formatPhone } from "@/lib/phone-number"
import { formatPostedOn } from "@/lib/posted-on"
import type { Party } from "@/lib/types"

import { PartyAvatar } from "./party-avatar"
import { mapLinkLabel } from "./party-contact-links"
import { entityTypeLabel, type PartyRecordKind } from "./party-sheet-model"

/** The columns the Customers and Suppliers registers both list. */
type SharedPartyColumn =
  | "name"
  | "type"
  | "phone"
  | "email"
  | "legal"
  | "contact"
  | "role"
  | "contactPhone"
  | "contactEmail"
  | "location"
  | "address"
  | "about"
  | "added"

/** Search wording shared by both registers: they search the same fields. */
export const PARTY_SEARCH_PLACEHOLDER = "Find name, phone, email or contact"

/**
 * The party columns of the Customers and Suppliers registers, by id. Each
 * page adds its own (customer group and balance, supplier terms). A long
 * name truncates within its cell; the full name stays in the title and the
 * sheet. On a phone the customer register keeps Balance and Still owed
 * beside the name, the supplier register keeps Mobile.
 */
export function partyRegisterColumns<R extends Party>(
  kind: PartyRecordKind,
  onOpen: (row: R) => void
): Record<SharedPartyColumn, RecordsTableColumn<R>> {
  const customer = kind === "customer"
  return {
    name: {
      id: "name",
      header: customer ? "Customer" : "Supplier",
      sortKey: "name",
      cell: (row) => (
        <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
          <PartyAvatar party={row} size="sm" />
          <RecordLinkCell
            label={row.display_name}
            accessibleLabel={`Show ${row.display_name}`}
            onOpen={() => onOpen(row)}
          />
          {(customer ? row.is_supplier : row.is_customer) ? (
            <Badge variant="outline" className="max-xl:hidden">
              {customer ? "Also a supplier" : "Also a customer"}
            </Badge>
          ) : null}
        </span>
      ),
    },
    type: {
      id: "type",
      header: "Type",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => entityTypeLabel(partyEntityType(row)),
    },
    phone: {
      id: "phone",
      header: "Mobile",
      hideable: true,
      hideOnMobile: customer,
      exportValue: (row) =>
        contactList(row.phone, row.extra_phones, formatPhone),
      cell: (row) => (
        <ContactListCell
          main={row.phone}
          extras={row.extra_phones}
          format={formatPhone}
        />
      ),
    },
    email: {
      id: "email",
      header: "Email",
      hideable: true,
      hideOnMobile: true,
      exportValue: (row) => contactList(row.email, row.extra_emails),
      cell: (row) => (
        <ContactListCell main={row.email} extras={row.extra_emails} />
      ),
    },
    legal: {
      id: "legal",
      header: "Legal name",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.legal_name} />,
    },
    contact: {
      id: "contact",
      header: "Contact person",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.contact_name} />,
    },
    role: {
      id: "role",
      header: "Job title",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.contact_role} />,
    },
    contactPhone: {
      id: "contactPhone",
      header: "Contact mobile",
      hideable: true,
      hideOnMobile: true,
      exportValue: (row) =>
        contactList(row.contact_phone, row.contact_extra_phones, formatPhone),
      cell: (row) => (
        <ContactListCell
          main={row.contact_phone}
          extras={row.contact_extra_phones}
          format={formatPhone}
        />
      ),
    },
    contactEmail: {
      id: "contactEmail",
      header: "Contact email",
      hideable: true,
      hideOnMobile: true,
      exportValue: (row) =>
        contactList(row.contact_email, row.contact_extra_emails),
      cell: (row) => (
        <ContactListCell
          main={row.contact_email}
          extras={row.contact_extra_emails}
        />
      ),
    },
    location: {
      id: "location",
      header: "Location",
      hideable: true,
      hideOnMobile: true,
      cell: (row) =>
        row.map_url ? (
          <TextCell value={mapLinkLabel(row.map_url, row.address).label} />
        ) : (
          "—"
        ),
    },
    address: {
      id: "address",
      header: "Address",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.address} />,
    },
    about: {
      id: "about",
      header: "About",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.notes} />,
    },
    added: {
      id: "added",
      header: "Added",
      sortKey: "added",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatPostedOn(row.created_at),
    },
  }
}
