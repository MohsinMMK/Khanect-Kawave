import { useState, type ReactNode } from "react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useMinWidth } from "@/hooks/use-min-width"

/** Width from which the editor shows form and preview side by side. */
export const DOCUMENT_EDITOR_SPLIT_MIN_WIDTH = 1280

type EditorView = "edit" | "preview"

/**
 * Document editor page family: header, then the form beside a live paper
 * preview, then the action bar.
 *
 * - From 1280px: a two-column grid (about 40/60) whose panes scroll
 *   independently within the viewport.
 * - Below 1280px: Edit / Preview tabs. The Edit panel stays mounted while the
 *   preview is shown, so focus targets and uncontrolled input survive.
 *
 * Crossing the 1280px boundary remounts both panes; editors keep their draft
 * state above this layout.
 */
export function DocumentEditorLayout({
  header,
  form,
  preview,
  actionBar,
}: {
  header: ReactNode
  form: ReactNode
  preview: ReactNode
  actionBar?: ReactNode
}) {
  const split = useMinWidth(DOCUMENT_EDITOR_SPLIT_MIN_WIDTH)
  const [view, setView] = useState<EditorView>("edit")
  return (
    <div
      data-slot="document-editor"
      data-layout={split ? "split" : "tabs"}
      className="flex min-w-0 flex-col gap-6"
    >
      {header}
      {split ? (
        <div className="grid min-w-0 grid-cols-5 items-start gap-6">
          <section
            aria-label="Edit"
            className="sticky top-0 col-span-2 max-h-dvh min-w-0 overflow-y-auto"
          >
            {form}
          </section>
          <section
            aria-label="Preview"
            className="sticky top-0 col-span-3 max-h-dvh min-w-0 overflow-y-auto"
          >
            {preview}
          </section>
        </div>
      ) : (
        <Tabs
          value={view}
          onValueChange={(next) => setView(next as EditorView)}
          className="min-w-0"
        >
          <TabsList aria-label="Document view" className="w-full">
            <TabsTrigger value="edit">Edit</TabsTrigger>
            <TabsTrigger value="preview">Preview</TabsTrigger>
          </TabsList>
          <TabsContent value="edit" keepMounted className="min-w-0">
            {form}
          </TabsContent>
          <TabsContent value="preview" className="min-w-0">
            {preview}
          </TabsContent>
        </Tabs>
      )}
      {actionBar}
    </div>
  )
}
