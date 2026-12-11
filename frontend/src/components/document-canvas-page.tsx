import { useState, type ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  LayoutRightIcon,
} from "@hugeicons/core-free-icons"

import { HEADER_BAND_TITLE, HeaderBand } from "@/components/header-band"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useMinWidth } from "@/hooks/use-min-width"
import { cn } from "@/lib/utils"

/** The page's bands meet the frame's edges, like the record pages'. */
const RULE = "border-sidebar dark:border-border"

/** Wide enough for the canvas beside one panel (or two, on a quote). */
const DESKTOP_WIDTH = 1024

export type DocumentCanvasTab = {
  value: string
  label: string
  content: ReactNode
}

/**
 * The full page of an issued sales document, laid out as a document canvas
 * (owner-approved design, 12 Dec 2026): a title band with close, previous
 * and next, the register crumb, number, status and amount, the page's
 * actions and the panel toggle; the paper on a dotted canvas in the middle;
 * a facts panel beside it (`panel`, on the end side for an invoice, the
 * start side for a quote). On phones and narrow windows the summary block
 * (`phoneSummary`) sits on top with Preview and the panel's parts as tabs.
 */
export function DocumentCanvasPage({
  section,
  sectionHref,
  number,
  status,
  amount,
  onClose,
  step,
  actions,
  phoneActions,
  notice,
  canvas,
  panel,
  panelLabel,
  panelSide = "end",
  phoneSummary,
  phoneTabs,
}: {
  /** The register's name, for the crumb: "Invoices". */
  section: string
  sectionHref: "/invoices" | "/quotes"
  /** "KW-SI-00057" or "KW-QT-00011 · v2". */
  number: string
  status?: ReactNode
  /** Formatted amount beside the status. */
  amount?: string | null
  onClose: () => void
  /**
   * Previous and next in the register the page was opened from; hidden
   * when the page was opened on its own.
   */
  step?: { onPrevious?: () => void; onNext?: () => void } | null
  /** Title band actions (Share link, Print / PDF, More). */
  actions?: ReactNode
  /** Phones: the More menu only, beside the number. */
  phoneActions?: ReactNode
  /** A thin strip over the canvas, such as the quote's viewed notice. */
  notice?: ReactNode
  canvas: ReactNode
  panel: ReactNode
  /** Names the panel region, for example "Invoice details". */
  panelLabel: string
  panelSide?: "start" | "end"
  phoneSummary: ReactNode
  /** Phone tabs after Preview, such as Details and Activity. */
  phoneTabs: readonly DocumentCanvasTab[]
}) {
  const desktop = useMinWidth(DESKTOP_WIDTH)
  const [panelOpen, setPanelOpen] = useState(true)
  const [phoneTab, setPhoneTab] = useState("preview")

  if (!desktop)
    return (
      <div className="-mx-4 -mt-6 flex min-w-0 flex-col sm:-mx-6 sm:-mt-8">
        <HeaderBand className={`gap-2 ${RULE} px-2`}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Back to ${section}`}
            onClick={onClose}
          >
            <HugeiconsIcon
              icon={ArrowLeft01Icon}
              aria-hidden="true"
              className="rtl:-scale-x-100"
            />
          </Button>
          <h1 className={cn(HEADER_BAND_TITLE, "min-w-0 truncate")} dir="auto">
            {number}
          </h1>
          <div className="ms-auto flex shrink-0 items-center gap-1">
            {phoneActions}
          </div>
        </HeaderBand>
        <div className={`flex flex-col gap-3 border-b ${RULE} px-4 py-4`}>
          {phoneSummary}
        </div>
        <Tabs value={phoneTab} onValueChange={(value) => setPhoneTab(value)}>
          <div className={`border-b ${RULE} px-3 py-2`}>
            <TabsList variant="scroll" aria-label="Document sections">
              <TabsTrigger value="preview">Preview</TabsTrigger>
              {phoneTabs.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent value="preview" className="mt-0">
            {notice}
            {canvas}
          </TabsContent>
          {phoneTabs.map((tab) => (
            <TabsContent
              key={tab.value}
              value={tab.value}
              className="mt-0 px-4 py-4"
            >
              {tab.content}
            </TabsContent>
          ))}
        </Tabs>
      </div>
    )

  const panelRegion = panelOpen ? (
    <aside
      aria-label={panelLabel}
      className={cn(
        "flex min-h-0 min-w-0 flex-col overflow-y-auto",
        RULE,
        panelSide === "end" ? "border-s" : "border-e"
      )}
    >
      {panel}
    </aside>
  ) : null

  return (
    <div className="-mx-4 -mt-6 -mb-8 flex h-svh min-w-0 flex-col sm:-mx-6 sm:-mt-8 xl:-mx-10">
      <HeaderBand className={`gap-1 ${RULE} px-3`}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Close, back to ${section}`}
          onClick={onClose}
        >
          <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
        </Button>
        {step ? (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Previous"
              disabled={!step.onPrevious}
              onClick={step.onPrevious}
            >
              <HugeiconsIcon icon={ArrowUp01Icon} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Next"
              disabled={!step.onNext}
              onClick={step.onNext}
            >
              <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
            </Button>
          </>
        ) : null}
        <span aria-hidden="true" className={`mx-1 h-4 border-s ${RULE}`} />
        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 items-center gap-2"
        >
          <Link
            to={sectionHref}
            className="shrink-0 text-sm text-muted-foreground hover:text-foreground"
          >
            {section}
          </Link>
          <span aria-hidden="true" className="text-sm text-muted-foreground">
            /
          </span>
          <h1 className={cn(HEADER_BAND_TITLE, "min-w-0 truncate")} dir="auto">
            {number}
          </h1>
        </nav>
        {status ? <span className="ms-1 shrink-0">{status}</span> : null}
        {amount ? (
          <span className="ms-1 shrink-0 text-sm text-muted-foreground tabular-nums">
            {amount}
          </span>
        ) : null}
        <div className="ms-auto flex shrink-0 items-center gap-2">
          {actions}
          <span aria-hidden="true" className={`mx-1 h-5 border-s ${RULE}`} />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={panelOpen ? "Hide panel" : "Show panel"}
            aria-pressed={panelOpen}
            onClick={() => setPanelOpen((open) => !open)}
          >
            <HugeiconsIcon
              icon={LayoutRightIcon}
              aria-hidden="true"
              className={panelSide === "start" ? "-scale-x-100" : undefined}
            />
          </Button>
        </div>
      </HeaderBand>
      <div
        className={cn(
          "grid min-h-0 flex-1",
          !panelOpen
            ? "grid-cols-1"
            : panelSide === "end"
              ? "grid-cols-[minmax(0,1fr)_22rem]"
              : "grid-cols-[24rem_minmax(0,1fr)]"
        )}
      >
        {panelSide === "start" ? panelRegion : null}
        <div className="flex min-h-0 min-w-0 flex-col">
          {notice}
          {canvas}
        </div>
        {panelSide === "end" ? panelRegion : null}
      </div>
    </div>
  )
}
