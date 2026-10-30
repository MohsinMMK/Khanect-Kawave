import { Link } from "@tanstack/react-router"
import { Settings01Icon } from "@hugeicons/core-free-icons"

import { useAuth } from "@/lib/auth"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { isBooksRole } from "@/lib/roles"

const DOCUMENT_SETTINGS_LABEL = "Invoice & quote settings"

/**
 * Actions-menu group that links owners and accountants to Settings ›
 * Invoices & quotes (defaults, numbering, payment details, logo). It is
 * always a route link, never a dialog over the editor, so no settings sheet
 * stacks on the draft; the editor's leave guard still asks before leaving
 * with unsaved changes. Null for other roles.
 */
export function useDocumentSettingsActionGroup(): DocumentActionGroup | null {
  const { user } = useAuth()
  if (!user || !isBooksRole(user.role)) return null
  return {
    id: "document-settings",
    actions: [
      {
        id: "document-settings",
        label: DOCUMENT_SETTINGS_LABEL,
        icon: Settings01Icon,
        link: (
          <Link to="/settings/$section" params={{ section: "documents" }} />
        ),
      },
    ],
  }
}
