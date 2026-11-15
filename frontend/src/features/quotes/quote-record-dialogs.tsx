import type { SalesWorkItem } from "@/lib/types"
import { ConvertToInvoiceSheet } from "./convert-to-invoice-sheet"
import { QuoteCommandDialog } from "./quote-command-dialog"
import { cancelNoun } from "./quote-lifecycle"
import { QuotePdfDialog } from "./quote-pdf-dialog"
import { QuoteShareDialog } from "./quote-share-dialog"
import { QuoteAcceptanceDialog, QuoteConfirmDialog } from "./quote-transitions"
import type { QuoteRecordActions } from "./use-quote-record-actions"

/**
 * The dialogs and the Convert sheet a saved quote's actions open, on the
 * quote page and over the register's record sheet alike.
 */
export function QuoteRecordDialogs({
  work,
  actions,
}: {
  work: SalesWorkItem
  actions: QuoteRecordActions
}) {
  const { dialog, setDialog, quote, revision, transition } = actions
  return (
    <>
      <QuoteAcceptanceDialog
        open={dialog === "accept"}
        onOpenChange={(open) => setDialog(open ? "accept" : null)}
        work={work}
        transition={transition}
        title="Mark as accepted"
      />
      <QuoteConfirmDialog
        open={dialog === "cancel"}
        onOpenChange={(open) => setDialog(open ? "cancel" : null)}
        title={`Cancel ${work.work_number}?`}
        description={`Cancelling closes this ${cancelNoun(work.kind)}. It can't be accepted or invoiced afterwards, and any stock reserved for it is released.`}
        confirmLabel={`Cancel ${cancelNoun(work.kind)}`}
        destructive
        transition={transition}
        onConfirm={() =>
          transition.run(work, { action: "cancel" }, () => setDialog(null))
        }
      />
      <QuoteCommandDialog
        work={work}
        quote={quote}
        action={actions.commandAction}
        onActionChange={actions.setCommandAction}
        command={actions.command}
        onChanged={actions.changed}
        refetchRevision={async () => {
          const latest = await revision.query.refetch()
          return { error: latest.error }
        }}
        onNotice={actions.setNotice}
      />
      {quote ? (
        <QuotePdfDialog
          key={`${quote.revision_id}:${quote.snapshot_hash}`}
          open={dialog === "pdf"}
          onOpenChange={(open) => setDialog(open ? "pdf" : null)}
          quote={quote}
          onReload={async () => {
            const latest = await revision.query.refetch()
            if (latest.error) throw latest.error
            if (!latest.data) throw new Error("The quote could not be loaded.")
            return latest.data
          }}
        />
      ) : null}
      {quote ? (
        <QuoteShareDialog
          key={`share:${quote.revision_id}`}
          open={dialog === "share"}
          onOpenChange={(open) => setDialog(open ? "share" : null)}
          work={work}
          quote={quote}
          onChanged={async () => {
            await Promise.all([actions.changed(), revision.query.refetch()])
          }}
        />
      ) : null}
      {work.status === "accepted" ||
      work.status === "partially_fulfilled" ||
      work.status === "fulfilled" ? (
        <ConvertToInvoiceSheet
          open={dialog === "convert"}
          onOpenChange={(open) => setDialog(open ? "convert" : null)}
          work={work}
          onPosted={actions.posted}
        />
      ) : null}
    </>
  )
}
