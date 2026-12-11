/** Apart from the page, so its address can be read without loading it. */
export const TABLE_VIEWS = ["floor", "board", "list"] as const
export type TableView = (typeof TABLE_VIEWS)[number]
