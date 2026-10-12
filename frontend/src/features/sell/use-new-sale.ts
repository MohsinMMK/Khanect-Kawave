import { createContext, useContext } from "react"

export const NewSaleContext = createContext<{
  openSale: (replacementFor?: string) => void
  /** Opens the sale with this customer chosen; an open cart keeps its items. */
  sellTo: (customerId: string) => void
  warmSale: () => void
} | null>(null)

export function useNewSale() {
  const context = useContext(NewSaleContext)
  if (!context) throw new Error("New sale requires SaleWorkspaceProvider")
  return context
}
