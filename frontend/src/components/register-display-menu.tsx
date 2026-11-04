import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown02Icon,
  ArrowUp02Icon,
  ArrowUpDownIcon,
  LayoutTable01Icon,
  LeftToRightListBulletIcon,
  Sorting05Icon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSegment,
  DropdownMenuSegmented,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuSwitchItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useT } from "@/lib/i18n/i18n"
import {
  useRegisterLayoutChoice,
  type RegisterLayout,
} from "@/lib/register-layout"

export type SortDirection = "asc" | "desc"

/** One server sort key as the Display menu offers it. */
export type RegisterSortOption<K extends string> = {
  key: K
  label: string
  /** Order names, ascending then descending, for example A to Z, Z to A. */
  directions: readonly [string, string]
  /** The order a newly chosen key starts in. */
  initial: SortDirection
}

/** A column the viewer may hide from the Table view. */
export type RegisterColumnOption<C extends string> = { id: C; label: string }

/**
 * The register Display menu every register uses: the server sort key (a row
 * naming the current key that opens the keys beside it) and order (a
 * two-part switch), left out for a register the server cannot sort, such as
 * Devices or Stock history; a Show as switch between its Table and List, left
 * out with `layouts={false}` where the view tabs choose or there is no table;
 * and, when `columns` is given and it shows as a Table, a Columns row that
 * opens a switch for each optional column.
 */
export function RegisterDisplayMenu<K extends string, C extends string>({
  sortKey,
  direction,
  options,
  onSortChange,
  columns,
  hiddenColumns = [],
  onToggleColumn,
  layouts = true,
}: {
  /** Leave the four sort props out for a columns-only menu. */
  sortKey?: K
  direction?: SortDirection
  options?: readonly RegisterSortOption<K>[]
  onSortChange?: (key: K, direction: SortDirection) => void
  /** Optional Table columns; leave out in views without columns. */
  columns?: readonly RegisterColumnOption<C>[]
  hiddenColumns?: readonly C[]
  onToggleColumn?: (column: C, shown: boolean) => void
  layouts?: boolean
}) {
  const t = useT()
  const [layout, chooseLayout] = useRegisterLayoutChoice()
  const current = options?.length
    ? (options.find((option) => option.key === sortKey) ?? options[0])
    : undefined
  const sortable = Boolean(current && direction && onSortChange)
  const triggerLabel =
    current && direction
      ? t("toolbar.display.optionsSorted", {
          label: current.label,
          direction: current.directions[direction === "asc" ? 0 : 1],
        })
      : t("toolbar.display.options")
  const showColumns = Boolean(
    columns?.length && onToggleColumn && !(layouts && layout === "list")
  )
  // Nothing to sort, show or hide: no Display button at all.
  if (!sortable && !showColumns && !layouts) return null
  return (
    <DropdownMenu>
      {/* An icon with a tooltip, like Filters beside it (owner direction,
          30 Oct 2026); the name still says the current order. */}
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={triggerLabel}
                />
              }
            />
          }
        >
          <HugeiconsIcon icon={Sorting05Icon} aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent>{t("toolbar.display")}</TooltipContent>
      </Tooltip>
      {/* A rich menu (owner direction, 30 Oct 2026): each choice is one row
          that names its current value, and longer lists open beside it, so
          the menu stays short. Order is a two-part switch on the row. */}
      <DropdownMenuContent align="end" className="w-64">
        {sortable && current && direction && options && onSortChange ? (
          <>
            <DropdownMenuGroup>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger value={current.label}>
                  <HugeiconsIcon icon={ArrowUpDownIcon} aria-hidden="true" />
                  {t("toolbar.display.sortBy")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="min-w-44">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>
                      {t("toolbar.display.sortBy")}
                    </DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={current.key}
                      onValueChange={(next: K) => {
                        const option = options.find((item) => item.key === next)
                        if (option) onSortChange(option.key, option.initial)
                      }}
                    >
                      {options.map((option) => (
                        <DropdownMenuRadioItem
                          key={option.key}
                          value={option.key}
                        >
                          {option.label}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuGroup>
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                {t("toolbar.display.order")}
              </DropdownMenuLabel>
              <DropdownMenuSegmented
                aria-label={t("toolbar.display.order")}
                value={direction}
                onValueChange={(next: SortDirection) =>
                  onSortChange(current.key, next)
                }
              >
                <DropdownMenuSegment value="asc">
                  <HugeiconsIcon icon={ArrowUp02Icon} aria-hidden="true" />
                  {current.directions[0]}
                </DropdownMenuSegment>
                <DropdownMenuSegment value="desc">
                  <HugeiconsIcon icon={ArrowDown02Icon} aria-hidden="true" />
                  {current.directions[1]}
                </DropdownMenuSegment>
              </DropdownMenuSegmented>
            </DropdownMenuGroup>
          </>
        ) : null}
        {layouts ? (
          <>
            {sortable ? <DropdownMenuSeparator /> : null}
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                {t("toolbar.display.showAs")}
              </DropdownMenuLabel>
              <DropdownMenuSegmented
                aria-label={t("toolbar.display.showAs")}
                value={layout}
                onValueChange={(next: RegisterLayout) => chooseLayout(next)}
              >
                <DropdownMenuSegment value="table">
                  <HugeiconsIcon icon={LayoutTable01Icon} aria-hidden="true" />
                  {t("toolbar.display.table")}
                </DropdownMenuSegment>
                <DropdownMenuSegment value="list">
                  <HugeiconsIcon
                    icon={LeftToRightListBulletIcon}
                    aria-hidden="true"
                  />
                  {t("toolbar.display.list")}
                </DropdownMenuSegment>
              </DropdownMenuSegmented>
            </DropdownMenuGroup>
          </>
        ) : null}
        {showColumns && columns && onToggleColumn ? (
          <>
            {sortable || layouts ? <DropdownMenuSeparator /> : null}
            <DropdownMenuGroup>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger
                  value={t("toolbar.display.columnsShown", {
                    shown: String(
                      columns.filter(
                        (column) => !hiddenColumns.includes(column.id)
                      ).length
                    ),
                    total: String(columns.length),
                  })}
                >
                  <HugeiconsIcon icon={LayoutTable01Icon} aria-hidden="true" />
                  {t("toolbar.display.columns")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="min-w-52">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>
                      {t("toolbar.display.columns")}
                    </DropdownMenuLabel>
                    {columns.map((column) => (
                      <DropdownMenuSwitchItem
                        key={column.id}
                        checked={!hiddenColumns.includes(column.id)}
                        onCheckedChange={(checked) =>
                          onToggleColumn(column.id, checked)
                        }
                      >
                        {column.label}
                      </DropdownMenuSwitchItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
