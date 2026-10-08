import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import type { ArtifactSelection } from "@/lib/document-delivery"
import type { QuoteArtifactRevision } from "./quote-delivery-history"
import { useQuotePdfDownload } from "./use-quote-pdf-download"

/** Download PDF… for a frozen quotation revision: paper choice, then a verified download. */
export function QuotePdfDialog({
  open,
  onOpenChange,
  quote,
  onReload,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  quote: QuoteArtifactRevision
  onReload: () => Promise<QuoteArtifactRevision>
}) {
  const pdf = useQuotePdfDownload(quote, onReload)
  const locked = pdf.downloading || pdf.command.frozen
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && locked) return
        onOpenChange(next)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Download quotation PDF</DialogTitle>
          <DialogDescription>
            Revision {quote.revision_number} of {quote.snapshot.quote_number}.
            The PDF preserves this frozen revision.
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor={`quote-pdf-paper-${quote.revision_id}`}>
            Quotation PDF paper
          </FieldLabel>
          <NativeSelect
            id={`quote-pdf-paper-${quote.revision_id}`}
            value={pdf.paper}
            disabled={locked}
            onChange={(event) => {
              if (["a4", "a5", "thermal"].includes(event.target.value))
                pdf.setPaper(event.target.value as ArtifactSelection["paper"])
            }}
          >
            <NativeSelectOption value="a4">A4</NativeSelectOption>
            <NativeSelectOption value="a5">A5</NativeSelectOption>
            <NativeSelectOption value="thermal">
              80 mm thermal
            </NativeSelectOption>
          </NativeSelect>
        </Field>
        {pdf.command.error ? (
          <ErrorAlert
            error={pdf.command.error}
            recovery={
              pdf.command.uncertain
                ? "Retry keeps the original revision, output selection and request key."
                : pdf.command.needsReview
                  ? "Refresh this frozen revision and review it before a new request."
                  : undefined
            }
          />
        ) : null}
        {pdf.command.needsReview ? (
          <Button variant="outline" onClick={() => void pdf.reviewAgain()}>
            Review this frozen revision again
          </Button>
        ) : null}
        {pdf.error ? (
          <ErrorAlert
            error={pdf.error}
            title="Quotation artifact unavailable"
          />
        ) : null}
        {pdf.notice ? (
          <p role="status" className="text-sm">
            {pdf.notice}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={locked}
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
          <Button
            disabled={
              pdf.downloading || pdf.command.pending || pdf.command.needsReview
            }
            onClick={() => void pdf.download()}
          >
            {pdf.downloadLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
