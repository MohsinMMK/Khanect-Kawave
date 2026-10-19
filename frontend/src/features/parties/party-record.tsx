import type { ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordAddSheet } from "@/components/record-add-sheet"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  StaleRecordAlert,
} from "@/components/record-page"
import {
  useOpenRecordPage,
  useRecordPageBack,
} from "@/components/record-page-model"
import {
  useRecordAddMode,
  useSheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { fetchParty } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { isNotFound } from "@/lib/http"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import type { Party } from "@/lib/types"

import { usePartyAdd } from "./party-add-form"
import { PartyProfileButton } from "./party-avatar"
import { PartySheetHeaderActions } from "./party-sheet-actions"
import {
  CUSTOMER_LAYOUT_STORAGE_KEY,
  SUPPLIER_LAYOUT_STORAGE_KEY,
} from "./party-sheet-model"

/** The two kinds of party record, each with its register and full page. */
type PartyRecordKind = "customer" | "supplier"

const WORDS: Record<
  PartyRecordKind,
  { label: string; noun: string; register: string }
> = {
  customer: { label: "Customer", noun: "customer", register: "Customers" },
  supplier: { label: "Supplier", noun: "supplier", register: "Suppliers" },
}

/**
 * The customer or supplier record sheet beside its register (`customer=` or
 * `supplier=<id>`): the picture and name in the header over the one-tap
 * action chips, then the sections. The header can switch to the record's
 * full page, which the viewer's choice (`sheetLayout`, read once by the
 * register) then opens instead of this sheet. With `adding` and no record
 * yet, the same sheet holds the add form; once saved it becomes that
 * record's profile without closing.
 */
export function PartySideSheet({
  kind,
  partyId,
  row,
  sheetLayout,
  onClose,
  adding = false,
  onAdded,
  chips,
  sections,
}: {
  kind: PartyRecordKind
  partyId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: Party | undefined
  sheetLayout: SheetLayoutChoice
  onClose: () => void
  /** Open on the add form while no record is shown. */
  adding?: boolean
  /** A record was added (or an existing one reused) from the add form. */
  onAdded?: (partyId: string) => void
  /** The header's action chips. */
  chips: (party: Party) => ReactNode
  /** The section tabs under the header. */
  sections: (party: Party) => ReactNode
}) {
  const words = WORDS[kind]
  const record = useRecordAddMode({ recordId: partyId, adding })
  const add = usePartyAdd({
    kind,
    active: record.addMode,
    onCreated: (id) => onAdded?.(id),
  })
  const { user } = useAuth()
  const navigate = useNavigate()
  // The Full page choice opens the record's own page instead of the sheet.
  const openPage = sheetLayout.fullPage ? partyId : undefined
  useOpenRecordPage(openPage, {
    leaveRegister: () =>
      kind === "customer"
        ? void navigate({
            from: "/customers/",
            to: "/customers",
            search: (previous) => ({ ...previous, customer: undefined }),
            replace: true,
          })
        : void navigate({
            from: "/suppliers/",
            to: "/suppliers",
            search: (previous) => ({ ...previous, supplier: undefined }),
            replace: true,
          }),
    openPage: (id) =>
      kind === "customer"
        ? void navigate({
            to: "/customers/$customerId",
            params: { customerId: id },
          })
        : void navigate({
            to: "/suppliers/$supplierId",
            params: { supplierId: id },
          }),
  })
  const viewId = record.viewId
  const party = useQuery({
    queryKey: keys.party(viewId ?? ""),
    queryFn: () => fetchParty(viewId ?? ""),
    // The add form has no record yet: nothing to fetch.
    enabled: record.open && Boolean(viewId),
  })
  const shown: Party | undefined =
    party.data ?? (row && row.id === viewId ? row : undefined)
  if (record.showAdd)
    return (
      <RecordAddSheet
        {...add.sheet}
        icon={add.icon}
        open={record.addMode}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        onCloseComplete={() => {
          record.addClosed()
          add.reset()
        }}
      >
        {add.body}
      </RecordAddSheet>
    )
  return (
    <FormSheet
      open={record.open && !openPage}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={shown?.display_name ?? words.label}
      headerLayout="record"
      titleLeading={
        shown ? (
          <PartyProfileButton
            party={shown}
            // An archived record's picture is read-only.
            canEdit={can(user, "party_write") && shown.is_active}
          />
        ) : undefined
      }
      description={shown && !shown.is_active ? "Archived" : undefined}
      headerRow={shown ? chips(shown) : undefined}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={
        shown ? (
          <PartySheetHeaderActions
            kind={kind}
            party={shown}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
      footer={null}
    >
      {viewId && !shown && isNotFound(party.error) ? (
        // A record the shop does not have cannot appear by trying again.
        <ErrorAlert
          error={party.error}
          title={`${words.label} not found`}
          recovery={`This ${words.noun} could not be found. Search for it in ${words.register}.`}
        />
      ) : viewId ? (
        <QueryGate
          isPending={!shown && party.isPending}
          error={shown ? null : party.error}
          onRetry={() => void party.refetch()}
          isRetrying={party.isFetching}
          recovery={`This ${words.noun} could not be loaded. Check the connection and try again.`}
        >
          {shown ? (
            <div className="flex min-w-0 flex-col gap-4">
              <StaleRecordAlert query={party} noun={words.noun} />
              {sections(shown)}
            </div>
          ) : null}
        </QueryGate>
      ) : null}
    </FormSheet>
  )
}

/**
 * A customer's or supplier's full page (`/customers/<id>`,
 * `/suppliers/<id>`), the Full page layout of its sheet (`RecordPage`): the
 * picture and name, the one-tap actions and every detail in the left
 * column; the sections as tabs on the right. Back returns to where the page
 * was opened from (the register, with its view and filters), or to the
 * register when the page was opened directly. Choosing Drawer goes back to
 * the register with the sheet open.
 */
export function PartyPage({
  kind,
  partyId,
  chips,
  details,
  sections,
}: {
  kind: PartyRecordKind
  partyId: string
  /** The action chips, in rows. */
  chips: (party: Party) => ReactNode
  /** Every detail, edited in place. */
  details: (party: Party) => ReactNode
  /** The section tabs, from Notes on. */
  sections: (party: Party) => ReactNode
}) {
  const words = WORDS[kind]
  const navigate = useNavigate()
  const { user } = useAuth()
  const sheetLayout = useSheetLayout(
    kind === "customer"
      ? CUSTOMER_LAYOUT_STORAGE_KEY
      : SUPPLIER_LAYOUT_STORAGE_KEY,
    { onPhones: true }
  )
  const party = useQuery({
    queryKey: keys.party(partyId),
    queryFn: () => fetchParty(partyId),
  })
  const shown = party.data

  // An archived record belongs to the register's Archived view.
  const registerView = shown && !shown.is_active ? "archived" : undefined
  const goBack = useRecordPageBack(() => {
    void navigate({
      to: kind === "customer" ? "/customers" : "/suppliers",
      search: { view: registerView },
    })
  })

  return (
    <RecordPage
      label={words.label}
      onBack={goBack}
      headerActions={
        shown ? (
          <PartySheetHeaderActions
            kind={kind}
            party={shown}
            layout="page"
            showLayout={sheetLayout.showMenu}
            onLayoutChange={(layout) => {
              sheetLayout.setLayout(layout)
              if (layout !== "drawer") return
              if (kind === "customer")
                void navigate({
                  to: "/customers",
                  search: { customer: partyId, view: registerView },
                  replace: true,
                })
              else
                void navigate({
                  to: "/suppliers",
                  search: { supplier: partyId, view: registerView },
                  replace: true,
                })
            }}
          />
        ) : undefined
      }
      aside={shown ? sections(shown) : undefined}
    >
      {!shown && isNotFound(party.error) ? (
        // A record the shop does not have cannot appear by trying again.
        <ErrorAlert
          error={party.error}
          title={`${words.label} not found`}
          recovery={`This ${words.noun} could not be found. Search for it in ${words.register}.`}
        />
      ) : (
        <QueryGate
          isPending={!shown && party.isPending}
          error={shown ? null : party.error}
          onRetry={() => void party.refetch()}
          isRetrying={party.isFetching}
          recovery={`This ${words.noun} could not be loaded. Check the connection and try again.`}
        >
          {shown ? (
            <>
              <RecordPageIdentity
                leading={
                  <PartyProfileButton
                    party={shown}
                    canEdit={can(user, "party_write") && shown.is_active}
                    size="hero"
                  />
                }
                title={shown.display_name}
                description={shown.is_active ? undefined : "Archived"}
              >
                {chips(shown)}
              </RecordPageIdentity>
              <RecordPageDetails>
                <StaleRecordAlert query={party} noun={words.noun} />
                {details(shown)}
              </RecordPageDetails>
            </>
          ) : null}
        </QueryGate>
      )}
    </RecordPage>
  )
}
