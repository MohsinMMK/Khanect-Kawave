import type { WorkspaceToolbarMoreAction } from "@/components/workspace-toolbar"
import { useDocumentSettingsActionGroup } from "@/features/sales-documents/document-settings-action"
import { useNewSale } from "@/features/sell/use-new-sale"

/**
 * The Invoices title band's own More rows: New sale (Alt+N) and the
 * document settings links, with the prefetch that warms the sale and the
 * sale opener a first-use empty Invoices offers.
 */
export function useInvoiceMoreActions() {
  const { openSale, warmSale } = useNewSale()
  const settingsGroup = useDocumentSettingsActionGroup()
  const newSale: WorkspaceToolbarMoreAction = {
    label: "New sale",
    shortcut: "Alt+N",
    onSelect: () => openSale(),
  }
  const settings: WorkspaceToolbarMoreAction[] =
    settingsGroup?.actions.flatMap((action) =>
      action.link ? [{ label: action.label, render: action.link }] : []
    ) ?? []
  return { newSale, settings, warmSale, openSale }
}
