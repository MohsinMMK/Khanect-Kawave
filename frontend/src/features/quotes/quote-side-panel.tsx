import { useState, type ReactNode } from "react"
import { useQuery, type UseQueryResult } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowRight01Icon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Copy01Icon,
  File01Icon,
  FileDollarIcon,
  FileDownloadIcon,
  Money01Icon,
  Note01Icon,
  PackageIcon,
  RefreshIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordProfileColumns,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  useSheetLayout,
  type SheetLayout,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { viewCustomerLink } from "@/features/invoices/invoice-links"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import { QuoteStatusDot } from "@/features/sales-documents/document-status-dots"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { DocumentActionMenuGroups } from "@/features/sales-documents/record-sheet-menu"
import { fetchSalesWorkItem } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { keys } from "@/lib/query-keys"
import type { SalesWorkItem, SalesWorkSummary } from "@/lib/types"
import { quoteSubjectDuplicateReason } from "./quote-duplicate"
import type {
  QuoteAction as QuoteLifecycleAction,
  QuoteActionId,
} from "./quote-lifecycle"
import { kindLabel } from "./quote-lines"
import { QuoteRecordDialogs } from "./quote-record-dialogs"
import {
  formatQuoteDay,
  quoteExpired,
  salesWorkPartyName,
} from "./quotes-filters"
import { quoteCapabilities, useQuoteRevision } from "./use-quote-revision"
import {
  useQuoteRecordActions,
  type QuoteRecordActions,
} from "./use-quote-record-actions"

type QuoteAction = "next" | "pdf" | "duplicate"

const QUOTE_ACTIONS: readonly RegisterViewDefinition<QuoteAction>[] = [
  {
    value: "next",
    label: "Next step",
    description: "Send, accept or invoice, by the quote's stage",
    icon: ArrowRight01Icon,
  },
  {
    value: "pdf",
    label: "PDF",
    description: "Download the saved version as a PDF",
    icon: FileDownloadIcon,
  },
  {
    value: "duplicate",
    label: "Duplicate",
    description: "Start a new quote with the same items",
    icon: Copy01Icon,
  },
]

const DEFAULT_QUOTE_ACTIONS: readonly QuoteAction[] = QUOTE_ACTIONS.map(
  (action) => action.value
)

const ACTIONS_STORAGE_KEY = "kawave.quotes.sheet-actions"

const LAYOUT_STORAGE_KEY = "kawave.quotes.sheet-layout"

type QuoteSection = "details" | "items"

/** Draft steps run in the editor, which opens from More. */
const EDITOR_ONLY: readonly QuoteActionId[] = ["issue", "accept-order"]

/**
 * One quote, sales order or held sale as a record sheet over the register
 * (`quote=<id>`), like a customer's profile: a side sheet on tablets and
 * desktops (or the full width, from Layout), a tall drawer on phones. The
 * header carries the next step (send, accept or invoice), PDF and Duplicate
 * as chips, and More holds the quote page's other actions; each opens the
 * same dialog as the quote page, over the sheet.
 */
export function QuoteSidePanel({
  workId,
  row,
  onClose,
}: {
  workId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: SalesWorkSummary | undefined
  onClose: () => void
}) {
  const open = Boolean(workId)
  // The closing sheet keeps the last quote on screen, so it never flashes empty.
  const [last, setLast] = useState({ workId, row })
  if (workId && (workId !== last.workId || row !== last.row)) {
    setLast({ workId, row })
  }
  const shownId = workId ?? last.workId
  const shownRow = workId ? row : last.row
  const sheetLayout = useSheetLayout(LAYOUT_STORAGE_KEY)
  const work = useQuery({
    queryKey: keys.salesWorkItem(shownId ?? ""),
    queryFn: () => fetchSalesWorkItem(shownId ?? ""),
    enabled: Boolean(shownId),
  })
  const actions = useQuoteRecordActions(shownId ?? "", work.data)
  // Another quote starts with no dialog open.
  const [actionsFor, setActionsFor] = useState(shownId)
  if (shownId !== actionsFor) {
    setActionsFor(shownId)
    actions.setDialog(null)
    actions.setCommandAction(null)
    actions.setNotice("")
    actions.setReloadError(null)
  }
  const number = shownRow?.work_number ?? work.data?.work_number
  const kind = shownRow?.kind ?? work.data?.kind
  const party = shownRow ?? work.data
  return (
    <>
      <FormSheet
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title={number ?? (kind ? kindLabel(kind) : "Quote")}
        headerLayout="record"
        titleLeading={
          <IconTile size="sm">
            <HugeiconsIcon icon={FileDollarIcon} aria-hidden="true" />
          </IconTile>
        }
        description={party ? salesWorkPartyName(party) : undefined}
        headerRow={
          shownId ? (
            <QuoteActionChips
              workId={shownId}
              row={shownRow}
              work={work.data}
              actions={actions}
            />
          ) : undefined
        }
        headerActions={
          shownId ? (
            <PanelHeaderActions
              workId={shownId}
              row={shownRow}
              work={work.data}
              actions={actions}
              layout={sheetLayout.layout}
              showLayout={sheetLayout.showMenu}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : null
        }
        size={sheetLayout.fullPage ? "full" : "profile"}
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        footer={null}
      >
        {shownId ? (
          <div className="flex min-w-0 flex-col gap-3">
            <PanelNotices actions={actions} />
            <PanelBody
              row={shownRow}
              work={work}
              fullPage={sheetLayout.fullPage}
            />
          </div>
        ) : null}
      </FormSheet>
      {work.data && open ? (
        <QuoteRecordDialogs work={work.data} actions={actions} />
      ) : null}
    </>
  )
}

/** What the last action left to say: a notice, or why it stopped. */
function PanelNotices({ actions }: { actions: QuoteRecordActions }) {
  return (
    <>
      {actions.notice ? (
        <p role="status" className="text-sm">
          {actions.notice}
        </p>
      ) : null}
      {actions.transition.error && actions.dialog === null ? (
        <ErrorAlert error={actions.transition.error} />
      ) : null}
      {actions.reloadError ? (
        <ErrorAlert error={actions.reloadError} title="Could not reload" />
      ) : null}
      {actions.pathNotice ? (
        <ErrorAlert
          error={null}
          title={actions.pathNotice}
          recovery="Sending and accepting wait until it loads."
          onRetry={() => void actions.reload()}
          isRetrying={actions.busy}
          retryLabel="Reload"
        />
      ) : null}
    </>
  )
}

/**
 * The current saved version: the quote's PDF, validity end and revision
 * state. The register row's facts stand in for the dates until it loads.
 */
function usePanelRevision(
  row: SalesWorkSummary | undefined,
  work: SalesWorkItem | undefined
) {
  const { user } = useAuth()
  const caps = quoteCapabilities(user, false)
  const subject = row ?? work
  const revision = useQuoteRevision(
    subject ?? { id: "", kind: "held_cart", status: "draft" },
    caps.readRevision && Boolean(subject)
  )
  return {
    expiresAt: row ? row.expires_at : (revision.quote?.expires_at ?? null),
    quoteState: row ? row.quote_state : (revision.quote?.state ?? null),
  }
}

/** The step the quote's stage leads to, shown as the first chip. */
function nextStep(actions: QuoteRecordActions): QuoteLifecycleAction | null {
  const primary = actions.primary
  return primary && !EDITOR_ONLY.includes(primary.id) ? primary : null
}

/**
 * Header controls beside the close button: the Drawer or Full page switch
 * (tablets and desktops) and More, with the quote page, the link, the
 * quote's other actions and its customer.
 */
function PanelHeaderActions({
  workId,
  row,
  work,
  actions,
  layout,
  showLayout,
  onLayoutChange,
}: {
  workId: string
  row: SalesWorkSummary | undefined
  work: SalesWorkItem | undefined
  actions: QuoteRecordActions
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const kind = row?.kind ?? work?.kind
  const noun = kind ? kindLabel(kind).toLocaleLowerCase() : "quote"
  const partyId = row?.party_id ?? work?.party_id ?? null
  const next = nextStep(actions)
  // PDF and Duplicate are chips; a next step that is not available yet
  // lists here with its reason instead of as a chip.
  const lifecycle = [
    ...(next?.disabledReason ? [next] : []),
    ...actions.menu.filter((action) => action.id !== "download-pdf"),
  ]
  const groups: DocumentActionGroup[] = [
    {
      id: "lifecycle",
      actions: lifecycle.map((action) => ({
        id: action.id,
        label: action.label,
        disabledReason:
          action.disabledReason ??
          (actions.busy ? "Wait for the last change to finish." : undefined),
        variant: action.destructive ? "destructive" : undefined,
        onSelect: () => actions.runAction(action.id),
      })),
    },
    {
      id: "record",
      actions: [
        {
          id: "view-customer",
          label: "View customer",
          link: partyId ? <Link {...viewCustomerLink(partyId)} /> : undefined,
          disabledReason: partyId
            ? undefined
            : "Walk-in customer has no profile",
        },
      ],
    },
  ]
  return (
    <>
      {showLayout ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <SheetMoreMenu label={`More ${noun} actions`}>
        <DropdownMenuGroup>
          <DropdownMenuItem
            render={<Link to="/quotes/$workId" params={{ workId }} />}
          >
            {`Open ${noun} page`}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => void copyRecordLink(`/quotes/${workId}`)}
          >
            Copy link
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {work ? <DocumentActionMenuGroups groups={groups} /> : null}
      </SheetMoreMenu>
    </>
  )
}

/**
 * The header's second row: the next step, PDF and Duplicate as chips, with
 * + Action to choose which show. Each opens the same dialog as the quote
 * page; an action the record cannot take leaves its chip out.
 */
function QuoteActionChips({
  workId,
  row,
  work,
  actions,
}: {
  workId: string
  row: SalesWorkSummary | undefined
  work: SalesWorkItem | undefined
  actions: QuoteRecordActions
}) {
  const kind = row?.kind ?? work?.kind
  const noun = kind ? kindLabel(kind).toLocaleLowerCase() : "quote"
  const next = nextStep(actions)
  const canPdf =
    actions.caps.exportPdf &&
    actions.revision.read.status === "loaded" &&
    Boolean(actions.quote)
  const duplicateReason = quoteSubjectDuplicateReason(
    work ?? { line_count: row?.line_count }
  )

  function chip(action: QuoteAction): ReactNode {
    switch (action) {
      case "next":
        return next && !next.disabledReason ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-haspopup="dialog"
            disabled={actions.busy}
            onClick={() => actions.runAction(next.id)}
          >
            <ActionChipLabel icon={ArrowRight01Icon} label={next.label} />
          </Button>
        ) : null
      case "pdf":
        return canPdf ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Download PDF"
            aria-haspopup="dialog"
            onClick={() => actions.runAction("download-pdf")}
          >
            <ActionChipLabel icon={FileDownloadIcon} label="PDF" />
          </Button>
        ) : null
      case "duplicate":
        return duplicateReason ? null : (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={`Duplicate ${noun}`}
            disabled={actions.duplicate.pending}
            onClick={() => actions.duplicate.duplicate(work ?? workId)}
          >
            <ActionChipLabel icon={Copy01Icon} label="Duplicate" />
          </Button>
        )
    }
  }

  return (
    <RecordActionChips
      label={`${kind ? kindLabel(kind) : "Quote"} actions`}
      actions={QUOTE_ACTIONS}
      defaults={DEFAULT_QUOTE_ACTIONS}
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      chip={chip}
    />
  )
}

function PanelBody({
  row,
  work,
  fullPage,
}: {
  row: SalesWorkSummary | undefined
  work: UseQueryResult<SalesWorkItem>
  fullPage: boolean
}) {
  const item = work.data
  const { expiresAt, quoteState } = usePanelRevision(row, item)
  const [section, setSection] = useState<QuoteSection>("details")
  const kind = row?.kind ?? item?.kind
  const status = row?.status ?? item?.status
  const total = row?.total ?? item?.total
  const party = row ?? item
  const itemCount = item?.lines.length ?? row?.line_count
  const memo = item?.memo.trim() ? item.memo : null
  const expired =
    status !== undefined &&
    quoteExpired({ status, quote_state: quoteState, expires_at: expiresAt })
  // Details sit in the left column on the full page, so its tabs start at
  // Items.
  const shownSection: QuoteSection =
    fullPage && section === "details" ? "items" : section
  const noun = kind ? kindLabel(kind) : "Quote"

  const details = (
    <RecordSections>
      <RecordSection title={noun}>
        <RecordRow icon={Money01Icon} label="Total">
          {total ? <MoneyText value={total} /> : <NotAdded>—</NotAdded>}
        </RecordRow>
        <RecordRow icon={CheckmarkCircle02Icon} label="Status">
          {status ? (
            <QuoteStatusDot
              status={status}
              revisionState={quoteState}
              expired={expired}
            />
          ) : (
            "—"
          )}
        </RecordRow>
        <RecordRow icon={File01Icon} label="Type">
          {kind ? kindLabel(kind) : "—"}
        </RecordRow>
        <RecordRow icon={Calendar03Icon} label="Created">
          {formatQuoteDay(row?.created_at ?? item?.created_at)}
        </RecordRow>
        {kind === "held_cart" ? null : (
          <RecordRow icon={Clock01Icon} label="Valid until">
            {formatQuoteDay(expiresAt)}
          </RecordRow>
        )}
        <RecordRow icon={RefreshIcon} label="Last change">
          {formatQuoteDay(row?.updated_at ?? item?.updated_at)}
        </RecordRow>
        {memo ? (
          // Staff only; never printed or sent to the customer.
          <RecordRow icon={Note01Icon} label="Internal memo">
            {memo}
          </RecordRow>
        ) : null}
      </RecordSection>
      <RecordSection title="Customer">
        <RecordRow icon={UserIcon} label="Customer">
          <bdi dir="auto">{party ? salesWorkPartyName(party) : "—"}</bdi>
        </RecordRow>
      </RecordSection>
    </RecordSections>
  )

  const tabs = (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as QuoteSection)}
      className="min-w-0"
    >
      <TabsList variant="bar" aria-label={`${noun} sections`}>
        {fullPage ? null : (
          <TabsTrigger value="details">
            <HugeiconsIcon icon={Note01Icon} aria-hidden="true" />
            Details
          </TabsTrigger>
        )}
        <TabsTrigger value="items">
          <HugeiconsIcon icon={PackageIcon} aria-hidden="true" />
          Items
          {itemCount !== undefined ? (
            <span className="text-muted-foreground tabular-nums">
              {itemCount}
            </span>
          ) : null}
        </TabsTrigger>
      </TabsList>
      {fullPage ? null : (
        <TabsContent value="details" className="mt-2">
          {details}
        </TabsContent>
      )}
      <TabsContent value="items" className="mt-2">
        <QueryGate
          isPending={work.isPending}
          error={work.error}
          onRetry={() => void work.refetch()}
        >
          {item ? <PanelLines work={item} /> : null}
        </QueryGate>
      </TabsContent>
    </Tabs>
  )

  return fullPage ? (
    <RecordProfileColumns details={details}>{tabs}</RecordProfileColumns>
  ) : (
    tabs
  )
}

function PanelLines({ work }: { work: SalesWorkItem }) {
  return work.lines.length ? (
    <ul className="flex min-w-0 flex-col divide-y divide-border">
      {work.lines.map((line) => {
        const unit = line.pack_symbol ?? line.base_unit_symbol
        return (
          <li
            key={line.id}
            className="flex min-w-0 items-start justify-between gap-3 py-3 text-sm"
          >
            <span className="flex min-w-0 flex-col gap-1">
              <bdi className="font-medium break-words">{line.item_name}</bdi>
              {line.sku ? (
                <bdi className="truncate text-xs text-muted-foreground">
                  {line.sku}
                </bdi>
              ) : null}
              <span className="text-xs text-muted-foreground">
                <bdi dir="ltr">
                  {displayQuantity(line.transaction_quantity ?? line.quantity)}
                  {unit ? ` ${unit}` : ""}
                </bdi>{" "}
                × <MoneyText value={line.unit_price} />
              </span>
            </span>
            <span className="shrink-0 tabular-nums">
              <MoneyText value={line.line_amount} />
            </span>
          </li>
        )
      })}
    </ul>
  ) : (
    <p className="py-3 text-sm text-muted-foreground">No item lines.</p>
  )
}
