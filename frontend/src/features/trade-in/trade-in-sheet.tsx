import { useMemo, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  CardExchange01Icon,
  File01Icon,
  Invoice01Icon,
  Link01Icon,
  MoreHorizontalIcon,
  ShoppingBag01Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordAddSheet } from "@/components/record-add-sheet"
import { RecordPage, RecordPageTabs } from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetLayoutMenuItems,
  ShowOnCalendarItem,
  type RecordActionDefinition,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
  useRecordAddMode,
} from "@/components/record-sheet-model"
import { Button, buttonVariants } from "@/components/ui/button"
import { DatabaseBarButton, DatabasePageBody } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { useAddFormReplaced } from "@/hooks/use-add-form-replaced"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  fetchTradeIn,
  type TradeInDocumentLink,
  type TradeInRegisterRow,
} from "@/lib/api-registers"
import { isNotFound } from "@/lib/http"
import { formatPostedOn } from "@/lib/posted-on"
import { businessQueryKey } from "@/lib/session-runtime"
import type { TradeInView } from "@/lib/types"

import { useTradeInAdd } from "./trade-in-add-form"
import {
  DEFAULT_TRADE_IN_VIEWS,
  TRADE_IN_VIEWS_STORAGE_KEY,
  itemsText,
  partyText,
  tradeInColumns,
} from "./trade-in-database"

type TradeInAction = "purchase" | "sale" | "document" | "customer"

const TRADE_IN_ACTIONS: readonly RecordActionDefinition<TradeInAction>[] = [
  {
    value: "purchase",
    label: "Purchase",
    description: "Open what the shop bought from the customer.",
    icon: ShoppingBag01Icon,
  },
  {
    value: "sale",
    label: "Sale",
    description: "Open what the customer bought.",
    icon: Invoice01Icon,
  },
  {
    value: "document",
    label: "Document",
    description: "Open the saved trade-in document.",
    icon: File01Icon,
  },
  {
    value: "customer",
    label: "Customer",
    description: "Open the customer's profile.",
    icon: UserCircleIcon,
  },
]
const DEFAULT_TRADE_IN_ACTIONS: readonly TradeInAction[] = [
  "purchase",
  "sale",
  "document",
]
const ACTIONS_STORAGE_KEY = "kawave.trade-ins.sheet-actions"
export const TRADE_IN_LAYOUT_STORAGE_KEY = "kawave.trade-ins.sheet-layout"

const LINK_CLASS = buttonVariants({ variant: "link", size: "text-link" })

function DocumentLink({
  id,
  className,
  label,
  children,
}: {
  id: string
  className: string
  label: string
  children: ReactNode
}) {
  return (
    <Link
      to="/documents/$documentId"
      params={{ documentId: id }}
      className={className}
      aria-label={label}
    >
      {children}
    </Link>
  )
}

function tradeInHref(id: string) {
  return `/trade-ins?trade=${encodeURIComponent(id)}`
}

/**
 * One trade-in over the register: a saved one (`trade=<id>`) in the shared
 * database peek (DESIGN.md "Database views"), or the add form (`new=true`)
 * that turns into the saved trade-in's page once it saves. The register row
 * shows at once; a trade-in opened from a link or just saved loads from its
 * detail route. With `presentation="page"` (the viewer chose Full page) the
 * trade-in fills the page in place of the register: its page on the left,
 * what was bought and sold on the right. A saved trade-in never changes
 * here; its ⋯ menu opens its purchase, its sale, its document and the
 * customer.
 */
export function TradeInSheet({
  tradeId,
  row,
  onClose,
  adding = false,
  onSaved,
  sheetLayout,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
}: {
  tradeId: string | undefined
  row: TradeInRegisterRow | undefined
  onClose: () => void
  /** Open on the add form while no trade-in is shown. */
  adding?: boolean
  /** The add form saved a trade-in. */
  onSaved?: (view: TradeInView) => void
  /** The viewer's Drawer or Full page choice, held by the page. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the trade-in when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (tradeId: string) => void
}) {
  const record = useRecordAddMode({ recordId: tradeId, adding })
  const add = useTradeInAdd({
    active: record.addMode,
    onSaved: (view) => onSaved?.(view),
  })
  useAddFormReplaced({
    recordId: tradeId,
    addMode: record.addMode,
    saving: add.sheet.pending,
    reset: add.reset,
  })
  const page = presentation === "page"
  const viewId = record.viewId
  const rowShown = row && row.id === viewId ? row : undefined
  const detail = useQuery({
    queryKey: businessQueryKey(["documents", "trade-in", viewId ?? ""]),
    queryFn: ({ signal }) => fetchTradeIn(viewId ?? "", signal),
    // A closing peek keeps its last trade-in on screen without asking again.
    enabled: Boolean(tradeId) && Boolean(viewId) && !rowShown,
  })
  const shown: TradeInRegisterRow | undefined = rowShown ?? detail.data
  const exit = useDatabasePeekExit(Boolean(tradeId) && !page)

  if (record.showAdd)
    return (
      <RecordAddSheet
        {...add.sheet}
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

  // A trade-in the shop does not have cannot appear by trying again.
  const loading =
    !shown && isNotFound(detail.error) ? (
      <ErrorAlert
        error={detail.error}
        title="Trade-in not found"
        recovery="This trade-in could not be found. Search for it in Trade-ins."
      />
    ) : (
      <QueryGate
        isPending={!shown && detail.isPending}
        error={shown ? null : detail.error}
        onRetry={() => void detail.refetch()}
        isRetrying={detail.isFetching}
        errorTitle="Could not load trade-in"
        recovery="This trade-in could not be loaded. Check the connection and try again."
      >
        {null}
      </QueryGate>
    )

  if (page)
    return (
      <RecordPage
        label="Trade-in"
        onBack={onBack ?? onClose}
        headerActions={
          shown ? (
            <TradeInActionsMenu
              place="page"
              row={shown}
              layout="page"
              showLayout={sheetLayout.showMenu}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : undefined
        }
        aside={
          shown ? (
            <TradeInSections key={shown.id} row={shown} layout="page" />
          ) : undefined
        }
      >
        <DatabasePageBody>
          {shown ? (
            <>
              {/* The page title names the trade-in; the heading is for
                  screen readers. */}
              <h1 className="sr-only">
                <bdi>{shown.doc_number}</bdi>
              </h1>
              <TradeInPeekPage key={shown.id} row={shown} chipRows />
            </>
          ) : (
            loading
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !viewId) return null
  return (
    <DatabasePeek
      label={`${shown?.doc_number ?? "Trade-in"}, trade-in page`}
      noun="trade-in"
      ids={ids}
      currentId={viewId}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={
        shown ? (
          <TradeInActionsMenu
            place="peek"
            row={shown}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
    >
      {shown ? (
        <TradeInPeekPage
          key={shown.id}
          row={shown}
          sections={<TradeInSections row={shown} layout="sheet" />}
        />
      ) : (
        loading
      )}
    </DatabasePeek>
  )
}

/**
 * The trade-in's page, like a Notion database page: its icon and number,
 * the one-tap actions, the register's columns as properties, then the
 * sections. The side peek shows it whole; the full page shows it in its
 * left column and the sections on the right.
 */
function TradeInPeekPage({
  row,
  sections,
  chipRows = false,
}: {
  row: TradeInRegisterRow
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
  /** Two rows of chips (the full page's left column). */
  chipRows?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        {/* A saved trade-in's number is set when it is saved. */}
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={CardExchange01Icon} aria-hidden="true" />
            </IconTile>
          }
          value={row.doc_number}
          label="Trade-in number"
        />
        <div className="ps-6">
          <TradeInActionChips row={row} rows={chipRows} />
        </div>
        <TradeInProperties row={row} />
      </div>
      {sections}
    </div>
  )
}

/**
 * The Trade-ins register's columns as the page's properties, in the open
 * view's order and names: hiding, renaming or moving one here changes the
 * table too. Every value only shows.
 */
function TradeInProperties({ row }: { row: TradeInRegisterRow }) {
  const views = useDatabaseViews(
    TRADE_IN_VIEWS_STORAGE_KEY,
    DEFAULT_TRADE_IN_VIEWS,
    "status"
  )
  const columns = useMemo(() => tradeInColumns(), [])
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label="Trade-in properties"
      idPrefix={`trade-in-${row.id}`}
    />
  )
}

/** The one-tap links: the purchase, the sale, the document, the customer. */
function TradeInActionChips({
  row,
  rows = false,
}: {
  row: TradeInRegisterRow
  rows?: boolean
}) {
  return (
    <RecordActionChips
      label="Trade-in actions"
      actions={TRADE_IN_ACTIONS}
      defaults={DEFAULT_TRADE_IN_ACTIONS}
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      rows={rows}
      chip={(action) =>
        action === "purchase" ? (
          <DocumentLink
            id={row.purchase.id}
            className={ACTION_CHIP_CLASS}
            label={`Open purchase ${row.purchase.doc_number}`}
          >
            <ActionChipLabel icon={ShoppingBag01Icon} label="Purchase" />
          </DocumentLink>
        ) : action === "sale" ? (
          <DocumentLink
            id={row.sale.id}
            className={ACTION_CHIP_CLASS}
            label={`Open sale ${row.sale.doc_number}`}
          >
            <ActionChipLabel icon={Invoice01Icon} label="Sale" />
          </DocumentLink>
        ) : action === "document" ? (
          <DocumentLink
            id={row.id}
            className={ACTION_CHIP_CLASS}
            label="Open trade-in document"
          >
            <ActionChipLabel icon={File01Icon} label="Document" />
          </DocumentLink>
        ) : row.party_id ? (
          <Link
            to="/customers"
            search={{ customer: row.party_id }}
            className={ACTION_CHIP_CLASS}
            aria-label="Open customer"
          >
            <ActionChipLabel icon={UserCircleIcon} label="Customer" />
          </Link>
        ) : null
      }
    />
  )
}

/**
 * The ⋯ menu of a trade-in's page, the same in the side peek and on the
 * full page, like the customer's: how the trade-in opens (Drawer or Full
 * page), its purchase, sale, document and customer, its day on the
 * calendar and its link. In the peek it is the band's own button; on the
 * full page it sits in the header beside Drawer or Full page, which phones
 * fold into this menu.
 */
function TradeInActionsMenu({
  row,
  layout,
  showLayout,
  onLayoutChange,
  place,
}: {
  row: TradeInRegisterRow
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  /** The peek's band or the full page's header. */
  place: "peek" | "page"
}) {
  const isMobile = useIsMobile()
  const layoutInMenu = showLayout && (place === "peek" || isMobile)
  const menuLabel = `More for ${row.doc_number}`
  return (
    <>
      {place === "page" && showLayout && !isMobile ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            place === "peek" ? (
              <DatabaseBarButton aria-label={menuLabel} />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={menuLabel}
              />
            )
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {layoutInMenu ? (
            <>
              <SheetLayoutMenuItems
                layout={layout}
                onLayoutChange={onLayoutChange}
              />
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuGroup>
            <DropdownMenuItem
              render={
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: row.purchase.id }}
                />
              }
            >
              <HugeiconsIcon icon={ShoppingBag01Icon} aria-hidden="true" />
              Open purchase
            </DropdownMenuItem>
            <DropdownMenuItem
              render={
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: row.sale.id }}
                />
              }
            >
              <HugeiconsIcon icon={Invoice01Icon} aria-hidden="true" />
              Open sale
            </DropdownMenuItem>
            <DropdownMenuItem
              render={
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: row.id }}
                />
              }
            >
              <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
              Open trade-in document
            </DropdownMenuItem>
            {row.party_id ? (
              <DropdownMenuItem
                render={
                  <Link to="/customers" search={{ customer: row.party_id }} />
                }
              >
                <HugeiconsIcon icon={UserCircleIcon} aria-hidden="true" />
                Open customer
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <ShowOnCalendarItem day={row.transaction_date} />
            <DropdownMenuItem
              onClick={() => void copyRecordLink(tradeInHref(row.id))}
            >
              <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
              Copy link
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/**
 * The trade-in's section tabs: what was bought and sold, with the
 * customer and who saved it. The full page shows them beside its page.
 */
function TradeInSections({
  row,
  layout,
}: {
  row: TradeInRegisterRow
  layout: "sheet" | "page"
}) {
  const [section, setSection] = useState("documents")
  const list = (
    <TabsList variant="scroll" aria-label="Trade-in sections">
      <TabsTrigger value="documents">
        <HugeiconsIcon icon={CardExchange01Icon} aria-hidden="true" />
        Bought and sold
      </TabsTrigger>
    </TabsList>
  )
  return (
    <Tabs value={section} onValueChange={setSection} className="min-w-0">
      <RecordPageTabs layout={layout} list={list}>
        <TabsContent
          value="documents"
          className={layout === "page" ? "mt-0" : "mt-2"}
        >
          <RecordSections>
            <TradeInDocuments row={row} />
            <TradeInSaved row={row} />
          </RecordSections>
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}

function DocumentRow({
  label,
  noun,
  link,
}: {
  label: string
  noun: string
  link: TradeInDocumentLink
}) {
  return (
    <RecordRow label={label}>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <DocumentLink
            id={link.id}
            className={LINK_CLASS}
            label={`Open ${noun} ${link.doc_number}`}
          >
            <bdi>{link.doc_number}</bdi>
          </DocumentLink>
          <MoneyText value={link.total} />
        </span>
        {link.items.length ? (
          <bdi className="text-muted-foreground">{itemsText(link)}</bdi>
        ) : null}
      </span>
    </RecordRow>
  )
}

function TradeInDocuments({ row }: { row: TradeInRegisterRow }) {
  return (
    <RecordSection title="Bought and sold">
      <DocumentRow
        label="Bought from customer"
        noun="purchase"
        link={row.purchase}
      />
      <DocumentRow label="Sold to customer" noun="sale" link={row.sale} />
    </RecordSection>
  )
}

/** The customer's profile link and when, and by whom, it was saved. */
function TradeInSaved({ row }: { row: TradeInRegisterRow }) {
  return (
    <RecordSection title="Saved">
      <RecordRow label="Customer">
        {row.party_id ? (
          <Link
            to="/customers"
            search={{ customer: row.party_id }}
            className={LINK_CLASS}
          >
            <bdi>{partyText(row)}</bdi>
          </Link>
        ) : (
          <NotAdded />
        )}
      </RecordRow>
      <RecordRow label="Saved by">
        {[row.staff_name, formatPostedOn(row.posted_at)]
          .filter((part) => part && part !== "—")
          .join(" · ") || <NotAdded>Unavailable</NotAdded>}
      </RecordRow>
    </RecordSection>
  )
}
