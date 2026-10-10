import { useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"

import { useAuth } from "@/lib/auth"
import { fetchSettings } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { sessionRuntime } from "@/lib/session-runtime"
import { CommandPalette } from "./command-palette"

/**
 * Shell slot for the command palette, mounted inside SaleWorkspaceProvider
 * (after SettingsWorkspace) so New sale and the Settings dialog are in
 * scope. The palette stays hidden until ⌘K/Ctrl+K, its trigger, or Help
 * opens it.
 *
 * The palette is keyed by the session/business epoch: an `/auth/me` refresh
 * that adopts another business or session remounts it, so remote results,
 * pending requests and the query can never survive an authority change.
 */
export function CommandPaletteMount() {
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
  if (!user) return null
  return (
    <CommandPalette
      key={epoch}
      role={user.role}
      capabilities={settings.data?.capabilities}
      granted={user.capabilities}
    />
  )
}
