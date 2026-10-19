import { Fragment, useState, type ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  FullScreenIcon,
  LayoutRightIcon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons"

import {
  RegisterItemPicker,
  type RegisterPickerWords,
  type RegisterViewDefinition,
} from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { RecordPanel } from "@/components/ui/record-panel"
import { IconTile } from "@/components/icon-tile"
import { useFitRows } from "@/hooks/use-fit-rows"
import { useT } from "@/lib/i18n/i18n"
import { useRegisterTabs } from "@/lib/register-preferences"
import type { SheetLayout } from "@/components/record-sheet-model"

/**
 * The record sheet's shared header and add-flow parts, from the customer
 * sheet: one-tap action chips with a + picker, the Drawer / Full page
 * layout switch, the More menu trigger and the two large choice tiles that
 * start an add form.
 */

/** Icon and short label inside an action chip; a narrow sheet keeps the icon. */
export function ActionChipLabel({
  icon,
  label,
}: {
  icon: IconSvgElement
  label: string
}) {
  return (
    <>
      <HugeiconsIcon icon={icon} aria-hidden="true" />
      {/* When the labels would not fit on the row (a narrow window or a
          phone), the chips keep their icons only, so the row never wraps or
          clips; the word stays as the chip's name for screen readers. */}
      <span className="in-data-[labels=icons]:sr-only">{label}</span>
    </>
  )
}

/**
 * The record header's second row (`FormSheet headerRow`): one-tap actions
 * as `view-chip` buttons or links, then + Action to choose which show (kept
 * in this browser under `storageKey`). `chip` returns null for an action the
 * record cannot take, which leaves it out.
 */
export function RecordActionChips<A extends string>({
  label,
  actions,
  defaults,
  storageKey,
  words,
  chip,
  rows = false,
  keepLabels = false,
}: {
  /** Accessible name of the row, for example "Customer actions". */
  label: string
  actions: readonly RegisterViewDefinition<A>[]
  defaults: readonly A[]
  storageKey: string
  words: RegisterPickerWords
  chip: (action: A) => ReactNode
  /**
   * Let the chips wrap for a full record page's left column, labels kept:
   * one line when they fit (+ Action giving up its word first), else two,
   * never three. The sheet header keeps one row and drops labels instead.
   */
  rows?: boolean
  /**
   * With `rows`, never drop the labels: when two lines are not enough the
   * chips take a third (a desktop customer sheet or page).
   */
  keepLabels?: boolean
}) {
  const shown = useRegisterTabs(storageKey, actions, defaults)
  const [rowsElement, setRowsElement] = useState<HTMLElement | null>(null)
  useFitRows(rowsElement, { keepLabels })
  const picker = (
    <RegisterItemPicker
      items={actions}
      added={shown.tabs}
      words={words}
      chip
      onPick={(action, added) => {
        if (!added) shown.add(action)
      }}
      onRemove={shown.remove}
    />
  )
  const chips = shown.tabs.map((action) => (
    <Fragment key={action}>{chip(action)}</Fragment>
  ))
  if (rows) {
    return (
      // Each line is the sheet's 44px action row: 44px chips 8px apart on
      // phones, 32px chips on the same 44px step wider.
      <nav
        ref={setRowsElement}
        aria-label={label}
        className="flex w-full min-w-0 flex-wrap items-center gap-x-0.5 gap-y-2 md:gap-y-3 md:py-1.5"
      >
        {chips}
        {picker}
      </nav>
    )
  }
  return (
    <>
      <nav aria-label={label} className="flex min-w-0 items-center gap-0.5">
        {chips}
      </nav>
      {picker}
    </>
  )
}

/** The Drawer and Full page choices, in a menu of their own or in More. */
export function SheetLayoutMenuItems({
  layout,
  onLayoutChange,
}: {
  layout: SheetLayout
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const t = useT()
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{t("record.layout")}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={layout}
        onValueChange={(value) => onLayoutChange(value as SheetLayout)}
      >
        <DropdownMenuRadioItem value="drawer">
          <HugeiconsIcon icon={LayoutRightIcon} aria-hidden="true" />
          {t("record.layout.drawer")}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="page">
          <HugeiconsIcon icon={FullScreenIcon} aria-hidden="true" />
          {t("record.layout.page")}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  )
}

/** The header's Layout menu: Drawer or Full page. */
export function SheetLayoutMenu({
  layout,
  onLayoutChange,
}: {
  layout: SheetLayout
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const t = useT()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("record.layout")}
          />
        }
      >
        <HugeiconsIcon
          icon={layout === "page" ? FullScreenIcon : LayoutRightIcon}
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <SheetLayoutMenuItems layout={layout} onLayoutChange={onLayoutChange} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The header's More menu: a ghost three-dot button and its items. */
export function SheetMoreMenu({
  label,
  children,
}: {
  /** Accessible name, for example "More customer actions". */
  label: string
  /** `DropdownMenuGroup`s of items; destructive ones last. */
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={label}
          />
        }
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

/** One large choice that starts an add form. */
export type ChoiceTile<V extends string> = {
  value: V
  icon: IconSvgElement
  label: string
  hint: string
}

/**
 * The first step of an add form that needs one kind decision (Person or
 * Company; Device, Accessory or Service): an intro line and two or three
 * large tiles. Choosing one shows the rows for that kind.
 */
export function ChoiceTiles<V extends string>({
  intro,
  choices,
  onChoose,
}: {
  intro: string
  choices: readonly ChoiceTile<V>[]
  onChoose: (value: V) => void
}) {
  return (
    <div className="@container flex min-w-0 flex-col gap-3">
      <p className="text-sm text-foreground/70">{intro}</p>
      {/* Two tiles always share a row; three share one only when the sheet
          is wide enough for their hints, and stack on phones. */}
      <div
        className={
          choices.length > 2
            ? "grid grid-cols-1 gap-3 @md:grid-cols-3"
            : "grid grid-cols-2 gap-3"
        }
      >
        {choices.map((choice) => (
          <RecordPanel
            key={choice.value}
            render={<button type="button" />}
            interactive="selectable"
            padding="roomy"
            spacing="compact"
            className="flex flex-col items-center text-center"
            onClick={() => onChoose(choice.value)}
          >
            <IconTile size="lg">
              <HugeiconsIcon
                icon={choice.icon}
                aria-hidden="true"
                className="size-6"
              />
            </IconTile>
            <span className="flex flex-col gap-0.5">
              <span className="text-base font-medium">{choice.label}</span>
              <span className="text-foreground/70">{choice.hint}</span>
            </span>
          </RecordPanel>
        ))}
      </div>
    </div>
  )
}
