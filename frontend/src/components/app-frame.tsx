import {
  useLayoutEffect,
  useMemo,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react"

import { setDockedAside } from "@/components/sheet-stack"
import {
  resizableSidebarWidth,
  SIDEBAR_WIDTH_ICON,
  SidebarInset,
  SidebarProvider,
} from "@/components/ui/sidebar"
import { useMinWidth } from "@/hooks/use-min-width"
import { SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN } from "@/lib/appearance"
import { useAppearance } from "@/lib/appearance-context"
import { useDirectionSetting } from "@/lib/direction-context"
import { cn } from "@/lib/utils"

/** From this width an agent docks beside the page; below it, a drawer. */
export const ASIDE_DOCK_MIN_WIDTH = 1024

/** Narrower than this, the sidebar folds to its icons beside an open agent. */
const ASIDE_SIDEBAR_MIN_WIDTH = 1280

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
   * An agent's chat: its own card after the page's on wide screens. While
   * `asideOpen`, the page card gives up its room (`--app-aside-space` in
   * `index.css`) and reflows, side sheets end at the page card's edge, and
   * the sidebar folds to its icons where both would not fit.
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
  const { direction } = useDirectionSetting()
  const canDock = useMinWidth(ASIDE_DOCK_MIN_WIDTH)
  const fitsSidebar = useMinWidth(ASIDE_SIDEBAR_MIN_WIDTH)
  const docked = asideOpen && canDock
  const folded = panelHidden || (docked && !fitsSidebar)
  const [foldedPage, setFoldedPage] = useState({ hidden: folded, open: false })
  if (foldedPage.hidden !== folded) {
    setFoldedPage({ hidden: folded, open: false })
  }
  const asideSide = direction === "rtl" ? "left" : "right"
  useLayoutEffect(() => {
    if (!docked) return
    setDockedAside(asideSide)
    return () => setDockedAside(null)
  }, [docked, asideSide])
  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": resize
            ? resizableSidebarWidth(resize.width)
            : width,
          "--sidebar-width-icon": closedWidth,
        } as CSSProperties
      }
      resize={resize}
      open={folded ? foldedPage.open : sidebarState.open}
      onOpenChange={(open) =>
        folded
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
          className={cn(
            "page-frame min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8 xl:px-10",
            mainClassName
          )}
        >
          {children}
        </main>
      </SidebarInset>
      {docked ? (
        // The agent's room in the row; its card is fixed, as the window scrolls.
        <div
          data-slot="app-aside-space"
          aria-hidden="true"
          className="no-print w-(--app-aside-space) shrink-0 bg-sidebar"
        />
      ) : null}
      {aside}
      {after}
    </SidebarProvider>
  )
}
