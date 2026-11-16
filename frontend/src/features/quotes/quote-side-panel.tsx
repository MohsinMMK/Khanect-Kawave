import { type ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowRight01Icon,
  Copy01Icon,
  FileDownloadIcon,
  FullScreenIcon,
  Link01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import {
  ActionChipLabel,
  RecordActionChips,
  ShowOnCalendarItem,
  type RecordActionDefinition,
} from "@/components/record-sheet-parts"
import { ACTION_PICKER_WORDS } from "@/components/record-sheet-model"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { viewCustomerLink } from "@/features/invoices/invoice-links"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { DocumentActionMenuGroups } from "@/features/sales-documents/record-sheet-menu"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { shopDay } from "@/lib/shop-time"
import type { SalesWorkItem, SalesWorkSummary } from "@/lib/types"
import { quoteSubjectDuplicateReason } from "./quote-duplicate"
import {
  QUOTE_ACTION_ICONS,
  type QuoteAction as QuoteLifecycleAction,
  type QuoteActionId,
} from "./quote-lifecycle"
import { kindLabel } from "./quote-lines"
import { type QuoteRecordActions } from "./use-quote-record-actions"

type QuoteAction = "next" | "pdf" | "duplicate"

const QUOTE_ACTIONS: readonly RecordActionDefinition<QuoteAction>[] = [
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

/** The step the quote's stage leads to, shown as the first chip. */
function nextStep(actions: QuoteRecordActions): QuoteLifecycleAction | null {
  const primary = actions.primary
  return primary && !EDITOR_ONLY.includes(primary.id) ? primary : null
}

/**
 * The record's More items: its full page (unless already on it), the
 * link, the calendar, the lifecycle actions the chips leave out and its
 * customer. Shared by the sheet's More, the database peek's ⋯ and the
 * full page's ⋯.
 */
export function QuoteMoreItems({
  workId,
  row,
  work,
  actions,
  openPage,
}: {
  workId: string
  row: SalesWorkSummary | undefined
  work: SalesWorkItem | undefined
  actions: QuoteRecordActions
  /** Offers the record's full page; left out on the page itself. */
  openPage: boolean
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
      <DropdownMenuGroup>
        {openPage ? (
          <DropdownMenuItem
            render={<Link to="/quotes/$workId" params={{ workId }} />}
          >
            <HugeiconsIcon icon={FullScreenIcon} aria-hidden="true" />
            {`Open ${noun} page`}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          onClick={() => void copyRecordLink(`/quotes/${workId}`)}
        >
          <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
          Copy link
        </DropdownMenuItem>
        <ShowOnCalendarItem
          day={shopDay(work?.issued_at ?? work?.created_at ?? row?.created_at)}
        />
      </DropdownMenuGroup>
      {work ? <DocumentActionMenuGroups groups={groups} /> : null}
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
