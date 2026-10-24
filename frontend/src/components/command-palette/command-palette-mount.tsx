import {
  Suspense,
  lazy,
  useEffect,
  useSyncExternalStore,
  type ComponentProps,
  type ComponentType,
} from "react"
import { useQuery } from "@tanstack/react-query"

import { useAuth } from "@/lib/auth"
import { fetchSettings } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
import type { CommandPalette as LoadedPalette } from "./command-palette"
import {
  holdShortcutKey,
  paletteListening,
  requestPaletteOpen,
} from "./palette-bus"
import { useRetainedPostingBlocker } from "./retained-posting-guard"

// Loads right after the first page instead of with it. If it cannot load,
// the page keeps working without the palette.
const CommandPalette = lazy<
  ComponentType<ComponentProps<typeof LoadedPalette>>
>(() =>
  import("./command-palette").then(
    (module) => ({ default: module.CommandPalette }),
    (error: unknown) => {
      console.error("Could not load search", error)
      return { default: () => null }
    }
  )
)

/**
 * Shell slot for the command palette, mounted inside SaleWorkspaceProvider
 * so New sale is in scope. The palette stays hidden until ⌘K/Ctrl+K, its
 * trigger, or Help opens it.
 *
 * The palette is keyed by the session/business epoch: an `/auth/me` refresh
 * that adopts another business or session remounts it, so remote results,
 * pending requests and the query can never survive an authority change.
 *
 * The palette's code loads as soon as the mount renders. Until it listens,
 * ⌘K/Ctrl+K is caught here and held on the bus, so the palette opens the
 * moment it arrives. `g` + letter and `/` are held the same way and replay
 * once when it loads.
 */
export function CommandPaletteMount() {
  useRetainedPostingBlocker()
  const { user } = useAuth()
  const epoch = useSyncExternalStore(
    sessionRuntime.subscribe,
    () => sessionRuntime.getSnapshot().epoch,
    () => 0
  )
  const settings = useQuery({
    queryKey: keys.settings,
    queryFn: fetchSettings,
    enabled: Boolean(user),
    staleTime: 30_000,
  })
  const signedIn = Boolean(user)
  useEffect(() => {
    if (!signedIn) return
    function onKeyDown(event: KeyboardEvent) {
      if (paletteListening()) return
      if (event.code !== "KeyK") return
      if (!(event.metaKey || event.ctrlKey)) return
      if (event.altKey || event.shiftKey) return
      event.preventDefault()
      requestPaletteOpen()
    }
    window.addEventListener("keydown", onKeyDown, true)
    // Bubble phase, like the palette's own listener, so the document
    // editors' `/` (which sets defaultPrevented) still wins.
    window.addEventListener("keydown", holdShortcutKey)
    return () => {
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("keydown", holdShortcutKey)
    }
  }, [signedIn])
  if (!user) return null
  return (
    <Suspense fallback={null}>
      <CommandPalette
        key={epoch}
        role={user.role}
        capabilities={settings.data?.capabilities}
        granted={user.capabilities}
        managed={user.identity?.kind === "managed"}
      />
    </Suspense>
  )
}
