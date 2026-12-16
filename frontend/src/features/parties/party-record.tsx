import { useEffect, useRef, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router"

import {
  DatabasePeek,
  DatabasePageTitle,
} from "@/components/database/database-page"
import {
  DATABASE_NEW_RECORD_ID,
  DatabaseNewRecordFooter,
  DatabaseNewRecordForm,
} from "@/components/database/database-new-record"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { DatabasePageBody } from "@/components/ui/database"
import { RecordPage, StaleRecordAlert } from "@/components/record-page"
import {
  useOpenRecordPage,
  useRecordPageBack,
} from "@/components/record-page-model"
import {
  useRecordAddMode,
  useSheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { useAddFormReplaced } from "@/hooks/use-add-form-replaced"
import { fetchParty } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { isNotFound } from "@/lib/http"
import { MissingPinOffer } from "@/components/missing-pin-offer"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import type { Party } from "@/lib/types"

import { usePartyAdd } from "./party-add-form"
import { PartyProfileButton } from "./party-avatar"
import { partyNavHref } from "./party-nav-href"
import { PartyActionsMenu } from "./party-sheet-actions"
import {
  CUSTOMER_LAYOUT_STORAGE_KEY,
  SUPPLIER_LAYOUT_STORAGE_KEY,
  usePartyFieldSave,
  type PartyRecordKind,
} from "./party-sheet-model"

const WORDS: Record<
  PartyRecordKind,
  { label: string; noun: string; register: string }
> = {
  customer: { label: "Customer", noun: "customer", register: "Customers" },
  supplier: { label: "Supplier", noun: "supplier", register: "Suppliers" },
}

/**
 * The customer or supplier side peek beside its register (`customer=` or
 * `supplier=<id>`), the shared database peek (DESIGN.md "Database views"):
 * the picture and large name, the one-tap action chips, the register's
 * columns as properties, then the sections. Its ⋯ menu can switch to the record's
 * full page, which the viewer's choice (`sheetLayout`, read once by the
 * register) then opens instead of this sheet. With `adding` and no record
 * yet, the same sheet holds the add form; once saved it becomes that
 * record's profile without closing. Closing slides the peek away with the
 * last record still on it.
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
  properties,
  sections,
  ids,
  onSwitch,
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
  /** The one-tap action chips under the name. */
  chips: (party: Party) => ReactNode
  /** The register's columns as the page's properties. */
  properties: (party: Party) => ReactNode
  /** The section tabs under the properties. */
  sections: (party: Party) => ReactNode
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (partyId: string) => void
}) {
  const words = WORDS[kind]
  const record = useRecordAddMode({ recordId: partyId, adding })
  const add = usePartyAdd({
    kind,
    active: record.addMode,
    onPage: true,
    onCreated: (id) => onAdded?.(id),
  })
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
  const exit = useDatabasePeekExit(record.open && !openPage)

  // Archiving from the peek takes the record out of most views. Once the
  // view's rows no longer hold it, the peek moves on to the next record
  // (else the previous one), or closes when none is left. A view that still
  // shows archived records keeps it open, now marked Archived.
  const [archived, setArchived] = useState<{
    id: string
    ids: readonly string[]
  } | null>(null)
  if (archived && archived.id !== viewId) setArchived(null)
  // Moves on once per archive; the reset above clears it when the peek
  // leaves the record.
  const movedOn = useRef<typeof archived>(null)
  useEffect(() => {
    if (!archived || !ids || ids.includes(archived.id)) return
    if (movedOn.current === archived) return
    movedOn.current = archived
    const at = archived.ids.indexOf(archived.id)
    const after = archived.ids.slice(at + 1).find((id) => ids.includes(id))
    const before = archived.ids
      .slice(0, Math.max(at, 0))
      .reverse()
      .find((id) => ids.includes(id))
    const neighbour = at >= 0 ? (after ?? before) : undefined
    if (neighbour && onSwitch) onSwitch(neighbour)
    else onClose()
  }, [archived, ids, onSwitch, onClose])

  // The add form leaves once it has slid away; a saved record takes its
  // place in the same peek instead.
  const addGone = record.showAdd && !record.addMode && !exit.shown
  const { addClosed } = record
  const resetAdd = add.reset
  useEffect(() => {
    if (!addGone) return
    addClosed()
    resetAdd()
  }, [addGone, addClosed, resetAdd])
  useAddFormReplaced({
    recordId: partyId,
    addMode: record.addMode,
    saving: add.sheet.pending,
    reset: resetAdd,
  })

  // The add form is a property page in the same peek a saved record opens
  // in, so saving turns it into that record's page without a jump.
  if (record.showAdd && exit.shown)
    return (
      <DatabasePeek
        label={add.sheet.title}
        noun={words.noun}
        currentId={DATABASE_NEW_RECORD_ID}
        onClose={onClose}
        closing={exit.closing}
        dirty={add.page.dirty}
        closeDisabled={add.sheet.pending}
        footer={
          <DatabaseNewRecordFooter>{add.page.save}</DatabaseNewRecordFooter>
        }
      >
        <DatabaseNewRecordForm
          id={add.page.formId}
          title={add.page.title}
          onSubmit={add.page.onSubmit}
        >
          {add.page.properties}
        </DatabaseNewRecordForm>
      </DatabasePeek>
    )
  if (!exit.shown || openPage || !viewId) return null
  return (
    <DatabasePeek
      label={`${shown?.display_name ?? words.label}, ${words.noun} page`}
      noun={words.noun}
      ids={ids}
      currentId={viewId}
      onSwitch={onSwitch}
      history={{ kind, id: viewId }}
      onClose={onClose}
      closing={exit.closing}
      editedAt={shown?.updated_at}
      actions={
        shown ? (
          <PartyActionsMenu
            place="peek"
            kind={kind}
            party={shown}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
            onArchived={() =>
              setArchived({ id: shown.id, ids: ids ? [...ids] : [] })
            }
          />
        ) : null
      }
    >
      {!shown && isNotFound(party.error) ? (
        // A record the shop does not have cannot appear by trying again.
        <>
          <ErrorAlert
            error={party.error}
            title={`${words.label} not found`}
            recovery={`This ${words.noun} could not be found. Search for it in ${words.register}.`}
          />
          <MissingPinOffer href={partyNavHref(kind, viewId)} />
        </>
      ) : (
        <QueryGate
          isPending={!shown && party.isPending}
          error={shown ? null : party.error}
          onRetry={() => void party.refetch()}
          isRetrying={party.isFetching}
          recovery={`This ${words.noun} could not be loaded. Check the connection and try again.`}
        >
          {shown ? (
            <PartyPeekPage
              key={shown.id}
              kind={kind}
              party={shown}
              stale={<StaleRecordAlert query={party} noun={words.noun} />}
              chips={chips(shown)}
              properties={properties(shown)}
              sections={sections(shown)}
            />
          ) : null}
        </QueryGate>
      )}
    </DatabasePeek>
  )
}

/**
 * The record's page, like a Notion database page: the picture and large
 * name, the one-tap actions, the properties (the register's own columns),
 * then the sections as tabs. The side peek shows it whole; the full page
 * shows the same page in its left column and the sections on the right.
 */
function PartyPeekPage({
  kind,
  party,
  stale,
  chips,
  properties,
  sections,
}: {
  kind: PartyRecordKind
  party: Party
  stale: ReactNode
  chips: ReactNode
  properties: ReactNode
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
}) {
  const words = WORDS[kind]
  const { user } = useAuth()
  const canEdit = can(user, "party_write") && party.is_active
  const saveField = usePartyFieldSave(party, kind)
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {stale}
      <div className="flex flex-col gap-4">
        <DatabasePageTitle
          leading={
            <PartyProfileButton party={party} canEdit={canEdit} size="hero" />
          }
          value={party.display_name}
          label={`${words.label} name`}
          placeholder={`${words.label} name`}
          after={
            party.is_active ? null : <Badge variant="outline">Archived</Badge>
          }
          onSave={
            canEdit
              ? (value) => {
                  if (!value) throw new Error(`A ${words.noun} needs a name.`)
                  return saveField({ field: "display_name", value })
                }
              : undefined
          }
        />
        <div className="ps-6">{chips}</div>
        {properties}
      </div>
      {sections}
    </div>
  )
}

/**
 * A customer's or supplier's full page (`/customers/<id>`,
 * `/suppliers/<id>`), the Full page layout of its peek (`RecordPage`): the
 * left column is the peek's own page (picture and name, the one-tap
 * actions, the properties), the sections are tabs on the right. Back
 * returns to where the page was opened from (the register, with its view
 * and filters), or to the register when the page was opened directly.
 * Choosing Drawer goes back to the register with the peek open: through
 * history when the page came from the register, so its search and view
 * come back and no extra Back step is left behind.
 */
export function PartyPage({
  kind,
  partyId,
  chips,
  properties,
  sections,
}: {
  kind: PartyRecordKind
  partyId: string
  /** The action chips, in rows. */
  chips: (party: Party) => ReactNode
  /** The register's columns as the page's properties, as in the peek. */
  properties: (party: Party) => ReactNode
  /** The section tabs, from Notes on. */
  sections: (party: Party) => ReactNode
}) {
  const words = WORDS[kind]
  const navigate = useNavigate()
  const router = useRouter()
  const canGoBack = useCanGoBack()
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

  /**
   * The register with this record's peek open. `keepSearch` keeps the
   * register's own search (its `q` and view) when history is already on it.
   */
  function openInRegister({
    replace,
    keepSearch,
  }: {
    replace: boolean
    keepSearch: boolean
  }) {
    if (kind === "customer") {
      if (keepSearch)
        void navigate({
          from: "/customers/",
          to: "/customers",
          search: (previous) => ({
            ...previous,
            customer: partyId,
            view: registerView ?? previous.view,
          }),
          replace,
        })
      else
        void navigate({
          to: "/customers",
          search: { customer: partyId, view: registerView },
          replace,
        })
    } else if (keepSearch)
      void navigate({
        from: "/suppliers/",
        to: "/suppliers",
        search: (previous) => ({
          ...previous,
          supplier: partyId,
          view: registerView ?? previous.view,
        }),
        replace,
      })
    else
      void navigate({
        to: "/suppliers",
        search: { supplier: partyId, view: registerView },
        replace,
      })
  }

  /**
   * Drawer: steps back to where this page was opened from, then opens the
   * peek on the register, which takes this page's place in history. From
   * the register its search and view come back; from anywhere else the
   * register opens on top of it, so Back still returns there. Opened from
   * a link (nothing to go back to), the page becomes the register.
   */
  function switchToDrawer() {
    if (!canGoBack) {
      openInRegister({ replace: true, keepSearch: false })
      return
    }
    const registerPath = kind === "customer" ? "/customers" : "/suppliers"
    const stop = router.history.subscribe(({ action, location }) => {
      if (action.type !== "BACK" && action.type !== "GO") return
      stop()
      openInRegister({
        replace: false,
        keepSearch: location.pathname.replace(/\/+$/, "") === registerPath,
      })
    })
    router.history.back()
  }

  return (
    <RecordPage
      label={words.label}
      onBack={goBack}
      headerActions={
        shown ? (
          <PartyActionsMenu
            place="page"
            kind={kind}
            party={shown}
            layout="page"
            showLayout={sheetLayout.showMenu}
            onLayoutChange={(layout) => {
              sheetLayout.setLayout(layout)
              if (layout === "drawer") switchToDrawer()
            }}
          />
        ) : undefined
      }
      aside={shown ? sections(shown) : undefined}
    >
      <DatabasePageBody>
        {!shown && isNotFound(party.error) ? (
          // A record the shop does not have cannot appear by trying again.
          <>
            <ErrorAlert
              error={party.error}
              title={`${words.label} not found`}
              recovery={`This ${words.noun} could not be found. Search for it in ${words.register}.`}
            />
            <MissingPinOffer href={partyNavHref(kind, partyId)} />
          </>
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
                {/* The page's heading; the name itself is an open field. */}
                <h1 className="sr-only">{shown.display_name}</h1>
                <PartyPeekPage
                  key={shown.id}
                  kind={kind}
                  party={shown}
                  stale={<StaleRecordAlert query={party} noun={words.noun} />}
                  chips={chips(shown)}
                  properties={properties(shown)}
                />
              </>
            ) : null}
          </QueryGate>
        )}
      </DatabasePageBody>
    </RecordPage>
  )
}
