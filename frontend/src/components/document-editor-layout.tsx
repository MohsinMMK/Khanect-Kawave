import { useState, type ReactNode } from "react"
import { useDefaultLayout, type LayoutStorage } from "react-resizable-panels"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useMinWidth } from "@/hooks/use-min-width"

/** Width from which the editor shows form and preview side by side. */
const DOCUMENT_EDITOR_SPLIT_MIN_WIDTH = 1280

type EditorView = "edit" | "preview"

/**
 * Remembers this viewer's split in the browser. Storage can be missing or
 * blocked (private windows, previews); the editor then opens at 40/60.
 */
const splitStorage: LayoutStorage = {
  getItem(key) {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem(key, value) {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      // The split still works; it just is not remembered.
    }
  },
}

/**
 * Document editor page family: header, then the form beside a live paper
 * preview, then the action bar.
 *
 * - From 1280px: form and preview in resizable panes (40/60 to start), split
 *   by a draggable handle. Each pane scrolls on its own within the viewport,
 *   without a visible scrollbar. The chosen split is remembered per browser.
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
        <DocumentEditorSplit form={form} preview={preview} />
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

function DocumentEditorSplit({
  form,
  preview,
}: {
  form: ReactNode
  preview: ReactNode
}) {
  const layout = useDefaultLayout({
    id: "document-editor-split",
    onlySaveAfterUserInteractions: true,
    storage: splitStorage,
  })
  return (
    <ResizablePanelGroup
      orientation="horizontal"
      defaultLayout={layout.defaultLayout}
      onLayoutChanged={layout.onLayoutChanged}
      className="sticky top-0 max-h-dvh min-w-0"
    >
      <ResizablePanel id="edit" defaultSize="40" minSize={360} scroll="quiet">
        <section aria-label="Edit" className="min-w-0">
          {form}
        </section>
      </ResizablePanel>
      <ResizableHandle
        withHandle
        aria-label="Resize editor and preview"
        className="mx-3"
      />
      <ResizablePanel
        id="preview"
        defaultSize="60"
        minSize={320}
        scroll="quiet"
      >
        <section aria-label="Preview" className="min-w-0">
          {preview}
        </section>
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
