import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from "@/components/ui/pagination"

/** Cursor navigation has no invented page count or anchor destination. */
export function RegisterPagination({
  label = "Record pages",
  canPrevious,
  canNext,
  pending = false,
  onPrevious,
  onNext,
  nextLabel = "Next",
}: {
  label?: string
  canPrevious?: boolean
  canNext: boolean
  pending?: boolean
  onPrevious?: () => void
  onNext: () => void
  nextLabel?: string
}) {
  if (!canPrevious && !canNext) return null
  return (
    <Pagination aria-label={label} aria-busy={pending} className="justify-end">
      <PaginationContent>
        {onPrevious ? (
          <PaginationItem>
            <Button
              type="button"
              variant="outline"
              disabled={!canPrevious || pending}
              onClick={onPrevious}
            >
              <HugeiconsIcon
                icon={ArrowLeft01Icon}
                data-icon="inline-start"
                className="rtl:rotate-180"
                aria-hidden="true"
              />
              Previous
            </Button>
          </PaginationItem>
        ) : null}
        <PaginationItem>
          <Button
            type="button"
            variant="outline"
            disabled={!canNext || pending}
            onClick={onNext}
          >
            {nextLabel}
            <HugeiconsIcon
              icon={ArrowRight01Icon}
              data-icon="inline-end"
              className="rtl:rotate-180"
              aria-hidden="true"
            />
          </Button>
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  )
}
