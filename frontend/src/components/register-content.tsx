import type { ComponentProps } from "react"

import {
  RegisterLayoutContext,
  useStoredRegisterLayout,
  type RegisterLayout,
} from "@/lib/register-layout"
import { cn } from "@/lib/utils"

/**
 * What a register shows under its view band, on every page and size: the one
 * place that sets the 16px under the band's rule. Any `RecordsTable` inside
 * follows the viewer's Table or List choice. A view that is itself a layout
 * (a Table or List tab) says which with `layout`; `tableOnly` is for figures
 * read across columns, such as a report.
 */
export function RegisterContent({
  layout,
  tableOnly = false,
  className,
  ...props
}: ComponentProps<"section"> & {
  layout?: RegisterLayout
  tableOnly?: boolean
}) {
  const stored = useStoredRegisterLayout()
  const shown = tableOnly ? "table" : (layout ?? stored)
  return (
    <RegisterLayoutContext value={shown}>
      <section
        data-register-layout={shown}
        className={cn("flex min-w-0 flex-col gap-4 pt-4", className)}
        {...props}
      />
    </RegisterLayoutContext>
  )
}
