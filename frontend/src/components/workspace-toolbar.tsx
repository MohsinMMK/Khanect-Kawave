import {
  cloneElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type FocusEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react"
import {
  Cancel01Icon,
  FilterHorizontalIcon,
  MoreHorizontalIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { cn } from "cn"

import { HEADER_BAND_TITLE } from "@/components/header-band"
import { SearchField } from "@/components/search-field"
import {
  REGISTER_RULE,
  WorkspaceHeader,
  WorkspaceTitle,
} from "@/components/workspace-heading"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer"
import { FieldGroup } from "@/components/ui/field"
import { Kbd } from "@/components/ui/kbd"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { OPEN_OVERLAY } from "@/components/settings-search-shortcut"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { AskAgentButton } from "@/features/agents/ask-agent-button"
import { useElementWidth } from "@/hooks/use-element-width"
import { useFitLabels } from "@/hooks/use-fit-labels"
import { useIsMobile } from "@/hooks/use-mobile"
import { useT } from "@/lib/i18n/i18n"

/**
 * Below this header width the title, view switch and actions cannot share
 * one line (owner decision, 13 Oct 2026: one row on desktop and tablet, two
 * rows on phones and in narrow panes).
 */
const WORKSPACE_TOOLBAR_ONE_LINE_MIN_WIDTH = 704
/** From this header width the Filters label and the full search hint fit. */
const WORKSPACE_TOOLBAR_ROOMY_MIN_WIDTH = 880
/**
 * Below this a title band (an agent beside the page) borrows two phone
 * habits: the primary action's short label, and `metaOnPhone` on its own line.
 */
const WORKSPACE_TOOLBAR_ROOMY_BAND_MIN_WIDTH = 640
/**
 * Below this (a small tablet, its sidebar open) the fullest bands cannot hold
 * their buttons and Ask on one line, so the band may grow a second one.
 */
const WORKSPACE_TOOLBAR_BAND_MIN_WIDTH = 540
const SMALL_TABLET_BAND_CLASS =
  "md:has-data-[slot=ask-agent-button]:h-auto md:has-data-[slot=ask-agent-button]:min-h-(--header-band) md:has-data-[slot=ask-agent-button]:flex-wrap md:has-data-[slot=ask-agent-button]:justify-start md:has-data-[slot=ask-agent-button]:gap-y-1.5 md:has-data-[slot=ask-agent-button]:py-1.5"

type WorkspaceToolbarSearch = {
  value: string
  onValueChange: (value: string) => void
  /** Clears the query; defaults to `onValueChange("")`. */
  onClear?: () => void
  /** Accessible name of the field and of the phone search button, e.g. "Search invoices". */
  label: string
  /** Placeholder when there is room; the phone field always shows it. */
  placeholder: string
  /** Placeholder for a tight one-line header; defaults to "Search". */
  shortPlaceholder?: string
  id?: string
  inputRef?: RefObject<HTMLInputElement | null>
  /** `"search"` for a native search field (role searchbox); defaults to a text field. */
  type?: "search"
  /** Accessible name of the clear button; defaults to "Clear search". */
  clearLabel?: string
  /** The field cannot be used yet, e.g. while its options load. */
  disabled?: boolean
}

type WorkspaceToolbarFilters = {
  /** Number of filters applied: the count badge and the Filters button's name. */
  appliedCount: number
  /**
   * The Filters popover's filters: `FilterChoice`, `FilterChecks`,
   * `FilterDateRange` or a `FilterSection` around other fields
   * (components/filter-fields.tsx).
   */
  children: ReactNode
  /** Clears every filter in the popover; the button shows while any applies. */
  onClear?: () => void
  /** Controls the popover, e.g. to close it after the page's own Apply. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export type WorkspaceToolbarChip = {
  key: string
  /** The filter's name, shown muted before the value, e.g. "Brand". */
  kind: string
  /** The applied value, e.g. "Apple". */
  label: string
  /** Accessible clear action, e.g. "Clear brand filter"; the chip is named `${clearLabel}: ${label}`. */
  clearLabel: string
  onClear: () => void
}

export type WorkspaceToolbarMoreAction = {
  label: string
  onSelect?: () => void
  /** Route actions stay links: `<Link to="…" />`. */
  render?: ReactElement
  /** Real shortcut shown as a `Kbd` at the end of the row, e.g. "Alt+N". */
  shortcut?: string
  disabled?: boolean
  variant?: "default" | "destructive"
  /** Icon before the label, e.g. the arrow of Download. */
  icon?: IconSvgElement
  /**
   * Choices that open beside the row on hover or focus (Download: CSV, Excel,
   * PDF). A row with a submenu has no `onSelect` of its own.
   */
  submenu?: readonly WorkspaceToolbarMoreSubAction[]
}

export type WorkspaceToolbarMoreSubAction = {
  label: string
  onSelect: () => void
  disabled?: boolean
}

export type WorkspaceToolbarPrimaryAction = {
  /** Full label from the tablet breakpoint; also the accessible name. */
  label: string
  /** Shorter label on phones, e.g. "New" for "New invoice"; defaults to `label`. */
  shortLabel?: string
  /** Spoken name when it needs more context than the label, e.g. "New sale for Maya Stores". */
  accessibleLabel?: string
  onClick?: () => void
  /** Route actions stay links: `<Link to="…" />`, styled as the primary button. */
  render?: ReactElement<{ className?: string }>
  /** Button actions only: unavailable; pair with `describedBy` to say why. */
  disabled?: boolean
  /**
   * The action is running or its state is being checked: shows a spinner and
   * marks the action busy. A button action also stays unavailable.
   */
  pending?: boolean
  /** Id of the visible text that explains a disabled action. */
  describedBy?: string
  /** Button actions only: the button, so a page can return focus to it after a sheet. */
  ref?: Ref<HTMLButtonElement>
}

export type WorkspaceToolbarProps = Omit<
  ComponentProps<typeof WorkspaceHeader>,
  "title" | "children" | "rule" | "band"
> & {
  title: ReactNode
  /**
   * A shorter title shown on phones when `title` would be cut off there,
   * e.g. "Orders" for "Purchase orders". The heading keeps `title` as its
   * accessible name.
   */
  phoneTitle?: string
  /** The workspace's navigation icon, shown before the title (Invoices). */
  titleIcon?: IconSvgElement
  /** Extra `WorkspaceTitle` props, e.g. `compact` and `wrapOnPhone` for record numbers. */
  titleProps?: Omit<ComponentProps<typeof WorkspaceTitle>, "children">
  /** Muted line under the title, from the tablet breakpoint (record pages). */
  description?: ReactNode
  /**
   * Replaces the phone sidebar trigger and shows on every width: the Back
   * link of a record, detail or editor page. `false` drops the trigger on a
   * page outside the app sidebar (Console).
   */
  leading?: ReactNode
  /**
   * Lower-weight facts after the title on one-line headers (a date, a
   * status). The compact layout drops them unless `metaOnPhone` is set.
   */
  meta?: ReactNode
  /**
   * Keep `meta` (a status, autosave) on its own line under the compact header,
   * and under a title band too narrow to hold it beside the title.
   */
  metaOnPhone?: boolean
  /**
   * The page's view switch: a `TabsList variant="toolbar"` inside the page's
   * `Tabs` root. One line: after the title; compact: first on the second row.
   */
  view?: ReactNode
  /**
   * A register with many views (Invoices): from the tablet breakpoint the
   * header keeps the title, More and the primary action, and the view switch
   * takes its own row with search, Filters and `actions` at its end. More
   * sits beside the title, apart from the primary action. Phones keep the
   * compact layout but move `actions` to the second row after Filters, so
   * the title keeps its width.
   */
  viewRow?: boolean
  /**
   * The register's title band without a view row, for every page that has
   * no views (Home, Settings, editors, Console pages; owner direction, 30 Oct
   * 2026): the same header band and full-width rule, More beside the title,
   * then Filters, the actions and the primary action at the end. No
   * `description`: the band holds one line.
   */
  titleBand?: boolean
  search?: WorkspaceToolbarSearch
  /**
   * A `titleBand` register's search as an open field at the band's end,
   * with ⌘F (Ctrl F off Apple) and `/` to reach it (owner decision, 12 Dec
   * 2026: Invoices and Quotes). Phones keep the compact search button.
   * Off unless given, so other title bands do not change.
   */
  bandSearch?: WorkspaceToolbarSearch
  filters?: WorkspaceToolbarFilters
  /** Applied scope as removable chips under the toolbar; the phone search chip is added here. */
  chips?: readonly WorkspaceToolbarChip[]
  /** Extra controls before More, e.g. a status popover trigger. Keep to one. */
  actions?: ReactNode
  /** Secondary actions behind the labelled three-dot More menu. */
  moreActions?: readonly WorkspaceToolbarMoreAction[]
  /** Accessible name of the More button; defaults to "More". */
  moreLabel?: string
  /** Hover or focus on More, so its targets can be warmed before they open. */
  onMorePrefetch?: () => void
  /** The page's one direct primary action. */
  primaryAction?: WorkspaceToolbarPrimaryAction | null
  /** `false` drops the Ask button on phones, for a page that offers Ask in More (Sell). */
  askOnPhone?: boolean
}

/**
 * The rows of a More menu: links, buttons, and rows that open a submenu
 * (Download: CSV, Excel, PDF) on hover or focus. Also used by menus outside
 * the toolbar, such as a record sheet's.
 */
export function MoreActionItems({
  actions,
}: {
  actions: readonly WorkspaceToolbarMoreAction[]
}) {
  return (
    <>
      {actions.map((action) =>
        action.submenu ? (
          <DropdownMenuSub key={action.label}>
            <DropdownMenuSubTrigger disabled={action.disabled}>
              {action.icon ? (
                <HugeiconsIcon icon={action.icon} aria-hidden="true" />
              ) : null}
              {action.label}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuGroup>
                {action.submenu.map((choice) => (
                  <DropdownMenuItem
                    key={choice.label}
                    disabled={choice.disabled}
                    onClick={choice.onSelect}
                  >
                    {choice.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : (
          <DropdownMenuItem
            key={action.label}
            render={action.render}
            disabled={action.disabled}
            variant={action.variant}
            onClick={action.onSelect}
          >
            {action.icon ? (
              <HugeiconsIcon icon={action.icon} aria-hidden="true" />
            ) : null}
            {action.label}
            {action.shortcut ? (
              <Kbd className="ms-auto">{action.shortcut}</Kbd>
            ) : null}
          </DropdownMenuItem>
        )
      )}
    </>
  )
}

/**
 * The tablet and desktop header search (owner direction, 30 Oct 2026): a
 * search icon with a tooltip until it is clicked or `/` is pressed, then the
 * field grows out of it at the moderate step and takes the typing. An empty
 * field folds back to the icon when it loses focus or on Escape; a field with
 * a query stays open so the query is always in view.
 */
function ToolbarSearch({
  search,
  onClear,
  placeholder,
  className,
}: {
  search: WorkspaceToolbarSearch
  onClear?: () => void
  placeholder: string
  /** The open field's width, e.g. `w-56`. */
  className: string
}) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const fallbackInputRef = useRef<HTMLInputElement>(null)
  const inputRef = search.inputRef ?? fallbackInputRef
  const triggerRef = useRef<HTMLButtonElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  // Focus follows the user's own open or close, never a re-render.
  const focusAfter = useRef<"input" | "trigger" | null>(null)
  const open = expanded || search.value.length > 0

  useEffect(() => {
    if (focusAfter.current === "input" && open) {
      inputRef.current?.focus({ preventScroll: true })
    } else if (focusAfter.current === "trigger" && !open) {
      triggerRef.current?.focus({ preventScroll: true })
    }
    focusAfter.current = null
  }, [open, inputRef])

  function fold(returnFocus: boolean) {
    focusAfter.current = returnFocus ? "trigger" : null
    setExpanded(false)
  }

  return (
    <div
      ref={wrapperRef}
      data-slot="toolbar-search"
      data-state={open ? "open" : "closed"}
      // The view row's label fitting would otherwise end the growth at once.
      data-fit-motion
      className={cn(
        // Width and minimum move together, so the field grows smoothly
        // from the icon instead of jumping to its minimum first. It opens at
        // the moderate step and folds back quicker (DESIGN.md Motion).
        "flex shrink justify-end transition-all",
        open
          ? cn(
              className,
              "min-w-28 duration-(--duration-moderate) ease-(--ease-enter) in-data-[labels=icons]:min-w-20"
            )
          : "w-9 min-w-9 shrink-0 duration-(--duration-quick) ease-(--ease-exit) in-data-[slot=workspace-toolbar-row]:w-8 in-data-[slot=workspace-toolbar-row]:min-w-8"
      )}
    >
      {open ? (
        <SearchField
          id={search.id}
          aria-label={search.label}
          className="w-full min-w-0"
          inputRef={inputRef}
          value={search.value}
          onValueChange={search.onValueChange}
          onClear={onClear}
          clearLabel={search.clearLabel}
          type={search.type}
          disabled={search.disabled}
          placeholder={placeholder}
          shortcut="/"
          // Once the user is in the field it stays open until they leave it
          // empty, so clearing a query does not drop the focus.
          onFocus={() => setExpanded(true)}
          onBlur={(event) => {
            if (search.value.trim()) return
            if (
              wrapperRef.current?.contains(event.relatedTarget as Node | null)
            )
              return
            fold(false)
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            event.preventDefault()
            if (search.value) {
              ;(onClear ?? (() => search.onValueChange("")))()
              return
            }
            fold(true)
          }}
        />
      ) : (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                ref={triggerRef}
                type="button"
                variant="outline"
                size="icon"
                aria-label={search.label}
                aria-keyshortcuts="/"
                disabled={search.disabled}
                onClick={() => {
                  focusAfter.current = "input"
                  setExpanded(true)
                }}
              />
            }
          >
            <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent>
            {t("toolbar.search")}
            <Kbd>/</Kbd>
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}

/** Apple keyboards name the command key; others use Ctrl. */
function appleKeyboard() {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform)
  )
}

/**
 * The title band's open search field (`bandSearch`). ⌘F (Ctrl F) focuses
 * it while it is on screen, in place of the browser's find; `/` reaches it
 * through the command palette like every page search. Escape clears it.
 */
function BandSearch({ search }: { search: WorkspaceToolbarSearch }) {
  const fallbackRef = useRef<HTMLInputElement>(null)
  const inputRef = search.inputRef ?? fallbackRef
  const apple = appleKeyboard()
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return
      if (!(apple ? event.metaKey : event.ctrlKey)) return
      if (event.key.toLowerCase() !== "f") return
      // An open dialog, sheet or menu keeps its own keys (and the browser's find).
      if (document.querySelector(OPEN_OVERLAY)) return
      const input = inputRef.current
      if (!input || input.disabled) return
      event.preventDefault()
      input.focus()
      input.select()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [apple, inputRef])
  return (
    <div data-slot="band-search" className="flex w-72 min-w-40 shrink">
      <SearchField
        id={search.id}
        aria-label={search.label}
        className="w-full min-w-0"
        inputRef={inputRef}
        value={search.value}
        onValueChange={search.onValueChange}
        onClear={search.onClear}
        clearLabel={search.clearLabel}
        type={search.type}
        disabled={search.disabled}
        placeholder={search.placeholder}
        shortcut={apple ? "⌘F" : "Ctrl F"}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !search.value) return
          event.preventDefault()
          ;(search.onClear ?? (() => search.onValueChange("")))()
        }}
      />
    </div>
  )
}

/**
 * The shared page header for every workspace, Settings included (owner
 * direction, 18 Oct 2026), generalised from Catalog. One line when the header
 * is at least 704px wide on a tablet or desktop: title, view switch, search,
 * Filters, More and the primary action. Compact (phones and narrower panes):
 * the header holds the sidebar trigger or Back link, the title, a search
 * button that opens the field over the title, More and the primary action;
 * the view switch and Filters share a second row (omitted when neither
 * exists). Applied filters, and the phone query, show as removable chips
 * under either layout. Ask (an agent) ends the header on every layout, when
 * the shell offers one.
 */
export function WorkspaceToolbar({
  title,
  phoneTitle,
  titleIcon,
  titleProps,
  description,
  leading,
  meta,
  metaOnPhone = false,
  view,
  viewRow = false,
  titleBand = false,
  search: searchProp,
  bandSearch,
  filters,
  chips = [],
  actions,
  moreActions = [],
  moreLabel,
  onMorePrefetch,
  primaryAction,
  askOnPhone = true,
  className,
  ...headerProps
}: WorkspaceToolbarProps) {
  const t = useT()
  const [header, setHeader] = useState<HTMLElement | null>(null)
  const width = useElementWidth(header)
  const [viewRowElement, setViewRowElement] = useState<HTMLDivElement | null>(
    null
  )
  useFitLabels(viewRowElement)
  const phone = useIsMobile()
  // Widths a page's own content turned out to need: a wide view switch or
  // long labels can overflow above the fixed breakpoints, so the header
  // first drops the labels, then takes two rows, instead of spilling over.
  const [searchOpen, setSearchOpen] = useState(false)
  const [contentNeeds, setContentNeeds] = useState({ roomy: 0, oneLine: 0 })
  // A new width retries the wider layouts, so needs recorded for content that
  // has since shrunk (a long save state, a language switch) do not stick.
  // An open phone search keeps them, so a trial pass cannot close it.
  const [needsWidth, setNeedsWidth] = useState(width)
  if (needsWidth !== width) {
    setNeedsWidth(width)
    if (!searchOpen) setContentNeeds({ roomy: 0, oneLine: 0 })
  }
  const tabsRow = viewRow && Boolean(view) && !phone
  const band = tabsRow || (titleBand && !phone)
  const narrowBand =
    band && width !== null && width < WORKSPACE_TOOLBAR_ROOMY_BAND_MIN_WIDTH
  // The band's own search field; a phone (no band) takes it as its search.
  const bandField = band && !tabsRow ? bandSearch : undefined
  const search = searchProp ?? (bandField ? undefined : bandSearch)
  const oneLine =
    !band &&
    !phone &&
    (width === null ||
      width >=
        Math.max(WORKSPACE_TOOLBAR_ONE_LINE_MIN_WIDTH, contentNeeds.oneLine))
  const roomy =
    oneLine &&
    (width === null ||
      width >= Math.max(WORKSPACE_TOOLBAR_ROOMY_MIN_WIDTH, contentNeeds.roomy))

  // Runs after every render: content (labels, a loaded count) can change
  // without the header's width changing.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- measures layout after every render on purpose; the update below is guarded so it settles
  useLayoutEffect(() => {
    if (!header || !oneLine) return
    const needed = header.scrollWidth
    if (needed <= header.clientWidth + 1) return
    const key = roomy ? "roomy" : "oneLine"
    // oxlint-disable-next-line react/set-state-in-effect -- the overflow is only known after layout; it only grows, so it cannot loop
    setContentNeeds((current) =>
      current[key] >= needed ? current : { ...current, [key]: needed }
    )
  })

  // A phone search left open must not reopen (and take focus) after the
  // header widens to one line and narrows again.
  if ((oneLine || band) && searchOpen) setSearchOpen(false)
  const fallbackInputRef = useRef<HTMLInputElement>(null)
  const searchInputRef = search?.inputRef ?? fallbackInputRef
  const searchTriggerRef = useRef<HTMLButtonElement>(null)
  const searchRowRef = useRef<HTMLDivElement>(null)
  const returnFocusToTrigger = useRef(false)
  const compactSearchOpen = Boolean(search) && searchOpen && !oneLine && !band

  useEffect(() => {
    if (compactSearchOpen) {
      searchInputRef.current?.focus({ preventScroll: true })
    } else if (returnFocusToTrigger.current) {
      returnFocusToTrigger.current = false
      searchTriggerRef.current?.focus({ preventScroll: true })
    }
  }, [compactSearchOpen, searchInputRef])

  function closeSearch(returnFocus: boolean) {
    returnFocusToTrigger.current = returnFocus
    setSearchOpen(false)
  }

  function closeEmptySearchOnBlur(event: FocusEvent<HTMLInputElement>) {
    if (search?.value.trim()) return
    if (searchRowRef.current?.contains(event.relatedTarget as Node | null))
      return
    closeSearch(false)
  }

  const appliedSearch = search?.value.trim() ?? ""
  const clearSearch = search
    ? (search.onClear ?? (() => search.onValueChange("")))
    : undefined
  const appliedFilterCount = filters?.appliedCount ?? 0

  // On one line, workspace names keep their width while record titles
  // (compact) shrink and wrap, so the actions are never covered.
  // A many-view register keeps More beside its title, so the title, its
  // icon and More form one group that the header lays out as a unit.
  const moreBesideTitle = viewRow || titleBand
  const titleNode = (
    <WorkspaceTitle
      {...titleProps}
      className={cn(
        oneLine || band
          ? titleProps?.compact
            ? // The band holds one line, so a long title there truncates.
              cn("min-w-0", band && "md:text-nowrap md:whitespace-nowrap")
            : "shrink-0 whitespace-nowrap"
          : titleProps?.wrapOnPhone
            ? "min-w-0 flex-1"
            : moreBesideTitle
              ? "min-w-0 truncate text-nowrap"
              : "min-w-0 flex-1 truncate text-nowrap",
        // One size for every page, record titles included.
        moreBesideTitle && HEADER_BAND_TITLE,
        titleProps?.className
      )}
    >
      {phone && phoneTitle ? (
        <>
          <span aria-hidden="true">{phoneTitle}</span>
          <span className="sr-only">{title}</span>
        </>
      ) : (
        title
      )}
    </WorkspaceTitle>
  )
  const titleBlock = description ? (
    <div className={oneLine ? "min-w-0 shrink" : "min-w-0 flex-1"}>
      {titleNode}
      <p className="mt-2 hidden text-sm text-muted-foreground md:block">
        {description}
      </p>
    </div>
  ) : (
    titleNode
  )

  // Phones leave the icon out so the title keeps its width.
  const titleIconNode = titleIcon ? (
    <HugeiconsIcon
      icon={titleIcon}
      aria-hidden="true"
      data-slot="workspace-title-icon"
      className="size-4 shrink-0 text-muted-foreground max-md:hidden"
    />
  ) : null

  const metaBelow = metaOnPhone && (!band || narrowBand)
  const metaLine =
    meta && metaBelow ? (
      <div
        data-slot="workspace-toolbar-meta"
        className="mb-2 flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted-foreground"
      >
        {meta}
      </div>
    ) : null

  const viewNode = view ? (
    <div
      data-slot="workspace-toolbar-view"
      className={
        oneLine ? "flex shrink-0" : "flex min-w-0 flex-1 *:w-full *:min-w-0"
      }
    >
      {view}
    </div>
  ) : null

  // Filters is an icon with a tooltip on every layout (owner direction, 30
  // Oct 2026); the count badge says how many apply.
  const filtersLabel = appliedFilterCount
    ? t("toolbar.filtersApplied", { count: appliedFilterCount })
    : t("toolbar.filters")
  const filtersButton = (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className="relative"
      aria-label={filtersLabel}
    />
  )
  const filtersMark = (
    <>
      <HugeiconsIcon icon={FilterHorizontalIcon} aria-hidden="true" />
      {appliedFilterCount ? (
        <Badge
          key={appliedFilterCount}
          variant="count"
          aria-hidden="true"
          className="absolute -end-1.5 -top-1.5"
        >
          {appliedFilterCount}
        </Badge>
      ) : null}
    </>
  )
  const clearFilters =
    appliedFilterCount && filters?.onClear ? (
      <Button
        type="button"
        variant="link"
        size="text-link"
        onClick={filters.onClear}
      >
        {t("toolbar.clearFilters")}
      </Button>
    ) : null
  // Each filter is a `FilterSection` (components/filter-fields.tsx): its icon
  // and name, then chips for a few choices or a dropdown for many, so the
  // panel reads at a glance. Clear sits by the title. A phone opens the same
  // filters in a floating bottom drawer with Done at the foot, within thumb
  // reach (owner direction, 30 Oct 2026).
  const filtersNode = !filters ? null : phone ? (
    <Drawer
      open={filters.open}
      onOpenChange={filters.onOpenChange}
      showSwipeHandle
    >
      <DrawerTrigger render={filtersButton}>{filtersMark}</DrawerTrigger>
      <DrawerContent size="tall">
        <DrawerHeader variant="toolbar">
          <DrawerTitle variant="toolbar">{t("toolbar.filters")}</DrawerTitle>
          {clearFilters}
        </DrawerHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <FieldGroup density="compact">{filters.children}</FieldGroup>
        </div>
        <DrawerFooter>
          <DrawerClose render={<Button type="button" size="lg" />}>
            {t("toolbar.filtersDone")}
          </DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  ) : (
    <Popover open={filters.open} onOpenChange={filters.onOpenChange}>
      <Tooltip>
        <TooltipTrigger render={<PopoverTrigger render={filtersButton} />}>
          {filtersMark}
        </TooltipTrigger>
        <TooltipContent>{t("toolbar.filters")}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-80">
        <div className="flex min-h-6 items-center justify-between gap-3">
          <PopoverHeader>
            <PopoverTitle>{t("toolbar.filters")}</PopoverTitle>
          </PopoverHeader>
          {clearFilters}
        </div>
        <FieldGroup density="compact">{filters.children}</FieldGroup>
      </PopoverContent>
    </Popover>
  )

  const moreNode =
    moreActions.length > 0 ? (
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant={moreBesideTitle ? "ghost" : "outline"}
                    size="icon"
                    aria-label={moreLabel ?? t("toolbar.more")}
                    onPointerEnter={onMorePrefetch}
                    onFocus={onMorePrefetch}
                  />
                }
              />
            }
          >
            <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent>{moreLabel ?? t("toolbar.more")}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align={moreBesideTitle ? "start" : "end"}>
          <DropdownMenuGroup>
            <MoreActionItems actions={moreActions} />
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null

  const primaryLabels = primaryAction ? (
    <>
      <span className={narrowBand ? undefined : "md:hidden"} aria-hidden="true">
        {primaryAction.shortLabel ?? primaryAction.label}
      </span>
      <span
        className={narrowBand ? "hidden" : "hidden md:inline"}
        aria-hidden="true"
      >
        {primaryAction.label}
      </span>
    </>
  ) : null
  // A route action stays a real link (role link) styled as the primary
  // button, as the pages did before the shared header.
  const primaryNode = primaryAction ? (
    primaryAction.render ? (
      cloneElement(
        primaryAction.render as ReactElement<{
          className?: string
          "aria-label"?: string
          "aria-busy"?: boolean
          "data-tour"?: string
          children?: ReactNode
        }>,
        {
          // The screen tour points at the page's main action.
          "data-tour": "primary",
          className: cn(
            buttonVariants({ variant: "default", size: "default" }),
            primaryAction.render.props.className
          ),
          "aria-label": primaryAction.accessibleLabel ?? primaryAction.label,
          "aria-busy": primaryAction.pending || undefined,
          children: (
            <>
              {primaryAction.pending ? (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              ) : null}
              {primaryLabels}
            </>
          ),
        }
      )
    ) : (
      <Button
        ref={primaryAction.ref}
        type="button"
        data-tour="primary"
        aria-label={primaryAction.accessibleLabel ?? primaryAction.label}
        aria-describedby={primaryAction.describedBy}
        aria-busy={primaryAction.pending || undefined}
        disabled={primaryAction.disabled || primaryAction.pending}
        onClick={primaryAction.onClick}
      >
        {primaryAction.pending ? (
          <Spinner data-icon="inline-start" aria-hidden="true" />
        ) : null}
        {primaryLabels}
      </Button>
    )
  ) : null

  const headingNode =
    moreBesideTitle || titleIconNode ? (
      <div
        data-slot="workspace-toolbar-title"
        className={cn(
          "flex min-w-0 items-center gap-2",
          // A record title (compact) shrinks so the actions are never covered.
          oneLine || band
            ? titleProps?.compact
              ? "shrink"
              : "shrink-0"
            : "flex-1"
        )}
      >
        {titleIconNode}
        {titleBlock}
        {moreBesideTitle ? moreNode : null}
      </div>
    ) : (
      titleBlock
    )
  const trailingMore = moreBesideTitle ? null : moreNode

  const allChips: WorkspaceToolbarChip[] = [
    ...(search && appliedSearch && !oneLine && !band && !compactSearchOpen
      ? [
          {
            key: "search",
            kind: t("toolbar.search"),
            label: appliedSearch,
            clearLabel: t("toolbar.clearSearch"),
            onClear: clearSearch!,
          },
        ]
      : []),
    ...chips,
  ]

  return (
    <>
      {band ? (
        <>
          {/* Two full-width rules frame the view row: one under the title,
              one under the views, reaching the page frame's edges. Both
              bands follow the sidebar's rows: the title band (the shared
              header band) centres on the rail's toggle, and the view band
              (44px) stays one line at every width, so a record sheet's chip
              row lines up with it; records below are 44px rows. A page
              without views (`titleBand`) keeps the title band alone. */}
          <WorkspaceHeader
            ref={setHeader}
            band
            data-layout={tabsRow ? "view-row" : "title-band"}
            className={cn(
              width !== null &&
                width < WORKSPACE_TOOLBAR_BAND_MIN_WIDTH &&
                SMALL_TABLET_BAND_CLASS,
              className
            )}
            {...headerProps}
          >
            {leading}
            {headingNode}
            {meta && !metaBelow ? (
              <div className="flex min-w-0 shrink items-center gap-2 text-sm text-muted-foreground empty:hidden">
                {meta}
              </div>
            ) : null}
            <div
              className={cn(
                "flex flex-1 items-center justify-end gap-2",
                // Only a switch that scrolls (the Till's) gives way to the
                // title; one with icons drops its names instead.
                narrowBand && "has-data-[variant=scroll]:min-w-0"
              )}
            >
              {bandField ? <BandSearch search={bandField} /> : null}
              {tabsRow ? null : (
                <>
                  {filtersNode}
                  {actions}
                </>
              )}
              {primaryNode}
              <AskAgentButton />
            </div>
          </WorkspaceHeader>
          {metaLine}
          {tabsRow ? (
            <div
              ref={setViewRowElement}
              data-slot="workspace-toolbar-row"
              className={cn(
                REGISTER_RULE,
                "-mt-2 -mb-2 flex min-h-11 min-w-0 flex-nowrap items-center gap-2 md:-mx-6 md:px-6 xl:-mx-10 xl:px-10",
                // The view row never shows on a phone, so its buttons and
                // search field are already the 32px desktop controls. A tab
                // list is 34px with its padding, so its tabs are held to 28px
                // and the list to the row's 32px, or the raised button would
                // sit 1px off its tab; the `!` beats their own sizes.
                "[&_[data-slot=tabs-list]]:h-8! [&_[data-slot=tabs-trigger]]:h-7!"
              )}
            >
              {/* The views keep their width: a row short of room narrows the
                search first, then drops the view labels. */}
              <div data-slot="workspace-toolbar-view" className="flex shrink-0">
                {view}
              </div>
              <div className="ms-auto flex min-w-0 shrink items-center gap-2">
                {search ? (
                  <ToolbarSearch
                    search={search}
                    onClear={clearSearch}
                    // A row short of room narrows the open search before a tab hides.
                    className="w-56"
                    placeholder={search.shortPlaceholder ?? t("toolbar.search")}
                  />
                ) : null}
                {filtersNode}
                {actions}
              </div>
            </div>
          ) : null}
        </>
      ) : oneLine ? (
        <WorkspaceHeader
          ref={setHeader}
          data-layout="one-line"
          className={cn("md:mb-2 md:flex-nowrap", className)}
          {...headerProps}
        >
          {leading}
          {headingNode}
          {meta ? (
            <div className="flex min-w-0 shrink items-center gap-2 text-sm text-muted-foreground empty:hidden">
              {meta}
            </div>
          ) : null}
          {viewNode}
          {/* No min-w-0: the actions keep their own width (search at its
              minimum) and a long title truncates instead of being covered. */}
          <div className="flex flex-1 items-center justify-end gap-2">
            {search ? (
              <ToolbarSearch
                search={search}
                onClear={clearSearch}
                className={roomy ? "w-80" : "w-56"}
                placeholder={
                  roomy
                    ? search.placeholder
                    : (search.shortPlaceholder ?? t("toolbar.search"))
                }
              />
            ) : null}
            {filtersNode}
            {actions}
            {trailingMore}
            {primaryNode}
            <AskAgentButton />
          </div>
        </WorkspaceHeader>
      ) : (
        <>
          <WorkspaceHeader
            ref={setHeader}
            data-layout="compact"
            rule={viewRow || titleBand}
            className={className}
            {...headerProps}
          >
            {compactSearchOpen && search ? (
              <div
                ref={searchRowRef}
                data-search-reveal
                className="flex min-w-0 flex-1 items-center gap-2"
              >
                <WorkspaceTitle {...titleProps} className="sr-only">
                  {title}
                </WorkspaceTitle>
                <SearchField
                  id={search.id}
                  aria-label={search.label}
                  className="min-w-0 flex-1"
                  inputRef={searchInputRef}
                  value={search.value}
                  onValueChange={search.onValueChange}
                  onClear={clearSearch}
                  clearLabel={search.clearLabel}
                  type={search.type}
                  disabled={search.disabled}
                  placeholder={search.placeholder}
                  enterKeyHint="search"
                  onBlur={closeEmptySearchOnBlur}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" || event.key === "Enter") {
                      event.preventDefault()
                      closeSearch(true)
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  // Safari does not focus a pressed button, so the search
                  // would blur to nothing and close without returning focus.
                  // Keeping focus in the field lets the click close it.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => closeSearch(true)}
                >
                  {t("toolbar.done")}
                </Button>
              </div>
            ) : (
              <>
                {leading ?? (
                  <SidebarTrigger
                    className="shrink-0 md:hidden"
                    data-tour="menu"
                  />
                )}
                {headingNode}
                <div className="flex shrink-0 items-center gap-2">
                  {search ? (
                    <Button
                      ref={searchTriggerRef}
                      type="button"
                      variant="field"
                      size="icon"
                      className="relative"
                      aria-label={
                        appliedSearch
                          ? t("toolbar.searchingFor", {
                              label: search.label,
                              query: appliedSearch,
                            })
                          : search.label
                      }
                      aria-keyshortcuts="/"
                      disabled={search.disabled}
                      onClick={() => setSearchOpen(true)}
                    >
                      <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
                      {appliedSearch ? (
                        <span
                          aria-hidden="true"
                          className="absolute end-2 top-2 size-2 animate-in rounded-full bg-primary zoom-in-0"
                        />
                      ) : null}
                    </Button>
                  ) : null}
                  {viewRow ? null : actions}
                  {trailingMore}
                  {primaryNode}
                  {phone && !askOnPhone ? null : <AskAgentButton />}
                </div>
              </>
            )}
          </WorkspaceHeader>
          {metaLine}
          {viewNode || filtersNode || (viewRow && actions) ? (
            <div
              // The phone view row drops its labels the same way.
              ref={viewRow ? setViewRowElement : undefined}
              data-slot="workspace-toolbar-row"
              className={cn(
                "flex min-w-0 items-center gap-2",
                // The phone view row keeps the same two rules, edge to edge,
                // and the header band's size: its 36px tab tray and controls
                // sit 6px clear of each rule (-mt-2 and -mb-2 take back the
                // Tabs root's gap, so what follows starts at the rule, as on
                // desktop).
                viewRow
                  ? cn(
                      REGISTER_RULE,
                      "-mx-4 -mt-2 -mb-2 px-4 py-1.5 sm:-mx-6 sm:px-6"
                    )
                  : "mb-2"
              )}
            >
              {viewNode}
              {filtersNode}
              {viewRow ? actions : null}
            </div>
          ) : null}
        </>
      )}
      {allChips.length > 0 ? (
        <div
          role="group"
          aria-label={t("toolbar.appliedFilters")}
          // Under a view band the chips keep the same 16px from the rule, and
          // the Tabs root's gap goes, so the view under them keeps its 16px.
          className={cn(
            "flex min-w-0 flex-wrap items-center gap-2",
            viewRow ? "mt-4 -mb-2" : "mb-2"
          )}
        >
          {allChips.map((chip) => (
            <Button
              key={chip.key}
              type="button"
              variant="filter-chip"
              size="sm"
              className="max-w-full min-w-0"
              aria-label={`${chip.clearLabel}: ${chip.label}`}
              onClick={chip.onClear}
            >
              <span className="text-muted-foreground">{chip.kind}</span>
              <bdi className="min-w-0 truncate">{chip.label}</bdi>
              <HugeiconsIcon
                icon={Cancel01Icon}
                data-icon="inline-end"
                aria-hidden="true"
              />
            </Button>
          ))}
        </div>
      ) : null}
    </>
  )
}
