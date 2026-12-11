import {
  useMemo,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react"

import {
  resizableSidebarWidth,
  SIDEBAR_WIDTH_ICON,
  SidebarInset,
  SidebarProvider,
} from "@/components/ui/sidebar"
import { SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN } from "@/lib/appearance"
import { useAppearance } from "@/lib/appearance-context"
import { cn } from "@/lib/utils"

/**
 * The frame the shop app and the Console share: the sidebar provider (open
 * or folded to icons, starting as Settings › Appearance says and following
 * a change to it), the sidebar itself, and the page beside it with its
 * padding, so a workspace header lines up the same in both apps. The frame
 * brings the page's `<main id="main">`; `after` holds what sits beside the
 * page (the phone dock, the search).
 */
export function AppFrame({
  sidebar,
  width,
  resizable = false,
  closedWidth = SIDEBAR_WIDTH_ICON,
  insetVariant,
  insetOverflow = "hidden",
  mainRef,
  mainClassName,
  panelHidden = false,
  aside,
  asideOpen = false,
  after,
  children,
}: {
  sidebar: ReactNode
  /** The open sidebar's width, e.g. `19rem`. */
  width: string
  /**
   * Lets staff drag the open sidebar's width on a computer (the shop app);
   * the dragged width, saved per device, replaces `width`.
   */
  resizable?: boolean
  /** The closed sidebar's width, when it holds more than one icon column. */
  closedWidth?: string
  insetVariant?: ComponentProps<typeof SidebarInset>["variant"]
  /** `clip` keeps a sticky page header working inside the page. */
  insetOverflow?: "hidden" | "clip"
  mainRef?: Ref<HTMLElement>
  mainClassName?: string
  /**
   * Closes the sidebar to its icons on this page without touching the saved
   * preference (Calendar). Its toggle and Ctrl/⌘+B still open the panel for a
   * moment; leaving the page brings the preference back.
   */
  panelHidden?: boolean
  /**
   * A panel beside the page on wide screens (an agent's chat), inside the
   * frame at its end edge. While `asideOpen`, the page gives up the panel's
   * width (`--app-aside-width`) and reflows beside it, never under it.
   */
  aside?: ReactNode
  asideOpen?: boolean
  after?: ReactNode
  children: ReactNode
}) {
  const { preferences, setPreferences } = useAppearance()
  const resize = useMemo(
    () =>
      resizable
        ? {
            width: preferences.sidebarWidth,
            min: SIDEBAR_WIDTH_MIN,
            max: SIDEBAR_WIDTH_MAX,
            onWidthChange: (sidebarWidth: number) =>
              setPreferences((current) => ({ ...current, sidebarWidth })),
          }
        : null,
    [resizable, preferences.sidebarWidth, setPreferences]
  )
  const [sidebarState, setSidebarState] = useState({
    preference: preferences.sidebar,
    open: preferences.sidebar === "expanded",
  })
  if (sidebarState.preference !== preferences.sidebar) {
    setSidebarState({
      preference: preferences.sidebar,
      open: preferences.sidebar === "expanded",
    })
  }
  const [foldedPage, setFoldedPage] = useState({
    hidden: panelHidden,
    open: false,
  })
  if (foldedPage.hidden !== panelHidden) {
    setFoldedPage({ hidden: panelHidden, open: false })
  }
  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": resize
            ? resizableSidebarWidth(resize.width)
            : width,
          "--sidebar-width-icon": closedWidth,
          // The panel beside the page (`aside`): 460px, as drawn.
          "--app-aside-width": "28.75rem",
        } as CSSProperties
      }
      resize={resize}
      open={panelHidden ? foldedPage.open : sidebarState.open}
      onOpenChange={(open) =>
        panelHidden
          ? setFoldedPage({ hidden: true, open })
          : setSidebarState((current) => ({ ...current, open }))
      }
    >
      {sidebar}
      <SidebarInset
        variant={insetVariant}
        className={
          insetOverflow === "clip"
            ? "min-w-0 overflow-x-clip"
            : "min-w-0 overflow-x-hidden"
        }
      >
        <main
          ref={mainRef}
          id="main"
          tabIndex={-1}
          data-aside-open={asideOpen ? "" : undefined}
          className={cn(
            "page-frame min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8 xl:px-10",
            asideOpen && "lg:me-(--app-aside-width)",
            mainClassName
          )}
        >
          {children}
        </main>
        {aside}
      </SidebarInset>
      {after}
    </SidebarProvider>
  )
}
