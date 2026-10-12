import { useDeferredValue, useId, useMemo, useState } from "react"

import { Badge } from "@/components/ui/badge"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { CustomerInvoice } from "@/features/documents/customer-invoice"
import { QuoteRevisionPaper } from "@/features/quotes/quote-revision-paper"
import { PaperPreview } from "@/features/sales-documents/paper-preview"
import { businessLogoUrl } from "@/lib/api"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"

import type {
  DocumentPaperDefault,
  DocumentTemplateDefault,
} from "./document-settings-model"
import {
  sampleInvoice,
  sampleQuote,
  type SampleDocumentSource,
} from "./sample-documents"

export type PreviewDocumentKind = "invoice" | "quote"

const KIND_LABELS = {
  invoice: "settings.documents.preview.invoice",
  quote: "settings.documents.preview.quote",
} as const satisfies Record<PreviewDocumentKind, MessageKey>
const TEMPLATE_LABELS = {
  simple: "settings.documents.preview.simple",
  detailed: "settings.documents.preview.detailed",
} as const satisfies Record<DocumentTemplateDefault, MessageKey>
const PAPER_LABELS = {
  a4: "settings.documents.paper.a4",
  a5: "settings.documents.paper.a5",
  thermal: "settings.documents.paper.thermal",
} as const satisfies Record<DocumentPaperDefault, MessageKey>

/**
 * A choice that starts at `followed` and follows it whenever it changes,
 * until the person picks something else for the current `followed` value.
 */
function useFollowingChoice<T extends string>(
  followed: T
): [T, (next: T) => void] {
  const [choice, setChoice] = useState({ followed, value: followed })
  const value = choice.followed === followed ? choice.value : followed
  return [value, (next: T) => setChoice({ followed, value: next })]
}

/** Picks the single value of a one-choice ToggleGroup, keeping the old one. */
function single<T extends string>(
  values: readonly unknown[],
  allowed: readonly T[]
): T | undefined {
  const next = values[0]
  return allowed.find((candidate) => candidate === next)
}

/**
 * The real invoice and quote papers, drawn from example data and the
 * shop's settings (unsaved edits included), labelled “Example”. `full` adds
 * the Invoice | Quote, Simple | Detailed and A4 | A5 | 80 mm choices;
 * `compact` shows the top of a Detailed A4 invoice in a short scroll pane.
 */
export function DocumentSettingsPreview({
  source,
  defaults,
  highlight,
  kind: kindProp,
  onKindChange,
  variant = "full",
  scrollable,
  paperClassName,
  className,
}: {
  source: SampleDocumentSource
  defaults: { template: DocumentTemplateDefault; paper: DocumentPaperDefault }
  /** The paper region to outline (see `paper-preview.css`). */
  highlight?: string | null
  /** Controlled document choice; the preview keeps its own when omitted. */
  kind?: PreviewDocumentKind
  onKindChange?: (kind: PreviewDocumentKind) => void
  variant?: "full" | "compact"
  /** Lets the paper scroll inside `paperClassName`'s height (compact: on). */
  scrollable?: boolean
  /** Height limit for the paper pane, for example in a sticky side pane. */
  paperClassName?: string
  className?: string
}) {
  const t = useT()
  const id = useId()
  const [ownKind, setOwnKind] = useState<PreviewDocumentKind>("invoice")
  const kind = variant === "compact" ? "invoice" : (kindProp ?? ownKind)
  const [template, setTemplate] = useFollowingChoice(defaults.template)
  const [paper, setPaper] = useFollowingChoice(defaults.paper)
  // Typing stays responsive: the paper redraws from a deferred copy.
  const deferredSource = useDeferredValue(source)
  // One example date per visit, so the paper does not shift while editing.
  const [now] = useState(() => Date.now())
  const invoice = useMemo(
    () => sampleInvoice(deferredSource, now),
    [deferredSource, now]
  )
  const quote = useMemo(
    () => sampleQuote(deferredSource, now),
    [deferredSource, now]
  )
  const logoSrc = deferredSource.logo
    ? `${businessLogoUrl()}?v=${encodeURIComponent(deferredSource.logo.sha256)}`
    : undefined
  const compact = variant === "compact"
  const shownTemplate = compact ? "detailed" : template
  const shownPaper = compact ? "a4" : paper
  const styleReasonId = `${id}-style-reason`
  // The same element while the deferred source is unchanged, so React skips
  // redrawing the paper on keystrokes until the deferred copy catches up.
  const documentPaper = useMemo(
    () =>
      kind === "quote" ? (
        <QuoteRevisionPaper quote={quote} />
      ) : (
        <CustomerInvoice
          document={invoice}
          template={shownTemplate}
          headingLevel={2}
          logoSrc={logoSrc}
        />
      ),
    [kind, quote, invoice, shownTemplate, logoSrc]
  )

  function chooseKind(next: PreviewDocumentKind) {
    setOwnKind(next)
    onKindChange?.(next)
  }

  return (
    <div
      data-slot="document-settings-preview"
      className={cn("flex min-w-0 flex-col gap-3", className)}
    >
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <Badge variant="secondary">
          {t("settings.documents.preview.badge")}
        </Badge>
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          {t("settings.documents.preview.description")}
        </p>
      </div>
      {compact ? null : (
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <ToggleGroup
              aria-label={t("settings.documents.preview.kindLabel")}
              variant="outline"
              spacing={0}
              value={[kind]}
              onValueChange={(values) => {
                const next = single(values, ["invoice", "quote"] as const)
                if (next) chooseKind(next)
              }}
            >
              {(["invoice", "quote"] as const).map((value) => (
                <ToggleGroupItem key={value} value={value}>
                  {t(KIND_LABELS[value])}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <ToggleGroup
              aria-label={t("settings.documents.preview.styleLabel")}
              aria-describedby={kind === "quote" ? styleReasonId : undefined}
              variant="outline"
              spacing={0}
              disabled={kind === "quote"}
              value={[template]}
              onValueChange={(values) => {
                const next = single(values, ["simple", "detailed"] as const)
                if (next) setTemplate(next)
              }}
            >
              {(["simple", "detailed"] as const).map((value) => (
                <ToggleGroupItem key={value} value={value}>
                  {t(TEMPLATE_LABELS[value])}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <ToggleGroup
              aria-label={t("settings.documents.preview.paperLabel")}
              variant="outline"
              spacing={0}
              value={[paper]}
              onValueChange={(values) => {
                const next = single(values, ["a4", "a5", "thermal"] as const)
                if (next) setPaper(next)
              }}
            >
              {(["a4", "a5", "thermal"] as const).map((value) => (
                <ToggleGroupItem key={value} value={value}>
                  {t(PAPER_LABELS[value])}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          {kind === "quote" ? (
            <p id={styleReasonId} className="text-sm text-muted-foreground">
              {t("settings.documents.preview.quoteStyleReason")}
            </p>
          ) : null}
        </div>
      )}
      <PaperPreview
        label={t(
          kind === "quote"
            ? "settings.documents.preview.quotePaperLabel"
            : "settings.documents.preview.invoicePaperLabel"
        )}
        paper={shownPaper}
        dir="ltr"
        highlight={highlight}
        scrollable={scrollable ?? compact}
        className={paperClassName ?? (compact ? "max-h-96" : undefined)}
      >
        {documentPaper}
      </PaperPreview>
    </div>
  )
}
