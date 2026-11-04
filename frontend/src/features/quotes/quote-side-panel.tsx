import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowRight01Icon,
  Copy01Icon,
  FileDollarIcon,
  FileDownloadIcon,
  FullScreenIcon,
  Link01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { useOpenRecordPage } from "@/components/record-page-model"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
  ShowOnCalendarItem,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { viewCustomerLink } from "@/features/invoices/invoice-links"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { DocumentActionMenuGroups } from "@/features/sales-documents/record-sheet-menu"
import { fetchSalesWorkItem } from "@/lib/api"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { shopDay } from "@/lib/qatar"
import { keys } from "@/lib/query-keys"
import type { SalesWorkItem, SalesWorkSummary } from "@/lib/types"
import { quoteSubjectDuplicateReason } from "./quote-duplicate"
import {
  QUOTE_ACTION_ICONS,
  type QuoteAction as QuoteLifecycleAction,
  type QuoteActionId,
} from "./quote-lifecycle"
import { kindLabel } from "./quote-lines"
import { QuoteRecordDialogs } from "./quote-record-dialogs"
import { QuoteAlerts, QuoteSections } from "./quote-record-parts"
import { salesWorkPartyName } from "./quotes-filters"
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

/** Draft steps run in the editor, which opens from More. */
const EDITOR_ONLY: readonly QuoteActionId[] = ["issue", "accept-order"]

/**
 * One quote, sales order or held sale as a record sheet over the register
 * (`quote=<id>`), laid out like a customer's profile: a side sheet on
 * tablets and desktops, a tall drawer on phones. The header carries the
 * next step (send, accept or invoice), PDF and Duplicate as chips, and More
 * holds the record's other actions; each opens the same dialog as the full
 * page, over the sheet. The header can switch to the record's full page
 * (`/quotes/<id>`), which the viewer's choice (`sheetLayout`, read once by
 * the register) then opens instead of this sheet.
 */
export function QuoteSidePanel({
  workId,
  row,
  sheetLayout,
  onClose,
}: {
  workId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: SalesWorkSummary | undefined
  sheetLayout: SheetLayoutChoice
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
  const navigate = useNavigate()
  // The Full page choice opens the record's own page instead of the sheet.
  const openPage = sheetLayout.fullPage ? workId : undefined
  useOpenRecordPage(openPage, {
    leaveRegister: () =>
      void navigate({
        from: "/quotes/",
        to: "/quotes",
        search: (previous) => ({ ...previous, quote: undefined }),
        replace: true,
      }),
    openPage: (id) =>
      void navigate({ to: "/quotes/$workId", params: { workId: id } }),
  })
  const work = useQuery({
    queryKey: keys.salesWorkItem(shownId ?? ""),
    queryFn: () => fetchSalesWorkItem(shownId ?? ""),
    enabled: Boolean(shownId) && !openPage,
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
        open={open && !openPage}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title={number ?? (kind ? kindLabel(kind) : "Quote")}
        headerLayout="record"
        descriptionFit="yield"
        titleLeading={
          <IconTile size="drawer">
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
            <QuoteHeaderActions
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
        size="profile"
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        footer={null}
      >
        {shownId ? (
          <div className="flex min-w-0 flex-col gap-3">
            <QuoteAlerts work={work.data} actions={actions} />
            <QuoteSections
              key={shownId}
              row={shownRow}
              work={work}
              actions={actions}
              layout="sheet"
            />
          </div>
        ) : null}
      </FormSheet>
      {work.data && open && !openPage ? (
        <QuoteRecordDialogs work={work.data} actions={actions} />
      ) : null}
    </>
  )
}

/** The step the quote's stage leads to, shown as the first chip. */
function nextStep(actions: QuoteRecordActions): QuoteLifecycleAction | null {
  const primary = actions.primary
  return primary && !EDITOR_ONLY.includes(primary.id) ? primary : null
}

/**
 * Header controls beside the close button: the Drawer or Full page switch
 * and More, with the full page (from the sheet), the link, the record's
 * other actions and its customer.
 */
export function QuoteHeaderActions({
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
        icon: QUOTE_ACTION_ICONS[action.id],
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
          icon: UserIcon,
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
          {layout === "page" ? null : (
            <DropdownMenuItem
              render={<Link to="/quotes/$workId" params={{ workId }} />}
            >
              <HugeiconsIcon icon={FullScreenIcon} aria-hidden="true" />
              {`Open ${noun} page`}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => void copyRecordLink(`/quotes/${workId}`)}
          >
            <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
            Copy link
          </DropdownMenuItem>
          <ShowOnCalendarItem
            day={shopDay(
              work?.issued_at ?? work?.created_at ?? row?.created_at
            )}
          />
        </DropdownMenuGroup>
        {work ? <DocumentActionMenuGroups groups={groups} /> : null}
      </SheetMoreMenu>
    </>
  )
}

/**
 * The header's second row: the next step, PDF and Duplicate as chips, with
 * + Action to choose which show. Each opens the same dialog in the sheet
 * and on the full page; an action the record cannot take leaves its chip
 * out.
 */
export function QuoteActionChips({
  workId,
  row,
  work,
  actions,
  rows = false,
}: {
  workId: string
  row: SalesWorkSummary | undefined
  work: SalesWorkItem | undefined
  actions: QuoteRecordActions
  /** Two rows of chips (the full page's left column). */
  rows?: boolean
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
      rows={rows}
    />
  )
}
