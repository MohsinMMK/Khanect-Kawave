import type { ReactNode } from "react"

import { HEADER_BAND_TITLE, HeaderBand } from "@/components/header-band"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DOCUMENT_BAND_RULE as RULE } from "@/components/document-canvas-page"
import { AskAgentButton } from "@/features/agents/ask-agent-button"
import { cn } from "@/lib/utils"
import "@/features/sales-documents/paper-preview.css"

export type DocumentDraftView = "edit" | "preview"

/**
 * A draft document edited on its paper (owner-approved design, 12 Dec
 * 2026): a title band with back, number, status, Edit / Preview and the
 * save state, then the actions; the paper on a dotted canvas (`edit`, or
 * `preview` as it will be sent); and a Design panel on the end side. The
 * Edit view stays mounted while Preview shows, so focus targets and typed
 * input survive. Wide windows only; editors keep their form layout below.
 */
export function DocumentDraftCanvas({
  back,
  title,
  status,
  saveState,
  actions,
  view,
  onViewChange,
  edit,
  preview,
  panel,
  panelLabel = "Design",
}: {
  /** The back link or button, at the start of the band. */
  back: ReactNode
  /** The page's level-one heading: the draft's number or "New quote". */
  title: string
  status?: ReactNode
  /** The autosave state, beside Edit / Preview. */
  saveState?: ReactNode
  actions?: ReactNode
  view: DocumentDraftView
  onViewChange: (view: DocumentDraftView) => void
  /** The editable paper and whatever sits under it, centred on the canvas. */
  edit: ReactNode
  /** The paper as it will be sent, usually a zoomable `PaperPreview`. */
  preview: ReactNode
  /** The Design panel; null hides it (documents without a look). */
  panel?: ReactNode
  panelLabel?: string
}) {
  return (
    <Tabs
      value={view}
      onValueChange={(next) =>
        onViewChange(next === "preview" ? "preview" : "edit")
      }
      className="-mx-4 -mt-6 -mb-8 h-svh min-w-0 sm:-mx-6 sm:-mt-8 xl:-mx-10"
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <HeaderBand className={`gap-2 ${RULE} px-3`}>
          {back}
          <h1 className={cn(HEADER_BAND_TITLE, "min-w-0 truncate")} dir="auto">
            {title}
          </h1>
          {status}
          <TabsList aria-label="Document view" className="shrink-0">
            <TabsTrigger value="edit">Edit</TabsTrigger>
            <TabsTrigger value="preview">Preview</TabsTrigger>
          </TabsList>
          {saveState}
          <div className="ms-auto flex shrink-0 items-center gap-2">
            {actions}
            <AskAgentButton />
          </div>
        </HeaderBand>
        <div
          className={cn(
            "grid min-h-0 flex-1",
            panel ? "grid-cols-[minmax(0,1fr)_19rem]" : "grid-cols-1"
          )}
        >
          <div className="flex min-h-0 min-w-0 flex-col">
            <TabsContent
              value="edit"
              keepMounted
              className="flex min-h-0 flex-1 flex-col data-hidden:hidden"
            >
              <section
                aria-label="Edit"
                data-canvas="dots"
                data-scrollable
                className="paper-preview-canvas min-h-0 flex-1 px-8 py-6"
              >
                <div className="mx-auto flex w-full max-w-[210mm] flex-col gap-4 pb-10">
                  {edit}
                </div>
              </section>
            </TabsContent>
            <TabsContent
              value="preview"
              className="flex min-h-0 flex-1 flex-col"
            >
              {preview}
            </TabsContent>
          </div>
          {panel ? (
            <aside
              aria-label={panelLabel}
              className={`min-h-0 overflow-y-auto border-s ${RULE}`}
            >
              {panel}
            </aside>
          ) : null}
        </div>
      </div>
    </Tabs>
  )
}

/**
 * The sheet a draft is edited on: the paper's proportions on the app's
 * card surface, so the fields on it follow the theme.
 */
export function DocumentDraftSheet({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border bg-card px-12 py-10 text-card-foreground shadow-xs/5">
      {children}
    </div>
  )
}
