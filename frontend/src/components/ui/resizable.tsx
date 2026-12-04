import type { KeyboardEvent as ReactKeyboardEvent } from "react"
import { cn } from "@/lib/utils"
import * as ResizablePrimitive from "react-resizable-panels"

function ResizablePanelGroup({
  className,
  ...props
}: ResizablePrimitive.GroupProps) {
  return (
    <ResizablePrimitive.Group
      data-slot="resizable-panel-group"
      className={cn(
        "flex h-full w-full aria-[orientation=vertical]:flex-col",
        className
      )}
      {...props}
    />
  )
}

/**
 * `scroll="quiet"`: the pane scrolls vertically on its own with the scrollbar
 * hidden and its edges faded. The primitive sets `overflow: auto` inline, so
 * the horizontal clip needs `!important`.
 */
function ResizablePanel({
  scroll,
  className,
  ...props
}: ResizablePrimitive.PanelProps & { scroll?: "quiet" }) {
  return (
    <ResizablePrimitive.Panel
      data-slot="resizable-panel"
      data-scroll={scroll}
      className={cn(
        scroll === "quiet" &&
          "no-scrollbar scroll-fade-y overflow-x-hidden! overscroll-contain",
        className
      )}
      {...props}
    />
  )
}

// Arrow presses this file sends itself, so the swap below is not undone.
const mirroredPresses = new WeakSet<Event>()

/**
 * The panels library reads ← as "shrink the panel before the handle". Laid
 * out right to left, that moves the handle away from the arrow pressed; a
 * window splitter moves toward it (as the sidebar's edge does). So in a
 * right-to-left side-by-side group, ← and → are swapped before the library's
 * own listener on the handle sees them.
 */
function mirrorArrowsRightToLeft(event: ReactKeyboardEvent<HTMLDivElement>) {
  const handle = event.currentTarget
  if (mirroredPresses.has(event.nativeEvent)) return
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
  // A handle between stacked panels lies flat and takes ↑ and ↓ instead.
  if (handle.getAttribute("aria-orientation") === "horizontal") return
  if (getComputedStyle(handle).direction !== "rtl") return
  event.preventDefault()
  const mirrored = new KeyboardEvent("keydown", {
    key: event.key === "ArrowLeft" ? "ArrowRight" : "ArrowLeft",
    bubbles: true,
    cancelable: true,
  })
  mirroredPresses.add(mirrored)
  handle.dispatchEvent(mirrored)
}

function ResizableHandle({
  withHandle,
  className,
  onKeyDownCapture,
  ...props
}: ResizablePrimitive.SeparatorProps & {
  withHandle?: boolean
}) {
  return (
    <ResizablePrimitive.Separator
      data-slot="resizable-handle"
      onKeyDownCapture={(event) => {
        onKeyDownCapture?.(event)
        if (!event.defaultPrevented) mirrorArrowsRightToLeft(event)
      }}
      className={cn(
        "relative flex w-px items-center justify-center bg-border ring-offset-background after:absolute after:inset-y-0 after:start-1/2 after:w-1 after:-translate-x-1/2 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:start-0 aria-[orientation=horizontal]:after:h-1 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2 rtl:after:translate-x-1/2 rtl:aria-[orientation=horizontal]:after:-translate-x-0 [&[aria-orientation=horizontal]>div]:rotate-90",
        className
      )}
      {...props}
    >
      {withHandle && (
        <div className="z-10 flex h-6 w-1 shrink-0 rounded-lg bg-border" />
      )}
    </ResizablePrimitive.Separator>
  )
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup }
