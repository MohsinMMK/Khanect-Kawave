import {
  useCallback,
  useMemo,
  type ComponentProps,
  type ReactNode,
} from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Link, linkOptions } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  Task01Icon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"

import { useCustomProperties } from "@/components/database/database-custom-properties"
import { DatabaseProperties } from "@/components/database/database-page"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { InlineField } from "@/components/inline-field"
import {
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { ACTION_CHIP_CLASS } from "@/components/record-sheet-model"
import {
  ActionChipLabel,
  type RecordActionDefinition,
} from "@/components/record-sheet-parts"
import { TabsTrigger } from "@/components/ui/tabs"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { formatPostedOn } from "@/lib/posted-on"
import { isBooksRole } from "@/lib/roles"
import type { Party } from "@/lib/types"

import { MAX_PAYMENT_TERMS_DAYS, parseTermsDays } from "@/lib/payment-terms"
import { PartyNotes } from "./customer-notes"
import { PartyActivity } from "./party-activity"
import { usePartyDetailFields } from "./party-detail-fields"
import { PartySideSheet } from "./party-record"
import type { PartyFieldEdit } from "./party-request"
import {
  PartyAccountTab,
  PartyAccountTabTrigger,
  PartyNotesTabTrigger,
  PartySectionPanel,
  PartySectionTabs,
} from "./party-section-tabs"
import { PartyActionChips } from "./party-sheet-fields"
import {
  PARTY_CONTACT_ACTIONS,
  savePartyField,
  termsLabel,
  type PartyContactAction,
} from "./party-sheet-model"
import {
  DEFAULT_SUPPLIER_VIEWS,
  SUPPLIER_VIEWS_STORAGE_KEY,
  supplierColumns,
} from "./supplier-database"

type SupplierAction = "purchase" | "order" | PartyContactAction

/**
 * The header's one-tap actions, in chip and + Action picker order, for
 * someone who may record purchases. Everyone else gets the contact chips.
 */
const SUPPLIER_ACTIONS: readonly RecordActionDefinition<SupplierAction>[] = [
  {
    value: "purchase",
    label: "Purchase",
    description: "Record a new purchase",
    icon: ShoppingBag01Icon,
  },
  {
    value: "order",
    label: "Order",
    description: "Start a new purchase order",
    icon: Task01Icon,
  },
  ...PARTY_CONTACT_ACTIONS,
]

/**
 * Supplier page in the side peek beside the register (`supplier=<id>`),
 * laid out like the customer's (`PartySideSheet`): one-tap actions (call,
 * WhatsApp, email) under the name, the register's columns as properties,
 * then the Notes, Activity and Account tabs. Each property is edited in
 * place with a click; payment terms change on the full page. With `adding`
 * and no supplier yet, a sheet holds the add form.
 */
export function SupplierSideSheet(
  props: Omit<
    ComponentProps<typeof PartySideSheet>,
    "kind" | "chips" | "properties" | "sections"
  >
) {
  return (
    <PartySideSheet
      {...props}
      kind="supplier"
      chips={(party) => <SupplierActionChips party={party} rows />}
      properties={(party) => <SupplierProperties party={party} />}
      sections={(party) => (
        <SupplierSections key={party.id} party={party} layout="peek" />
      )}
    />
  )
}

const supplierId = (row: Party) => row.id
const supplierActive = (row: Party) => row.is_active

/**
 * The Suppliers register's columns as the peek's properties
 * (`DatabaseProperties`), in the open view's order and names: hiding,
 * renaming or moving one here changes the table too.
 */
export function SupplierProperties({ party }: { party: Party }) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const canEdit = can(user, "party_write")
  const queryClient = useQueryClient()
  const views = useDatabaseViews(
    SUPPLIER_VIEWS_STORAGE_KEY,
    DEFAULT_SUPPLIER_VIEWS,
    "type"
  )
  const save = useCallback(
    (target: Party, edit: PartyFieldEdit) =>
      savePartyField(queryClient, target, edit, "supplier"),
    [queryClient]
  )
  const builtIn = useMemo(
    () => supplierColumns({ canEdit, save, books }),
    [canEdit, save, books]
  )
  // The shop's own properties follow the built-in ones, as in the table.
  const custom = useCustomProperties({
    kind: "supplier",
    columns: builtIn,
    rowId: supplierId,
    canWrite: canEdit,
    editable: supplierActive,
  })
  return (
    <>
      <DatabaseProperties
        row={party}
        columns={custom.columns}
        views={views}
        label="Supplier properties"
        idPrefix={`supplier-${party.id}`}
        addNew={custom.addNew}
      />
    </>
  )
}

/** The supplier's section tabs (`PartySectionTabs`). */
export function SupplierSections({
  party,
  layout,
}: {
  party: Party
  /** Under the peek's properties, or beside them on the full page. */
  layout: "peek" | "page"
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const canEdit = can(user, "party_write")
  return (
    <PartySectionTabs
      layout={layout}
      label="Supplier sections"
      details={
        <SupplierDetails party={party} books={books} canEdit={canEdit} />
      }
      tabs={
        <>
          <PartyNotesTabTrigger partyId={party.id} />
          <TabsTrigger value="activity">
            <HugeiconsIcon icon={Activity01Icon} aria-hidden="true" />
            Activity
          </TabsTrigger>
          <PartyAccountTabTrigger />
        </>
      }
      panels={
        <>
          <PartySectionPanel value="notes">
            <PartyNotes party={party} />
          </PartySectionPanel>
          <PartySectionPanel value="activity">
            <PartyActivity partyId={party.id} headingLevel={3} />
          </PartySectionPanel>
          <PartyAccountTab party={party} books={books} />
        </>
      }
    />
  )
}

/**
 * Who the supplier is and how to reach them, each detail edited in place as
 * on the customer sheet. A company adds its legal name, location and the
 * contact person staff order from. The owner and accountant set the
 * supplier's own payment terms; blank uses the shop default.
 */
export function SupplierDetails({
  party,
  books,
  canEdit,
}: {
  party: Party
  books: boolean
  canEdit: boolean
}) {
  const fields = usePartyDetailFields(party, canEdit, "supplier")
  const terms = party.effective_supplier_payment_terms_days
  const ownTerms = party.supplier_payment_terms_days

  return (
    <RecordSections>
      <RecordSection title={fields.company ? "Company" : "Contact"}>
        {fields.name}
        {fields.type}
        {fields.legalName}
        {fields.mobiles}
        {fields.emails}
        {fields.location}
        {fields.address}
        {fields.about}
        {fields.role}
        {fields.status}
        {books ? (
          <InlineField
            label="Pay within"
            value={
              ownTerms === null || ownTerms === undefined
                ? ""
                : String(ownTerms)
            }
            display={
              ownTerms === null || ownTerms === undefined
                ? undefined
                : termsLabel(ownTerms)
            }
            placeholder={
              terms === null || terms === undefined
                ? undefined
                : `${terms} (shop default)`
            }
            canEdit={canEdit}
            editor={{ kind: "text", maxLength: 4, suffix: "days" }}
            validate={(value) =>
              parseTermsDays(value) === undefined
                ? `Enter whole days from 0 to ${MAX_PAYMENT_TERMS_DAYS}, or leave it blank for the shop default.`
                : undefined
            }
            onSave={(value) =>
              fields.saveField({
                field: "supplier_payment_terms_days",
                value: parseTermsDays(value) ?? null,
              })
            }
          />
        ) : null}
        <RecordRow label="Added">{formatPostedOn(party.created_at)}</RecordRow>
      </RecordSection>
      {fields.showContactPerson ? (
        <RecordSection title="Contact person">
          {fields.contactPerson}
        </RecordSection>
      ) : null}
    </RecordSections>
  )
}

/**
 * The header's second row: one-tap actions as chips, with + Action to choose
 * which show (kept in this browser). Someone who may record purchases also
 * gets Purchase and Order for an active supplier, which open with this
 * supplier already chosen. An action the supplier cannot take (no mobile
 * for Call, no email for Email) leaves its chip out.
 */
export function SupplierActionChips({
  party,
  rows = false,
}: {
  party: Party
  /** Two rows of chips (the full page's left column). */
  rows?: boolean
}) {
  const { user } = useAuth()
  const canBuy = Boolean(
    user && isBooksRole(user.role) && can(user, "purchase_record")
  )
  const buyFrom = party.is_supplier && party.is_active

  function chip(action: SupplierAction): ReactNode {
    if (!buyFrom) return null
    switch (action) {
      case "purchase":
        return (
          <Link
            {...linkOptions({
              to: "/purchases",
              search: { create: true, supplier: party.id },
            })}
            aria-label="New purchase"
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={ShoppingBag01Icon} label="Purchase" />
          </Link>
        )
      case "order":
        return (
          <Link
            {...linkOptions({
              to: "/purchase-orders",
              search: { create: true, supplier: party.id },
            })}
            aria-label="New purchase order"
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={Task01Icon} label="Order" />
          </Link>
        )
      default:
        return null
    }
  }

  return (
    <PartyActionChips<SupplierAction>
      party={party}
      label="Supplier actions"
      actions={canBuy ? SUPPLIER_ACTIONS : PARTY_CONTACT_ACTIONS}
      storageKey="kawave.suppliers.sheet-actions"
      rows={rows}
      chip={chip}
    />
  )
}
