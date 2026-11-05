import { useId } from "react"

import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { Button } from "@/components/ui/button"
import {
  Pagination,
  PaginationButton,
  PaginationContent,
  PaginationEllipsis,
  PaginationFirst,
  PaginationItem,
  PaginationLast,
} from "@/components/ui/pagination"
import { useResetTableScroll } from "@/hooks/use-reset-table-scroll"
import { useT } from "@/lib/i18n/i18n"
import { formatCount } from "@/lib/money"
import { pageWindow } from "@/lib/page-window"
import { cn } from "@/lib/utils"
import {
  PAGE_SIZE_OPTIONS,
  type PageSizeChoice,
} from "@/lib/register-preferences"

export type TablePagerProps = {
  /** The page shown, from 1. */
  page: number
  /** Rows a full page holds now (the chosen size, or the rows that fit). */
  pageSize: number
  /** The viewer's choice, shown in the size select. */
  sizeChoice: PageSizeChoice
  /** Rows on screen. */
  rowCount: number
  /**
   * Rows before the first one on screen; left out, the rows are the
   * current page's. A register sets it while it shows the last page's rows
   * (a page is loading or failed), so the range names the rows you see.
   */
  offset?: number
  /** All rows; left out when the route does not say, so no "of N" shows. */
  total?: number
  /** Another page follows; used when `total` is unknown. */
  hasNext?: boolean
  /** Cursor routes cannot jump: only Previous and Next, no page numbers. */
  cursorOnly?: boolean
  onPageChange: (page: number) => void
  onSizeChange: (choice: PageSizeChoice) => void
  /** Offer Fit beside the fixed sizes (default true). */
  canFit?: boolean
  /** A page is loading: the controls wait (and keep keyboard focus). */
  pending?: boolean
  /** The page asked for could not be loaded; the rows on screen are the last good page. */
  failure?: { onRetry: () => void }
  /** Names the pager for screen readers (default "Pages"). */
  label?: string
  /**
   * Which rows are paged (the sort, filter and search); a new scope scrolls
   * the table frame back to the top, as a new page does.
   */
  scope?: string
}

/**
 * The bar under a register's table, always one row: the rows shown ("1–25 of
 * 340"), First, Previous, page numbers, Next and Last, and the rows per page
 * including Fit. A bar narrower than 768px keeps the rows shown, Previous,
 * Next and the size. A route without a total shows no "of N", no numbers and
 * no Last; a cursor route shows Previous and Next only. A control the page
 * cannot use (Next on the last page, any control while a page loads) turns
 * `aria-disabled` instead of `disabled`, so the one you pressed keeps focus;
 * a failed page puts "Try again" where the range was and holds Next. A new
 * first row or scope scrolls the table frame back to the top.
 */
export function TablePager({
  page,
  pageSize,
  sizeChoice,
  rowCount,
  offset,
  total,
  hasNext,
  cursorOnly = false,
  canFit = true,
  onPageChange,
  onSizeChange,
  pending = false,
  failure,
  label,
  scope = "",
}: TablePagerProps) {
  const t = useT()
  const sizeId = useId()
  const pages =
    total === undefined ? undefined : Math.max(1, Math.ceil(total / pageSize))
  const canPrevious = page > 1
  // After a failed page, Next would skip it; Try again or Previous instead.
  const canNext =
    !failure && (pages === undefined ? Boolean(hasNext) : page < pages)
  const first = rowCount === 0 ? 0 : (offset ?? (page - 1) * pageSize) + 1
  // Never past the total (rows of an older page beside a smaller total).
  const from = total === undefined ? first : Math.min(first, total)
  const last = from === 0 ? 0 : first + rowCount - 1
  const to = total === undefined ? last : Math.min(last, total)
  const count = format(from, to, total, t)
  const jumps = !cursorOnly
  useResetTableScroll(`${scope}:${first}`)
  /** A control the page cannot use now; it stays focusable. */
  const control = (unavailable: boolean, go: () => void) => {
    const waits = unavailable || pending
    return {
      "aria-disabled": waits || undefined,
      className: waits ? "pointer-events-none opacity-50" : undefined,
      onClick: () => {
        if (!waits) go()
      },
    }
  }
  return (
    <div data-slot="table-pager" className="@container w-full shrink-0">
      <div className="flex items-center justify-between gap-3 @3xl:gap-4">
        {failure ? (
          <div className="flex min-w-0 items-center gap-2 text-sm text-destructive">
            <p role="alert" className="min-w-0 truncate">
              {t("table.loadFailed")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              {...control(false, failure.onRetry)}
            >
              {t("table.tryAgain")}
            </Button>
          </div>
        ) : (
          <p
            role="status"
            aria-live="polite"
            className="min-w-0 truncate text-sm text-muted-foreground tabular-nums"
          >
            {count}
          </p>
        )}
        <Pagination
          aria-label={label ?? t("table.pagination")}
          aria-busy={pending}
          className="mx-0 w-auto shrink-0"
        >
          <PaginationContent>
            {jumps ? (
              <PaginationItem className="@max-3xl:hidden">
                <PaginationFirst
                  label={t("table.firstPage")}
                  {...control(!canPrevious, () => onPageChange(1))}
                />
              </PaginationItem>
            ) : null}
            <PaginationItem>
              <PaginationButton
                aria-label={t("table.previousPage")}
                {...control(!canPrevious, () => onPageChange(page - 1))}
              >
                <HugeiconsIcon
                  icon={ArrowLeft01Icon}
                  strokeWidth={2}
                  className="rtl:rotate-180"
                  aria-hidden="true"
                />
              </PaginationButton>
            </PaginationItem>
            {jumps && pages !== undefined
              ? pageWindow(page, pages).map((n, index) =>
                  n === null ? (
                    <PaginationItem
                      key={`gap-${index}`}
                      className="@max-3xl:hidden"
                    >
                      <PaginationEllipsis />
                    </PaginationItem>
                  ) : (
                    <PaginationItem key={n} className="@max-3xl:hidden">
                      <PaginationButton
                        isActive={n === page}
                        aria-label={t("table.goToPage", { page: n })}
                        {...control(false, () => onPageChange(n))}
                      >
                        {n}
                      </PaginationButton>
                    </PaginationItem>
                  )
                )
              : null}
            <PaginationItem>
              <PaginationButton
                aria-label={t("table.nextPage")}
                {...control(!canNext, () => onPageChange(page + 1))}
              >
                <HugeiconsIcon
                  icon={ArrowRight01Icon}
                  strokeWidth={2}
                  className="rtl:rotate-180"
                  aria-hidden="true"
                />
              </PaginationButton>
            </PaginationItem>
            {jumps && pages !== undefined ? (
              <PaginationItem className="@max-3xl:hidden">
                <PaginationLast
                  label={t("table.lastPage")}
                  {...control(!canNext, () => onPageChange(pages))}
                />
              </PaginationItem>
            ) : null}
          </PaginationContent>
        </Pagination>
        <div
          className={cn(
            "flex shrink-0 items-center gap-2",
            // A narrow bar gives the size's room to the reason the page failed.
            failure && "@max-3xl:hidden"
          )}
        >
          <label
            htmlFor={sizeId}
            className="text-sm whitespace-nowrap text-muted-foreground @max-3xl:sr-only"
          >
            {t("table.rowsPerPage")}
          </label>
          <div className="w-20 @3xl:w-24">
            <AppSelect
              id={sizeId}
              value={String(sizeChoice)}
              placeholder={t("table.rowsPerPage")}
              options={[
                ...(canFit ? [{ value: "fit", label: t("table.fit") }] : []),
                ...PAGE_SIZE_OPTIONS.map((size) => ({
                  value: String(size),
                  label: String(size),
                })),
              ]}
              onChange={(value) =>
                onSizeChange(value === "fit" ? "fit" : Number(value))
              }
            />
          </div>
        </div>
      </div>
    </div>
  )
}

function format(
  from: number,
  to: number,
  total: number | undefined,
  t: ReturnType<typeof useT>
): string {
  if (from === 0) return t("table.noRows")
  const digits = formatCount
  return total === undefined
    ? t("table.rangeOpen", { from: digits(from), to: digits(to) })
    : t("table.range", {
        from: digits(from),
        to: digits(to),
        total: digits(total),
      })
}
