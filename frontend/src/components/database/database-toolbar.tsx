import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowUpDownIcon,
  Cancel01Icon,
  Copy01Icon,
  Delete02Icon,
  FilterIcon,
  GridViewIcon,
  KanbanIcon,
  ListTreeIcon,
  ListViewIcon,
  PinIcon,
  PinOffIcon,
  PlusSignIcon,
  Search01Icon,
  SlidersHorizontalIcon,
  StarIcon,
  TableIcon,
  UnfoldMoreIcon,
  UserGroupIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons"

import { ScanCameraButton } from "@/components/scan-camera-button"
import { Button } from "@/components/ui/button"
import {
  DatabaseBarButton,
  DatabasePill,
  DatabasePillPart,
  DatabaseSearchInput,
  DatabaseTab,
  DatabaseBar,
  DatabaseBarChoices,
  DatabaseTabList,
  DatabaseTabs,
} from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useFitLabels } from "@/hooks/use-fit-labels"
import { useFitStack } from "@/hooks/use-fit-stack"
import { VIEW_NAME_MAX_CHARS } from "@/lib/database-views"
import { useT } from "@/lib/i18n/i18n"

import { MenuNameField } from "./database-column-menu"
import { ruleColumns } from "./database-engine"
import { FilterChoices } from "./database-filter-choices"
import {
  LAYOUT_LABEL,
  columnHidden,
  columnLabel,
  filterSummary,
  fixedShape,
  viewRules,
  viewSorts,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseLayout,
  type DatabaseView,
} from "./database-model"
import { sortWords, viewChanges } from "./database-bar-model"
import { StatusTabs, type DatabaseStatusTabs } from "./database-status-tabs"
import { BarGroup, BarTip } from "./database-pills"
import { RulePill, SortPill } from "./database-rule-editor"
import { newRule, saveRule, saveSorts } from "./database-rule-model"
import { useViewPin, type DatabaseViewPin } from "./database-view-pin"
import { VIEW_LIMIT_MESSAGE, type DatabaseViews } from "./use-database-views"

/*
 * The bar above every database view, like Notion's: the saved views as
 * tabs on the start side; filter, sort, search, the view's settings and
 * New on the end side. What Filter and Sort chose sits inside them: the
 * button widens to hold each choice (each opens its own small editor) and
 * one plain Clear. A button's icon or dot shows it is in use, and its
 * tooltip names what.
 *
 * A view with `shape: "fixed"` (a report whose rows and order are its
 * meaning) keeps only what does not change that shape: no filter, sort,
 * layout, group, hidden columns, and no adding, renaming, sharing,
 * duplicating or deleting views.
 */

const LAYOUT_ICON: Record<DatabaseLayout, IconSvgElement> = {
  table: TableIcon,
  list: ListViewIcon,
  board: KanbanIcon,
  gallery: GridViewIcon,
}

const ALL_LAYOUTS: readonly DatabaseLayout[] = [
  "table",
  "list",
  "board",
  "gallery",
]

type DatabaseSearch = {
  value: string
  onChange: (value: string) => void
  /** The field's name for screen readers, such as "Search customers". */
  label: string
  placeholder?: string
  /** Offers the camera beside the search, where it finds an IMEI or serial. */
  scan?: boolean
  onScan?: (code: string) => void
}

type DatabaseToolbarProps<R> = {
  views: DatabaseViews
  columns: readonly DatabaseColumn<R>[]
  filters?: readonly DatabaseFilter[]
  groups?: readonly DatabaseGroup<R>[]
  /** The layouts this register offers; Board only when it has groups. */
  layouts?: readonly DatabaseLayout[]
  /**
   * The page nests rows (a tree or an inner area per row): Table views get
   * a Sub-items switch.
   */
  nesting?: boolean
  search: DatabaseSearch
  /** The bar's New; leave out when the viewer may not add. */
  onNew?: () => void
  newLabel?: string
  /** New shows but cannot be used (the page says why). */
  newDisabled?: boolean
  /** Page actions after New, such as a More menu. */
  actions?: ReactNode
  /** The loaded rows, for a rule's value list on a column without options. */
  rows?: readonly R[]
  /**
   * A paged register's rules or sort keys the server could not apply: they
   * narrow and order the loaded rows only, and the bar says so
   * (`useDatabaseRegisterPage().loadedOnly`).
   */
  loadedOnly?: { filters: boolean; sorts: boolean } | null
  /** The open view's pin to the sidebar (`useDatabaseRegisterPage().viewPin`). */
  pin?: DatabaseViewPin | null
  /**
   * Status tabs with counts in the view tabs' place (`DatabaseStatusTabs`);
   * the saved views move into the View settings menu.
   */
  statusTabs?: DatabaseStatusTabs
  /** The search lives in the title band (`bandSearch`): no bar search. */
  hideSearch?: boolean
}

export function DatabaseToolbar<R>({
  views,
  columns,
  filters = [],
  groups = [],
  layouts = ALL_LAYOUTS,
  nesting = false,
  search,
  onNew,
  newLabel = "New",
  newDisabled = false,
  actions,
  rows,
  loadedOnly = null,
  pin = null,
  statusTabs,
  hideSearch = false,
}: DatabaseToolbarProps<R>) {
  const view = views.active
  const fixed = fixedShape(view)
  const offered = layouts.filter(
    (layout) => layout !== "board" || groups.length > 0
  )
  const [bar, setBar] = useState<HTMLDivElement | null>(null)
  // Filter and Sort take a line of their own when their choices cannot
  // show in full beside the tabs.
  useFitStack(bar, "[data-slot=database-bar-group]")
  // Filters picked but not yet given a value show muted inside Filter.
  const [added, setAdded] = useState<{ view: string; ids: string[] }>({
    view: "",
    ids: [],
  })
  const [openFilter, setOpenFilter] = useState<string | null>(null)
  const [openRule, setOpenRule] = useState<string | null>(null)
  const pending = added.view === view.id ? added.ids : []
  const shownFilters = fixed ? [] : filters
  const chips = shownFilters.filter(
    (filter) => view.filters[filter.id]?.length || pending.includes(filter.id)
  )
  const typed = fixed ? [] : ruleColumns(columns)
  const rules = fixed ? [] : viewRules(view)
  const sorts = fixed ? [] : viewSorts(view)
  const sortable = fixed ? [] : columns.filter((column) => column.sortable)
  const unsorted = sortable.filter(
    (column) => !sorts.some((sort) => sort.column === column.id)
  )
  const filtersInUse =
    chips.filter((filter) => view.filters[filter.id]?.length).length +
    rules.length
  const sorted = sorts.length ? sortWords(views, sortable) : null
  function addRule(column: DatabaseColumn<R>) {
    const rule = newRule(column)
    saveRule(views, rule)
    setOpenRule(rule.id)
  }

  function addFilter(id: string) {
    setAdded({ view: view.id, ids: [...pending, id] })
    setOpenFilter(id)
  }

  function removeFilter(id: string) {
    views.setFilter(id, [])
    setAdded({ view: view.id, ids: pending.filter((other) => other !== id) })
    setOpenFilter(null)
  }

  function clearFilters() {
    views.update({ filters: {}, rules: [] })
    setAdded({ view: view.id, ids: [] })
    setOpenFilter(null)
    setOpenRule(null)
  }

  // What was chosen sits inside the button that chose it: filters and
  // rules in Filter, the sort in Sort, each ending with a plain Clear.
  const filterPills = [
    ...chips.map((filter) => (
      <FilterPill
        key={`filter:${filter.id}`}
        views={views}
        filter={filter}
        open={openFilter === filter.id}
        onOpenChange={(open) => setOpenFilter(open ? filter.id : null)}
        onRemove={() => removeFilter(filter.id)}
      />
    )),
    ...rules.map((rule) => (
      <RulePill
        key={`rule:${rule.id}`}
        views={views}
        rule={rule}
        columns={columns}
        rows={rows}
        open={openRule === rule.id}
        onOpenChange={(open) => setOpenRule(open ? rule.id : null)}
      />
    )),
  ]

  return (
    <div className="shrink-0 px-2 sm:px-4">
      {/*
       * One row: the view tabs take the room left over, turning to icons
       * and then scrolling, so Filter and Sort show their choices in full;
       * when even that is too little they take a line of their own.
       */}
      <DatabaseBar ref={setBar}>
        {statusTabs ? (
          <StatusTabs {...statusTabs} />
        ) : (
          <ViewTabs
            views={views}
            columns={columns}
            groups={groups}
            layouts={offered}
            nesting={nesting}
            pin={pin}
          />
        )}

        <DatabaseBarChoices>
          {shownFilters.length || typed.length ? (
            <BarGroup
              choices={filterPills}
              clearLabel="Clear filters"
              onClear={clearFilters}
            >
              <DropdownMenu>
                <BarTip
                  label={
                    filtersInUse
                      ? `Filter · ${filtersInUse} in use${loadedOnly?.filters ? " on loaded rows" : ""}`
                      : "Filter"
                  }
                  trigger={
                    <DropdownMenuTrigger
                      render={
                        <DatabaseBarButton
                          aria-label="Filter"
                          active={filtersInUse > 0}
                        />
                      }
                    />
                  }
                >
                  <HugeiconsIcon icon={FilterIcon} aria-hidden="true" />
                </BarTip>
                <DropdownMenuContent align="end" width="auto" className="w-52">
                  {shownFilters.length ? (
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Filter by</DropdownMenuLabel>
                      {shownFilters
                        .filter((filter) => !chips.includes(filter))
                        .map((filter) => (
                          <DropdownMenuItem
                            key={filter.id}
                            onClick={() => addFilter(filter.id)}
                          >
                            <HugeiconsIcon
                              icon={filter.icon}
                              aria-hidden="true"
                            />
                            {filter.label}
                          </DropdownMenuItem>
                        ))}
                      {chips.length === shownFilters.length ? (
                        <DropdownMenuItem disabled>
                          Every filter is on
                        </DropdownMenuItem>
                      ) : null}
                    </DropdownMenuGroup>
                  ) : null}
                  {shownFilters.length && typed.length ? (
                    <DropdownMenuSeparator />
                  ) : null}
                  {typed.length ? (
                    // A property rule, like Notion's: one property, an
                    // operator its type offers and a value.
                    <DropdownMenuGroup className="max-h-72 overflow-y-auto">
                      <DropdownMenuLabel>Add a rule</DropdownMenuLabel>
                      {typed.map((column) => (
                        <DropdownMenuItem
                          key={column.id}
                          onClick={() => addRule(column)}
                        >
                          <HugeiconsIcon
                            icon={column.icon}
                            aria-hidden="true"
                          />
                          {columnLabel(column, view)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuGroup>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </BarGroup>
          ) : null}

          {sortable.length ? (
            <BarGroup
              choices={
                sorted
                  ? [<SortPill key="sort" views={views} columns={sortable} />]
                  : []
              }
              clearLabel="Clear sort"
              onClear={() => saveSorts(views, [])}
            >
              <DropdownMenu>
                <BarTip
                  label={
                    sorted
                      ? `Sort · ${sorted.summary}${loadedOnly?.sorts ? " on loaded rows" : ""}`
                      : "Sort"
                  }
                  trigger={
                    <DropdownMenuTrigger
                      render={
                        <DatabaseBarButton
                          aria-label="Sort"
                          active={sorts.length > 0}
                        />
                      }
                    />
                  }
                >
                  <HugeiconsIcon icon={ArrowUpDownIcon} aria-hidden="true" />
                </BarTip>
                <DropdownMenuContent align="end" width="auto" className="w-52">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>
                      {sorts.length ? "Then sort by" : "Sort by"}
                    </DropdownMenuLabel>
                    {unsorted.map((column) => (
                      <DropdownMenuItem
                        key={column.id}
                        // Adds a key after those in use (a tie-breaker).
                        onClick={() =>
                          saveSorts(views, [
                            ...sorts,
                            { column: column.id, dir: "asc" },
                          ])
                        }
                      >
                        <HugeiconsIcon icon={column.icon} aria-hidden="true" />
                        {columnLabel(column, view)}
                      </DropdownMenuItem>
                    ))}
                    {unsorted.length ? null : (
                      <DropdownMenuItem disabled>
                        Every property is sorted
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </BarGroup>
          ) : null}
        </DatabaseBarChoices>

        {hideSearch ? null : <SearchField search={search} />}
        {!hideSearch && search.scan ? (
          <ScanCameraButton
            onScan={(code) => {
              search.onScan?.(code)
              search.onChange(code)
            }}
            button={<DatabaseBarButton />}
          />
        ) : null}
        <ViewSettingsButton
          views={views}
          columns={columns}
          groups={groups}
          layouts={offered}
          nesting={nesting}
          pin={pin}
          viewsInMenu={Boolean(statusTabs)}
        />
        {actions}
        {onNew ? (
          <Button
            type="button"
            size="xs"
            className="ms-1"
            disabled={newDisabled}
            onClick={onNew}
          >
            <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
            {newLabel}
          </Button>
        ) : null}
      </DatabaseBar>
    </div>
  )
}

/**
 * A search icon that opens into a field, like Notion's. While it holds
 * words it stays open with a × to clear them.
 */
function SearchField({ search }: { search: DatabaseSearch }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)

  if (!open && search.value === "") {
    return (
      <BarTip
        label="Search"
        trigger={
          <DatabaseBarButton
            aria-label={search.label}
            onClick={() => {
              setOpen(true)
              requestAnimationFrame(() => inputRef.current?.focus())
            }}
          />
        }
      >
        <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
      </BarTip>
    )
  }
  return (
    <DatabaseSearchInput
      ref={inputRef}
      autoFocus
      aria-label={search.label}
      placeholder={search.placeholder ?? "Type to search…"}
      value={search.value}
      onClear={() => search.onChange("")}
      // A field that opened holding a query stays open while it is
      // cleared and retyped; it folds back to the icon only on leaving.
      onFocus={() => setOpen(true)}
      onChange={(event) => search.onChange(event.target.value)}
      onBlur={() => setOpen(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          // Clears and closes the search only; an open side peek stays.
          event.preventDefault()
          event.stopPropagation()
          search.onChange("")
          setOpen(false)
        } else if (event.key === "Enter") {
          // A scanner ends with Enter; its next code replaces this one.
          event.currentTarget.select()
        }
      }}
    />
  )
}

/** One filter's options as menu rows, then Clear filter. */
function FilterMenu({
  views,
  filter,
  onRemove,
}: {
  views: DatabaseViews
  filter: DatabaseFilter
  onRemove: () => void
}) {
  return (
    <>
      <FilterChoices views={views} filter={filter} />
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={onRemove}>
        <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
        Clear filter
      </DropdownMenuItem>
    </>
  )
}

/**
 * One filter as a pill, "Balance: Overdue, Owes": its words open its
 * choices, × deletes it. Dashed until something is chosen.
 */
function FilterPill({
  views,
  filter,
  open,
  onOpenChange,
  onRemove,
}: {
  views: DatabaseViews
  filter: DatabaseFilter
  open: boolean
  onOpenChange: (open: boolean) => void
  onRemove: () => void
}) {
  const chosen = views.active.filters[filter.id] ?? []
  const summary = filterSummary(filter, chosen)
  return (
    <DatabasePill on={chosen.length > 0}>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger render={<DatabasePillPart />}>
          <HugeiconsIcon icon={filter.icon} aria-hidden="true" />
          <span className="truncate">
            {filter.label}
            {summary ? <span className="font-medium">: {summary}</span> : null}
          </span>
          <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" width="auto" className="w-60">
          <FilterMenu views={views} filter={filter} onRemove={onRemove} />
        </DropdownMenuContent>
      </DropdownMenu>
    </DatabasePill>
  )
}

type ViewMenuProps<R> = {
  views: DatabaseViews
  columns: readonly DatabaseColumn<R>[]
  groups: readonly DatabaseGroup<R>[]
  layouts: readonly DatabaseLayout[]
  nesting: boolean
  pin: DatabaseViewPin | null
  /** The saved views are listed in the menu at every width (status tabs). */
  viewsInMenu?: boolean
}

/** A tab's full name, with what sets the view apart. */
function viewTitle(view: DatabaseView, index: number) {
  if (view.shared) return `${view.name} (shared with the shop)`
  return index === 0 ? `${view.name} (default view)` : view.name
}

/** The view tabs and the "+" that adds one. */
function ViewTabs<R>(props: ViewMenuProps<R>) {
  const { views, layouts } = props
  const [menuOpen, setMenuOpen] = useState(false)
  const [tabs, setTabs] = useState<HTMLDivElement | null>(null)
  const others = views.views.length > 1
  // Too little room: the other tabs show their icons alone, then scroll.
  // Only the tabs are measured: "+" keeps its own place.
  useFitLabels(tabs)
  // The open tab stays in sight when the row scrolls.
  const activeId = views.active.id
  useLayoutEffect(() => {
    tabs
      ?.querySelector<HTMLElement>("[aria-current=page]")
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
  }, [tabs, activeId])
  return (
    <DatabaseTabs>
      <DatabaseTabList ref={setTabs}>
        {views.views.map((view, index) =>
          view.id === views.active.id ? (
            <DropdownMenu
              key={view.id}
              open={menuOpen}
              onOpenChange={setMenuOpen}
            >
              <DropdownMenuTrigger
                render={
                  <DatabaseTab
                    active
                    icon={LAYOUT_ICON[view.layout]}
                    label={view.name}
                    mark={view.shared ? UserGroupIcon : undefined}
                    caret={others}
                    aria-current="page"
                    title={viewTitle(view, index)}
                  />
                }
              />
              {menuOpen ? (
                <ViewMenuContent
                  {...props}
                  align="start"
                  onClose={() => setMenuOpen(false)}
                />
              ) : null}
            </DropdownMenu>
          ) : (
            <DatabaseTab
              key={view.id}
              icon={LAYOUT_ICON[view.layout]}
              label={view.name}
              mark={view.shared ? UserGroupIcon : undefined}
              title={viewTitle(view, index)}
              onClick={() => views.select(view.id)}
            />
          )
        )}
      </DatabaseTabList>

      {fixedShape(views.active) ? null : (
        <DropdownMenu>
          <BarTip
            label="Add a view"
            trigger={
              <DropdownMenuTrigger
                render={
                  <DatabaseBarButton
                    aria-label="Add a view"
                    className="ms-0.5"
                  />
                }
              />
            }
          >
            <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
          </BarTip>
          <DropdownMenuContent align="start" width="auto" className="w-44">
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                {views.canAddView ? "Add a view" : VIEW_LIMIT_MESSAGE}
              </DropdownMenuLabel>
              {layouts.map((layout) => (
                <DropdownMenuItem
                  key={layout}
                  disabled={!views.canAddView}
                  onClick={() => views.addView(layout)}
                >
                  <HugeiconsIcon
                    icon={LAYOUT_ICON[layout]}
                    aria-hidden="true"
                  />
                  {LAYOUT_LABEL[layout]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </DatabaseTabs>
  )
}

/** The settings button beside search: the open view's menu. */
function ViewSettingsButton<R>(props: ViewMenuProps<R>) {
  const [open, setOpen] = useState(false)
  const changes = viewChanges(props.views, props.columns, props.nesting)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <BarTip
        label={
          changes.length
            ? `View settings · ${changes.join(", ")}`
            : "View settings"
        }
        trigger={
          <DropdownMenuTrigger
            render={
              <DatabaseBarButton
                aria-label="View settings"
                mark={changes.length > 0}
              />
            }
          />
        }
      >
        <HugeiconsIcon icon={SlidersHorizontalIcon} aria-hidden="true" />
      </BarTip>
      {open ? (
        <ViewMenuContent
          {...props}
          align="end"
          onClose={() => setOpen(false)}
        />
      ) : null}
    </DropdownMenu>
  )
}

/** The open view's menu: name, views (phones), layout, properties, group. */
function ViewMenuContent<R>({
  views,
  columns,
  groups,
  layouts,
  nesting,
  pin,
  viewsInMenu = false,
  align,
  onClose,
}: ViewMenuProps<R> & { align: "start" | "end"; onClose: () => void }) {
  const view = views.active
  const viewPin = useViewPin(pin)
  const t = useT()
  // A fixed-shape view keeps its name, layout, columns and grouping.
  const fixed = fixedShape(view)
  const isDefault = views.views[0]?.id === view.id
  const board = view.layout === "board"
  const properties = columns.filter((column) => !column.title)
  const groupLabel =
    groups.find((group) => group.id === view.group)?.label ?? "None"

  return (
    <DropdownMenuContent align={align} width="auto" className="w-64">
      {fixed ? (
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <bdi>{view.name}</bdi>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
      ) : views.locked ? (
        // A view shared with the shop: its name is not this person's to change.
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <bdi>{view.name}</bdi>: shared with the shop. Changes you make here
            are not kept.
          </DropdownMenuLabel>
        </DropdownMenuGroup>
      ) : (
        <MenuNameField
          key={view.id}
          icon={LAYOUT_ICON[view.layout]}
          defaultValue={view.name}
          label="View name"
          maxLength={VIEW_NAME_MAX_CHARS}
          onSave={views.rename}
          onDone={onClose}
        />
      )}
      <DropdownMenuSeparator />

      {/* A phone shows only the open tab: its other views are here. */}
      {views.views.length > 1 ? (
        <>
          <DropdownMenuGroup className={viewsInMenu ? undefined : "sm:hidden"}>
            <DropdownMenuLabel>Views</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={view.id}
              onValueChange={(id: string) => views.select(id)}
            >
              {views.views.map((other) => (
                <DropdownMenuRadioItem key={other.id} value={other.id}>
                  <HugeiconsIcon
                    icon={LAYOUT_ICON[other.layout]}
                    aria-hidden="true"
                  />
                  <span className="truncate">{other.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          <DropdownMenuSeparator
            className={viewsInMenu ? undefined : "sm:hidden"}
          />
        </>
      ) : null}

      {fixed ? null : (
        <>
          <DropdownMenuGroup>
            <DropdownMenuLabel>Layout</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={view.layout}
              onValueChange={(layout: DatabaseLayout) =>
                views.update({
                  layout,
                  // A board needs columns: it starts grouped.
                  group:
                    layout === "board" && !view.group
                      ? (groups[0]?.id ?? null)
                      : view.group,
                })
              }
            >
              {layouts.map((layout) => (
                <DropdownMenuRadioItem key={layout} value={layout}>
                  <HugeiconsIcon
                    icon={LAYOUT_ICON[layout]}
                    aria-hidden="true"
                  />
                  {LAYOUT_LABEL[layout]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
        </>
      )}

      <DropdownMenuGroup>
        {fixed ? null : (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <HugeiconsIcon icon={ViewIcon} aria-hidden="true" />
              Properties
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel>
                  {view.layout === "table"
                    ? "Columns in this table"
                    : view.layout === "list"
                      ? "Shown on each row"
                      : "Shown on each card"}
                </DropdownMenuLabel>
                {properties.map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column.id}
                    closeOnClick={false}
                    checked={!columnHidden(column, view)}
                    // A locked column always shows (DatabaseColumn.locked).
                    disabled={column.locked}
                    onCheckedChange={() => views.toggleHidden(column.id)}
                  >
                    <HugeiconsIcon icon={column.icon} aria-hidden="true" />
                    {columnLabel(column, view)}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        {nesting && view.layout === "table" ? (
          // Off shows every row flat, with no fold buttons.
          <DropdownMenuCheckboxItem
            closeOnClick={false}
            checked={view.subItems !== false}
            onCheckedChange={(on: boolean) => views.update({ subItems: on })}
          >
            <HugeiconsIcon icon={ListTreeIcon} aria-hidden="true" />
            Sub-items
          </DropdownMenuCheckboxItem>
        ) : null}
        {groups.length && !fixed ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger value={groupLabel}>
              <HugeiconsIcon icon={UnfoldMoreIcon} aria-hidden="true" />
              {board ? "Columns" : "Group"}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">
              <DropdownMenuGroup>
                <DropdownMenuLabel>
                  {board ? "Board columns by" : "Group by"}
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={view.group ?? "none"}
                  onValueChange={(value: string) =>
                    views.update({
                      group: value === "none" ? null : value,
                      collapsed: [],
                    })
                  }
                >
                  {board ? null : (
                    <DropdownMenuRadioItem value="none">
                      None
                    </DropdownMenuRadioItem>
                  )}
                  {groups.map((group) => (
                    <DropdownMenuRadioItem key={group.id} value={group.id}>
                      <HugeiconsIcon icon={group.icon} aria-hidden="true" />
                      {group.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        {view.shared || fixed ? null : (
          <DropdownMenuItem disabled={isDefault} onClick={views.setDefault}>
            <HugeiconsIcon icon={StarIcon} aria-hidden="true" />
            {isDefault ? "Default view" : "Set as default view"}
          </DropdownMenuItem>
        )}
        {viewPin.available ? (
          // Pinned to the sidebar's Pinned group; a full list says so.
          <DropdownMenuItem onClick={viewPin.toggle}>
            <HugeiconsIcon
              icon={viewPin.pinned ? PinOffIcon : PinIcon}
              aria-hidden="true"
            />
            {t(viewPin.pinned ? "shell.viewUnpin" : "shell.viewPin")}
          </DropdownMenuItem>
        ) : null}
        {views.canShare && !fixed ? (
          <DropdownMenuItem
            disabled={view.shared ? !views.canAddView : !views.canShareMore}
            onClick={() => views.setShared(!view.shared)}
          >
            <HugeiconsIcon icon={UserGroupIcon} aria-hidden="true" />
            {view.shared ? "Stop sharing" : "Share with shop"}
          </DropdownMenuItem>
        ) : null}
        {fixed ? null : (
          <DropdownMenuItem
            disabled={!views.canAddView}
            onClick={views.duplicate}
          >
            <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
            {views.locked ? "Copy to my views" : "Duplicate view"}
          </DropdownMenuItem>
        )}
        {views.locked || fixed ? null : (
          <DropdownMenuItem
            variant="destructive"
            disabled={views.views.length < 2}
            onClick={views.remove}
          >
            <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
            Delete view
          </DropdownMenuItem>
        )}
      </DropdownMenuGroup>
    </DropdownMenuContent>
  )
}
