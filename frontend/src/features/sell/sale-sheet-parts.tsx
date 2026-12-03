import { Skeleton } from "@/components/ui/skeleton"

/**
 * Stands in for the empty sale while it loads: customer row, item tabs and
 * the two item fields, the shape the sale keeps once it arrives.
 */
export function SaleLoadingBody({ label }: { label: string }) {
  return (
    <div className="flex flex-col" aria-busy="true" aria-label={label}>
      <Skeleton className="h-9 w-full" />
      <div className="mt-3 flex flex-col gap-6 md:mt-4">
        <Skeleton className="h-9 w-full" />
        <div className="flex flex-col gap-4 pb-4 md:gap-6 md:pb-6">
          <div className="flex flex-col gap-4">
            <SaleLoadingField />
            <SaleLoadingField />
          </div>
          <Skeleton className="mt-2 h-9 w-full" />
        </div>
      </div>
    </div>
  )
}

function SaleLoadingField() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-4.75 w-28" />
      <Skeleton className="h-9 w-full" />
    </div>
  )
}
