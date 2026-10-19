import { useState, type ComponentProps } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  Book02Icon,
  Calendar03Icon,
  Note01Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"

import { InlineField } from "@/components/inline-field"
import { RecordPageTabs } from "@/components/record-page"
import {
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { formatPostedOn } from "@/lib/posted-on"
import { isBooksRole } from "@/lib/roles"
import type { Party } from "@/lib/types"

import { PartyNotes } from "./customer-notes"
import { PartyActivity } from "./party-activity"
import { usePartyDetailFields } from "./party-detail-fields"
import { PartySideSheet } from "./party-record"
import { PartyActionChips } from "./party-sheet-fields"
import {
  PARTY_CONTACT_ACTIONS,
  parseTermsDays,
  termsLabel,
} from "./party-sheet-model"
import { PartyAccount } from "./party-statement"

type SupplierSection = "details" | "notes" | "activity" | "account"

const ROLE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "supplier", label: "Supplier only" },
  { value: "customer", label: "Also a customer" },
]

/**
 * Supplier profile over the register (`supplier=<id>`), laid out like the
 * customer sheet (`PartySideSheet`): one-tap actions (call, WhatsApp,
 * email) under the name, then the Details, Notes, Activity and Account
 * tabs. Each detail, payment terms and roles included, is edited in place
 * with a click. With `adding` and no supplier yet, the same sheet holds the
 * add form.
 */
export function SupplierSideSheet(
  props: Omit<
    ComponentProps<typeof PartySideSheet>,
    "kind" | "chips" | "sections"
  >
) {
  return (
    <PartySideSheet
      {...props}
      kind="supplier"
      chips={(party) => <SupplierActionChips party={party} />}
      sections={(party) => (
        <SupplierSections key={party.id} party={party} layout="sheet" />
      )}
    />
  )
}

/**
 * The supplier's section tabs. The sheet starts on Details; the full page
 * keeps details in its left column, so its tabs start at Notes and sit in a
 * band level with the Back band.
 */
export function SupplierSections({
  party,
  layout,
}: {
  party: Party
  layout: "sheet" | "page"
}) {
  const fullPage = layout === "page"
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const canEdit = can(user, "party_write")
  const [section, setSection] = useState<SupplierSection>("details")
  const shownSection: SupplierSection =
    fullPage && section === "details" ? "notes" : section

  const content = fullPage ? "mt-0" : "mt-2"
  const list = (
    <TabsList variant="bar" aria-label="Supplier sections">
      {fullPage ? null : (
        <TabsTrigger value="details">
          <HugeiconsIcon icon={UserCircleIcon} aria-hidden="true" />
          Details
        </TabsTrigger>
      )}
      <TabsTrigger value="notes">
        <HugeiconsIcon icon={Note01Icon} aria-hidden="true" />
        Notes
      </TabsTrigger>
      <TabsTrigger value="activity">
        <HugeiconsIcon icon={Activity01Icon} aria-hidden="true" />
        Activity
      </TabsTrigger>
      <TabsTrigger value="account">
        <HugeiconsIcon icon={Book02Icon} aria-hidden="true" />
        Account
      </TabsTrigger>
    </TabsList>
  )

  return (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as SupplierSection)}
      className="min-w-0"
    >
      <RecordPageTabs layout={layout} list={list}>
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            <SupplierDetails party={party} books={books} canEdit={canEdit} />
          </TabsContent>
        )}
        <TabsContent value="notes" className={content}>
          <PartyNotes party={party} />
        </TabsContent>
        <TabsContent value="activity" className={content}>
          <PartyActivity partyId={party.id} headingLevel={3} />
        </TabsContent>
        <TabsContent value="account" className={content}>
          {books ? (
            <PartyAccount party={party} />
          ) : (
            <Alert>
              <AlertTitle>Account activity</AlertTitle>
              <AlertDescription>
                Account documents are for the owner and accountant.
              </AlertDescription>
            </Alert>
          )}
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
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
  const fields = usePartyDetailFields(party, canEdit)
  const terms = party.effective_supplier_payment_terms_days
  const ownTerms = party.supplier_payment_terms_days

  return (
    <RecordSections>
      <RecordSection title={fields.company ? "Company" : "Contact"} oneLine>
        {fields.name}
        {fields.type}
        {fields.legalName}
        {fields.mobiles}
        {fields.emails}
        {fields.location}
        {fields.address}
        {fields.about}
        <InlineField
          icon={UserCircleIcon}
          label="Also"
          value={party.is_customer ? "customer" : "supplier"}
          display={
            party.is_customer ? (
              <Badge variant="outline">Also a customer</Badge>
            ) : (
              "Supplier only"
            )
          }
          addLabel="Supplier only"
          canEdit={canEdit}
          editor={{ kind: "select", options: ROLE_OPTIONS }}
          onSave={(value) =>
            fields.saveField({
              field: "is_customer",
              value: value === "customer",
            })
          }
        />
        {books ? (
          <InlineField
            icon={Calendar03Icon}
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
            addLabel={
              terms === null || terms === undefined
                ? "Add payment terms"
                : `${termsLabel(terms)} (shop default)`
            }
            canEdit={canEdit}
            editor={{ kind: "text", maxLength: 4 }}
            validate={(value) =>
              parseTermsDays(value) === undefined
                ? "Enter whole days from 0 to 3650, or leave it blank for the shop default."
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
        <RecordRow icon={Calendar03Icon} label="Added">
          {formatPostedOn(party.created_at)}
        </RecordRow>
      </RecordSection>
      {fields.company || fields.hasContactPerson ? (
        <RecordSection title="Contact person" oneLine>
          {fields.contactPerson}
        </RecordSection>
      ) : null}
    </RecordSections>
  )
}

/**
 * The header's second row: one-tap actions as chips, with + Action to choose
 * which show (kept in this browser). An action the supplier cannot take (no
 * mobile for Call, no email for Email) leaves its chip out.
 */
export function SupplierActionChips({
  party,
  rows = false,
}: {
  party: Party
  /** Two rows of chips (the full page's left column). */
  rows?: boolean
}) {
  return (
    <PartyActionChips
      party={party}
      label="Supplier actions"
      actions={PARTY_CONTACT_ACTIONS}
      storageKey="kawave.suppliers.sheet-actions"
      rows={rows}
    />
  )
}
