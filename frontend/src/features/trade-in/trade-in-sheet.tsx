import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CardExchange01Icon,
  CheckmarkCircle02Icon,
  File01Icon,
  Invoice01Icon,
  Money03Icon,
  Note01Icon,
  ShoppingBag01Icon,
  UserCircleIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { buttonVariants } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { RecordStatusDot } from "@/features/money/register-parts"
import {
  fetchTradeIn,
  type TradeInDocumentLink,
  type TradeInRegisterRow,
} from "@/lib/api-registers"
import { formatPostedOn } from "@/lib/posted-on"
import { businessQueryKey } from "@/lib/session-runtime"
import type { TradeInView } from "@/lib/types"
import { useTradeInAdd } from "./trade-in-add-form"
import { partyText, itemsText } from "./trade-in-register"

type TradeInAction = "purchase" | "sale" | "document" | "customer"

const TRADE_IN_ACTIONS: readonly RegisterViewDefinition<TradeInAction>[] = [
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

/**
 * One trade-in over the register: a saved one (`trade=<id>`), or the add
 * form (`new=true`) that turns into the saved trade-in's profile without
 * closing. The register row shows at once; a trade-in opened from a link or
 * just saved loads from its detail route.
 */
export function TradeInSheet({
  tradeId,
  row,
  onClose,
  adding = false,
  onSaved,
}: {
  tradeId: string | undefined
  row: TradeInRegisterRow | undefined
  onClose: () => void
  /** Open on the add form while no trade-in is shown. */
  adding?: boolean
  /** The add form saved a trade-in. */
  onSaved?: (view: TradeInView) => void
}) {
  const addMode = adding && !tradeId
  const add = useTradeInAdd({
    active: addMode,
    onSaved: (view) => onSaved?.(view),
  })
  // The add form stays on screen while it slides away.
  const [addShown, setAddShown] = useState(addMode)
  if (addMode && !addShown) setAddShown(true)
  if (tradeId && addShown) setAddShown(false)
  const detail = useQuery({
    queryKey: businessQueryKey(["documents", "trade-in", tradeId ?? ""]),
    queryFn: ({ signal }) => fetchTradeIn(tradeId!, signal),
    enabled: Boolean(tradeId) && !row,
  })
  const current = tradeId ? (row ?? detail.data) : undefined
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(current)
  if (current && current !== shown) setShown(current)
  const view = current ?? shown
  if (addMode || (addShown && !tradeId))
    return (
      <FormSheet
        {...add.sheet}
        open={addMode}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        onCloseComplete={() => {
          setAddShown(false)
          add.reset()
        }}
        size="profile"
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        footerDensity="band"
      >
        {add.body}
      </FormSheet>
    )
  return (
    <FormSheet
      open={Boolean(tradeId)}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={view ? `Trade-in ${view.doc_number}` : "Trade-in"}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={CardExchange01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description={view ? partyText(view) : "Trade-in"}
      headerRow={
        view ? (
          <RecordActionChips
            label="Trade-in actions"
            actions={TRADE_IN_ACTIONS}
            defaults={DEFAULT_TRADE_IN_ACTIONS}
            storageKey={ACTIONS_STORAGE_KEY}
            words={ACTION_PICKER_WORDS}
            chip={(action) =>
              action === "purchase" ? (
                <DocumentLink
                  id={view.purchase.id}
                  className={ACTION_CHIP_CLASS}
                  label={`Open purchase ${view.purchase.doc_number}`}
                >
                  <ActionChipLabel icon={ShoppingBag01Icon} label="Purchase" />
                </DocumentLink>
              ) : action === "sale" ? (
                <DocumentLink
                  id={view.sale.id}
                  className={ACTION_CHIP_CLASS}
                  label={`Open sale ${view.sale.doc_number}`}
                >
                  <ActionChipLabel icon={Invoice01Icon} label="Sale" />
                </DocumentLink>
              ) : action === "document" ? (
                <DocumentLink
                  id={view.id}
                  className={ACTION_CHIP_CLASS}
                  label="Open trade-in document"
                >
                  <ActionChipLabel icon={File01Icon} label="Document" />
                </DocumentLink>
              ) : view.party_id ? (
                <Link
                  to="/customers"
                  search={{ customer: view.party_id }}
                  className={ACTION_CHIP_CLASS}
                  aria-label="Open customer"
                >
                  <ActionChipLabel icon={UserCircleIcon} label="Customer" />
                </Link>
              ) : null
            }
          />
        ) : undefined
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={
        view ? (
          <SheetMoreMenu label="More trade-in actions">
            <DropdownMenuGroup>
              <DropdownMenuItem
                render={
                  <Link
                    to="/documents/$documentId"
                    params={{ documentId: view.purchase.id }}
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
                    params={{ documentId: view.sale.id }}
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
                    params={{ documentId: view.id }}
                  />
                }
              >
                <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
                Open trade-in document
              </DropdownMenuItem>
              {view.party_id ? (
                <DropdownMenuItem
                  render={
                    <Link
                      to="/customers"
                      search={{ customer: view.party_id }}
                    />
                  }
                >
                  <HugeiconsIcon icon={UserCircleIcon} aria-hidden="true" />
                  Open customer
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
          </SheetMoreMenu>
        ) : null
      }
      footer={null}
    >
      {view ? (
        <TradeInDetails row={view} />
      ) : (
        <QueryGate
          isPending={detail.isPending}
          error={detail.error}
          onRetry={() => void detail.refetch()}
          recovery="This trade-in could not be loaded. Check the connection and try again."
        >
          {null}
        </QueryGate>
      )}
    </FormSheet>
  )
}

const LINK_CLASS = buttonVariants({ variant: "link", size: "text-link" })

function DocumentRow({
  icon,
  label,
  noun,
  link,
}: {
  icon: typeof Invoice01Icon
  label: string
  noun: string
  link: TradeInDocumentLink
}) {
  return (
    <RecordRow icon={icon} label={label}>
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

function TradeInDetails({ row }: { row: TradeInRegisterRow }) {
  return (
    <RecordSections>
      <RecordSection title="Details">
        <RecordRow icon={Calendar03Icon} label="Date">
          {formatBusinessDate(row.transaction_date)}
        </RecordRow>
        <RecordRow icon={UserIcon} label="Customer">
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
        <RecordRow icon={Money03Icon} label="Trade-in value">
          <MoneyText value={row.value} />
        </RecordRow>
        <RecordRow icon={Note01Icon} label="Note">
          {row.memo.trim() ? row.memo : <NotAdded />}
        </RecordRow>
        <RecordRow icon={UserCircleIcon} label="Saved by">
          {[row.staff_name, formatPostedOn(row.posted_at)]
            .filter((part) => part && part !== "—")
            .join(" · ") || <NotAdded>Unavailable</NotAdded>}
        </RecordRow>
        <RecordRow icon={CheckmarkCircle02Icon} label="Status">
          <RecordStatusDot status={row.status} />
        </RecordRow>
      </RecordSection>
      <RecordSection title="Bought and sold">
        <DocumentRow
          icon={ShoppingBag01Icon}
          label="Bought from customer"
          noun="purchase"
          link={row.purchase}
        />
        <DocumentRow
          icon={Invoice01Icon}
          label="Sold to customer"
          noun="sale"
          link={row.sale}
        />
      </RecordSection>
    </RecordSections>
  )
}
