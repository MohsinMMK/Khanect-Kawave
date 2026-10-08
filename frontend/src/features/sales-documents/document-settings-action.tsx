import { Link } from "@tanstack/react-router"

import { useOpenSettingsDialog } from "@/features/settings/settings-dialog-context"
import { useAuth } from "@/lib/auth"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { isBooksRole } from "@/lib/roles"

export const DOCUMENT_SETTINGS_LABEL = "Invoice & quote settings"

/**
 * Actions-menu group that opens Settings › Invoices & quotes (defaults,
 * numbering, payment details, logo) for owners and accountants. Inside the
 * app shell it opens the dialog over the editor; elsewhere it links to
 * `/settings?section=documents`. Null for other roles.
 */
export function useDocumentSettingsActionGroup(): DocumentActionGroup | null {
  const { user } = useAuth()
  const openSettings = useOpenSettingsDialog()
  if (!user || !isBooksRole(user.role)) return null
  return {
    id: "document-settings",
    actions: [
      openSettings
        ? {
            id: "document-settings",
            label: DOCUMENT_SETTINGS_LABEL,
            onSelect: () => openSettings("documents"),
          }
        : {
            id: "document-settings",
            label: DOCUMENT_SETTINGS_LABEL,
            link: <Link to="/settings" search={{ section: "documents" }} />,
          },
    ],
  }
}
