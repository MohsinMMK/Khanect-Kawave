/** Cost and batch facts entered for one item counted above what was expected. */
export type ExtraStockCost = {
  unit_cost: string
  supplier_lot_code: string
  expiry_date: string
  supplier_id: string
}

export const EMPTY_EXTRA_STOCK_COST: ExtraStockCost = {
  unit_cost: "",
  supplier_lot_code: "",
  expiry_date: "",
  supplier_id: "",
}

/** An item counted above what was expected, named for staff. */
export type ExtraStockItem = { variantId: string; name: string }
