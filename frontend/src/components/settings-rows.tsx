import { InformationCircleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Children,
  createContext,
  useContext,
  useId,
  type ComponentProps,
  type ReactNode,
} from "react"

import {
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { RecordPanel } from "@/components/ui/record-panel"
import { Spinner } from "@/components/ui/spinner"
import { SectionTitle } from "@/components/workspace-heading"
import { useT } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"

/**
 * Settings pages (owner decision, 12 Dec 2026, replacing the 20 and 21 Oct
 * rows): one centered column under the page's own 20px title and one-line
 * description. Each `SettingsGroup` is a heading (and optional one-line
 * description and action) over one outlined, rounded panel whose rows are
 * divided by hairlines. A `SettingsRow` puts its label and hint on the start
 * side and its control on the end side; in a narrow column (phones, the
 * documents column beside its preview) and for a textarea the control drops
 * under the label. A hint is only for what a person could get wrong (a
 * format, a limit, a consequence); plain fields such as names and emails
 * have none. A Switch or Checkbox row (`inline`) keeps the label and hint
 * first and the switch at the end. Fields and buttons are the stock preset
 * controls, as everywhere else.
 */

/** True inside a `SettingsGroup`'s framed panel: lists drop their own frame. */
const SettingsFramedContext = createContext(false)

/**
 * True inside an unframed `SettingsGroup` (`framed={false}`, the Console's
 * own pages): rows keep the label over the control, as before the 12 Dec
 * Settings panels.
 */
const SettingsStackedContext = createContext(false)

/**
 * A text field's length counter, shown only once the text nears its limit
 * (80% of it) so an empty field carries no “0 of 4,000 characters”. Pass it
 * as a row's `note`.
 */
export function SettingsCharacterCount({
  count,
  limit,
}: {
  count: number
  limit: number
}) {
  const t = useT()
  if (count < limit * 0.8) return null
  return (
    <span className={cn(count > limit && "text-destructive")}>
      {t("settings.characterCount", {
        count: count.toLocaleString(),
        limit: limit.toLocaleString(),
      })}
    </span>
  )
}

/** The description text of a Settings row or group. */
type Description = ReactNode

/**
 * A titled group of rows: a heading, its visible description and an
 * optional `note` and action, then its rows.
 */
export function SettingsGroup({
  title,
  description,
  note,
  action,
  hideTitle = false,
  framed = true,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "title" | "role"> & {
  title: ReactNode
  /** Explains the group, printed under the heading. */
  description?: Description
  /** Also visible under the heading: a consequence, a link or a status. */
  note?: ReactNode
  /** A small action at the end of the heading row, such as Add location. */
  action?: ReactNode
  /**
   * Keeps the heading for screen readers only, for the first group of a page
   * whose title already says what it holds (Profile opens on its fields).
   */
  hideTitle?: boolean
  /**
   * `false` outside Settings (the Console's profile and security pages):
   * the rows sit under the heading with spacing only, labels over controls,
   * with no outlined panel or hairlines.
   */
  framed?: boolean
}) {
  const generatedId = useId()
  const baseId = `settings-group${generatedId.replace(/[^\w-]/g, "")}`
  const titleId = `${baseId}-title`
  const descriptionId = `${baseId}-description`
  if (!framed)
    return (
      <div
        role="group"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        data-slot="settings-group"
        data-framed="false"
        className={cn("flex min-w-0 flex-col gap-6 not-first:mt-6", className)}
        {...props}
      >
        <div
          className={cn(
            "flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between",
            hideTitle && "sr-only"
          )}
        >
          <div className="flex min-w-0 flex-col gap-1">
            <SectionTitle
              id={titleId}
              size="sm"
              data-slot="settings-group-title"
            >
              {title}
            </SectionTitle>
            {description ? (
              <p
                id={descriptionId}
                data-slot="settings-group-description"
                className="text-xs text-muted-foreground"
              >
                {description}
              </p>
            ) : null}
            {note ? (
              <p
                data-slot="settings-group-note"
                className="text-xs text-muted-foreground"
              >
                {note}
              </p>
            ) : null}
          </div>
          {action ? (
            <div className="flex shrink-0 flex-wrap gap-2">{action}</div>
          ) : null}
        </div>
        <SettingsFramedContext.Provider value={false}>
          <SettingsStackedContext.Provider value={true}>
            <FieldGroup layout="rows">{children}</FieldGroup>
          </SettingsStackedContext.Provider>
        </SettingsFramedContext.Provider>
      </div>
    )
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      data-slot="settings-group"
      className={cn("flex min-w-0 flex-col gap-2 not-first:mt-6", className)}
      {...props}
    >
      <div
        className={cn(
          "flex min-w-0 flex-col gap-3 px-0.5 sm:flex-row sm:items-end sm:justify-between",
          hideTitle && "sr-only"
        )}
      >
        <div className="flex min-w-0 flex-col gap-1">
          <SectionTitle id={titleId} size="sm" data-slot="settings-group-title">
            {title}
          </SectionTitle>
          {description ? (
            <p
              id={descriptionId}
              data-slot="settings-group-description"
              className="text-xs text-muted-foreground"
            >
              {description}
            </p>
          ) : null}
          {note ? (
            <p
              data-slot="settings-group-note"
              className="text-xs text-muted-foreground"
            >
              {note}
            </p>
          ) : null}
        </div>
        {action ? (
          <div className="flex shrink-0 flex-wrap gap-2">{action}</div>
        ) : null}
      </div>
      <SettingsFramedContext.Provider value={true}>
        <RecordPanel
          data-slot="settings-group-panel"
          divided
          scroll="none"
          padding="settingsRows"
          className="group/field-group @container/field-group flex w-full flex-col"
        >
          {children}
        </RecordPanel>
      </SettingsFramedContext.Provider>
    </div>
  )
}

/**
 * Two related settings kept together (First name, Last name; Time zone,
 * Language). Inside a framed group panel each is its own divided row, like
 * every other row (owner decision, 12 Dec 2026). Anywhere else (an add
 * form, the Console) they sit side by side on wide columns and stack on
 * phones; each half measures its own rows.
 */
export function SettingsFieldPair({
  children,
  className,
  framed: framedOverride,
  ...props
}: Omit<ComponentProps<"div">, "role"> & {
  /**
   * Inside a framed group the pair is flush, divided rows. A pair nested in
   * a block the group already pads (a form inside one row) passes `false`
   * so it keeps the plain grid and is not padded twice.
   */
  framed?: boolean
}) {
  const framedContext = useContext(SettingsFramedContext)
  const framed = framedOverride ?? framedContext
  return (
    <div
      data-slot="settings-field-pair"
      data-flush={framed ? "" : undefined}
      className={cn(
        framed
          ? "flex min-w-0 flex-col divide-y divide-border *:px-4 *:py-3"
          : "grid min-w-0 gap-6 @md/field-group:grid-cols-2 @md/field-group:gap-x-4",
        className
      )}
      {...props}
    >
      {Children.map(children, (child) =>
        child == null || child === false ? null : (
          <div className="@container/field-group flex min-w-0 flex-col">
            {child}
          </div>
        )
      )}
    </div>
  )
}

/**
 * A picture with its name beside it, at the top of a page (the profile
 * photo, the shop logo): the picture, a title and a short hint, and actions
 * such as Upload at the end.
 */
export function SettingsMediaRow({
  media,
  title,
  description,
  actions,
  className,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  media: ReactNode
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    // coss Item with no side padding (`row-flush`), so the picture lines up
    // with the rows above and below it.
    <Item
      variant="group-row"
      size="row-flush"
      data-slot="settings-media-row"
      className={cn("min-w-0", className)}
      {...props}
    >
      <ItemMedia>{media}</ItemMedia>
      <ItemContent className="min-w-40">
        <ItemTitle dir="auto" className="max-w-full">
          {title}
        </ItemTitle>
        {description ? (
          <ItemDescription dir="auto">{description}</ItemDescription>
        ) : null}
      </ItemContent>
      {actions ? (
        <ItemActions className="flex-wrap">{actions}</ItemActions>
      ) : null}
    </Item>
  )
}

/** Props a row hands its control so label, help and error stay linked. */
export type SettingsRowControlProps = {
  id?: string
  "aria-labelledby"?: string
  "aria-describedby"?: string
  "aria-invalid"?: true
}

export type SettingsRowProps = Omit<
  ComponentProps<"div">,
  "children" | "role"
> & {
  label: ReactNode
  /** Plain text of a non-string `label`, kept for callers that name rows. */
  labelText?: string
  /** Explains the setting, printed under the label and linked to the control. */
  description?: Description
  /**
   * Visible under the control (under the description on `inline` rows): a
   * consequence (“Changing it signs you out everywhere”), a live counter or
   * example, or a status. The plain explanation is `description`.
   */
  note?: ReactNode
  /**
   * The id of the control the label names. Without it the label is a plain
   * title and the control is named through `aria-labelledby` instead (for
   * ToggleGroup, RadioGroup and other grouped controls).
   */
  htmlFor?: string
  /** Id for the label element; generated when omitted. */
  labelId?: string
  /** Shown under the note, announced, and linked to the control. */
  error?: ReactNode
  /**
   * Where the control sits in a wide column: `compact` (a short field, 240px)
   * and `wide` (the default, at least 240px and up to two thirds of the row)
   * sit at the end of the row beside the label; `stack` puts it under the
   * label at full width (a long text, a picker of many tiles).
   */
  control?: "compact" | "wide" | "stack"
  /** A Switch or Checkbox at the end of the row, after the label and hint. */
  inline?: boolean
  disabled?: boolean
  /**
   * Names the preview region this row edits (`data-settings-region`), so a
   * page can highlight it while focus is inside the row; read it back with
   * `settingsRegionOf(event.target)` from `settings-region.ts`.
   */
  highlight?: string
  /** The control, or a function that receives the linking props to spread. */
  children: ReactNode | ((control: SettingsRowControlProps) => ReactNode)
}

/**
 * One setting: the label, the control, then its hint (description), note and
 * error. An `inline` row puts its Switch or Checkbox first and the label,
 * hint and note beside it.
 */
export function SettingsRow({
  label,
  labelText: _labelText,
  description,
  note,
  htmlFor,
  labelId,
  error,
  control: requestedControl = "wide",
  inline = false,
  disabled = false,
  highlight,
  children,
  className,
  ...props
}: SettingsRowProps) {
  const stacked = useContext(SettingsStackedContext)
  // Under an unframed group the label stays over the control.
  const control = stacked && !inline ? "stack" : requestedControl
  const generatedId = useId()
  const baseId = htmlFor ?? `settings-row${generatedId.replace(/[^\w-]/g, "")}`
  const titleId = labelId ?? `${baseId}-label`
  const descriptionId = description ? `${baseId}-description` : undefined
  const noteId = note ? `${baseId}-note` : undefined
  const errorId = error ? `${baseId}-error` : undefined
  const describedBy =
    [descriptionId, noteId, errorId].filter(Boolean).join(" ") || undefined
  const controlProps: SettingsRowControlProps = {
    ...(htmlFor ? { id: htmlFor } : { "aria-labelledby": titleId }),
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
    ...(error ? { "aria-invalid": true as const } : {}),
  }
  const notes =
    description || note || error ? (
      <div data-slot="settings-row-notes" className="flex flex-col gap-0.5">
        {description ? (
          <p
            id={descriptionId}
            data-slot="settings-row-description"
            className="text-xs text-muted-foreground"
          >
            {description}
          </p>
        ) : null}
        {note ? (
          <p
            id={noteId}
            data-slot="settings-row-note"
            className="text-xs text-muted-foreground"
          >
            {note}
          </p>
        ) : null}
        {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      </div>
    ) : null
  const labelNode = htmlFor ? (
    <FieldLabel id={titleId} htmlFor={htmlFor}>
      {label}
    </FieldLabel>
  ) : (
    <FieldTitle id={titleId}>{label}</FieldTitle>
  )
  const rendered =
    typeof children === "function" ? children(controlProps) : children
  return (
    // A plain group rather than `Field`, which owns its own flex layout and
    // spacing; the row below is the layout of this composition.
    <div
      role="group"
      data-slot="settings-row"
      data-settings-row=""
      data-control={control}
      data-inline={inline || undefined}
      data-settings-region={highlight}
      data-invalid={error ? true : undefined}
      data-disabled={disabled ? true : undefined}
      className={cn(
        "group/field flex w-full min-w-0 flex-col gap-2 data-[invalid=true]:text-destructive",
        inline
          ? "flex-row items-center justify-between gap-4"
          : control !== "stack" &&
              "@md/field-group:not-has-[textarea]:flex-row @md/field-group:not-has-[textarea]:items-center @md/field-group:not-has-[textarea]:justify-between @md/field-group:not-has-[textarea]:gap-6",
        className
      )}
      {...props}
    >
      <div
        data-slot="settings-row-label"
        className="flex min-w-0 flex-1 flex-col gap-0.5"
      >
        {labelNode}
        {notes}
      </div>
      <div
        data-slot="settings-row-control"
        className={cn(
          "flex min-w-0 flex-col gap-2",
          inline && "shrink-0 items-end",
          !inline &&
            control === "compact" &&
            "@md/field-group:w-60 @md/field-group:shrink-0",
          !inline &&
            control === "wide" &&
            "@md/field-group:max-w-2/3 @md/field-group:min-w-60 @md/field-group:shrink-0 @md/field-group:items-end @md/field-group:*:w-full"
        )}
      >
        {rendered}
      </div>
    </div>
  )
}

export type SettingsSaveBarProps = {
  /** Number of changed settings; the bar hides at 0 unless pending or failed. */
  count: number
  pending?: boolean
  /** Omit to make Save submit the surrounding form (or `form`). */
  onSave?: () => void
  onDiscard: () => void
  /** Id of the form Save submits when the bar sits outside it. */
  form?: string
  saveLabel?: string
  /** Disables Save, for example while a version conflict is unresolved. */
  saveDisabled?: boolean
  /** Why the last save failed; row errors stay at their rows. */
  error?: ReactNode
  className?: string
}

/**
 * The one save bar of a Settings page: a floating bar (level 2, like a
 * menu) pinned above the bottom of the settings column while something is
 * unsaved, as in the Settings reference: an info icon, “N unsaved changes”,
 * then Discard and Save. The count is announced politely; a save error is
 * announced at once.
 */
export function SettingsSaveBar({
  count,
  pending = false,
  onSave,
  onDiscard,
  form,
  saveLabel,
  saveDisabled = false,
  error,
  className,
}: SettingsSaveBarProps) {
  const t = useT()
  const visible = count > 0 || pending || Boolean(error)
  const summary =
    count > 0
      ? t(
          count === 1
            ? "settings.saveBar.unsavedOne"
            : "settings.saveBar.unsaved",
          { count }
        )
      : ""
  // The status line stays mounted (empty while hidden) so the first change
  // is announced; the bar itself only shows while there is something to do.
  return (
    <div
      data-slot="settings-save-bar"
      data-visible={visible}
      className={cn(
        visible &&
          // The coss floating surface (popover, toast): a hairline border
          // and a soft shadow.
          "sticky bottom-4 z-10 mx-auto flex w-full flex-col gap-2 rounded-xl border bg-popover px-4 py-3 text-popover-foreground shadow-lg/5 not-dark:bg-clip-padding max-md:bottom-2",
        className
      )}
    >
      <div
        className={visible ? "flex flex-wrap items-center gap-3" : "contents"}
      >
        {visible ? (
          <HugeiconsIcon
            icon={InformationCircleIcon}
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        ) : null}
        <p
          role="status"
          aria-live="polite"
          className={visible ? "min-w-0 flex-1 text-sm" : "sr-only"}
        >
          {summary}
        </p>
        {visible ? (
          // On a phone the buttons take their own full-width row, so a long
          // save label ("Save service charge") never covers the count.
          <div
            role="group"
            aria-label={t("settings.saveBar.label")}
            className="flex flex-1 justify-end gap-2 max-sm:basis-full sm:flex-none"
          >
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={onDiscard}
              className="max-sm:flex-1"
            >
              {t("settings.saveBar.discard")}
            </Button>
            <Button
              type={onSave ? "button" : "submit"}
              form={onSave ? undefined : form}
              disabled={pending || saveDisabled || count === 0}
              aria-busy={pending || undefined}
              onClick={onSave}
              className="max-sm:flex-1"
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" aria-hidden="true" />
                  {t("settings.saveBar.saving")}
                </>
              ) : (
                (saveLabel ?? t("settings.saveBar.save"))
              )}
            </Button>
          </div>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/**
 * A list of records inside Settings (locations, sessions, members): one
 * outlined, rounded box with records divided by hairlines, each with optional
 * media, title, description and actions.
 * Pass `SettingsListItem` children. Built from the `Item` parts on plain list
 * rows so the rows align with `SettingsRow` and keep list roles.
 */
export function SettingsList({
  className,
  ...props
}: Omit<ComponentProps<"div">, "role">) {
  const framed = useContext(SettingsFramedContext)
  if (framed)
    return (
      <div
        role="list"
        data-slot="settings-list"
        data-flush=""
        className={cn("flex w-full flex-col divide-y divide-border", className)}
        {...props}
      />
    )
  return (
    <RecordPanel
      role="list"
      divided
      data-slot="settings-list"
      className={cn("flex w-full flex-col", className)}
      {...props}
    />
  )
}

/**
 * A framed block on a Settings page with the list's border and radius, for
 * content that is not a list (a table, a preview).
 */
export function SettingsPanel({ className, ...props }: ComponentProps<"div">) {
  const framed = useContext(SettingsFramedContext)
  if (framed)
    return (
      <div
        data-slot="settings-panel"
        className={cn("w-full", className)}
        {...props}
      />
    )
  return (
    <RecordPanel
      data-slot="settings-panel"
      className={cn("w-full", className)}
      {...props}
    />
  )
}

/**
 * The square icon tile at the start of a `SettingsListItem` (a device, a
 * location): a muted 32px tile so the titles line up down the list.
 */
export function SettingsListIcon({
  className,
  ...props
}: ComponentProps<"span">) {
  return (
    <span
      aria-hidden="true"
      data-slot="settings-list-icon"
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&>svg]:size-4",
        className
      )}
      {...props}
    />
  )
}

/** What a click on a clickable row leaves alone: the row's own controls. */
const ROW_CONTROLS =
  "a, button, input, select, textarea, label, [role=button], [role=switch], [role=checkbox], [role=radio], [role=combobox], [role=menuitem], [role=option], [role=tab], [contenteditable=true]"

/**
 * One record in a `SettingsList`, laid out like an `Item` row. With
 * `onActivate` a click anywhere on the row (but on its own controls, its
 * `details` or a menu opened from it) runs it, so the whole row opens its
 * record; the row's own button stays the way in from the keyboard, so give
 * every clickable row one.
 */
export function SettingsListItem({
  media,
  title,
  description,
  actions,
  details,
  onActivate,
  onClick,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "title" | "role"> & {
  media?: ReactNode
  title: ReactNode
  description?: ReactNode
  /** Row actions at the end, such as Sign out or a DropdownMenu. */
  actions?: ReactNode
  /** Full-width content under the row, such as fields edited in place. */
  details?: ReactNode
  /** Makes the whole row clickable. */
  onActivate?: () => void
}) {
  return (
    // coss Item as a row of a divided list (`list-row`): the list draws the
    // edges. It wraps so `details` can take the full row beneath.
    <Item
      role="listitem"
      variant="list-row"
      size="row"
      interactive={onActivate ? "button" : undefined}
      data-slot="settings-list-item"
      className={cn(
        "min-h-11 flex-wrap",
        onActivate && "cursor-pointer",
        className
      )}
      onClick={(event) => {
        onClick?.(event)
        if (!onActivate || event.defaultPrevented) return
        const row = event.currentTarget
        const target = event.target
        // A click in a portalled menu or popover opened from the row reaches
        // here through React but is not inside the row: it is not the row's.
        if (!(target instanceof Element) || !row.contains(target)) return
        // Fields opened under the row are not the row.
        if (target.closest("[data-slot=settings-list-item-details]")) return
        // The row's own controls do their own thing.
        const control = target.closest(ROW_CONTROLS)
        if (control && control !== row && row.contains(control)) return
        // Selecting text is not opening the record.
        if (window.getSelection()?.toString()) return
        onActivate()
      }}
      {...props}
    >
      {media ? <ItemMedia variant="icon">{media}</ItemMedia> : null}
      <ItemContent className="min-w-0">
        <ItemTitle variant="multiline">{title}</ItemTitle>
        {description ? (
          <ItemDescription variant="multiline">{description}</ItemDescription>
        ) : null}
        {children}
      </ItemContent>
      {actions ? <ItemActions>{actions}</ItemActions> : null}
      {details ? (
        <div
          data-slot="settings-list-item-details"
          className="min-w-0 basis-full"
        >
          {details}
        </div>
      ) : null}
    </Item>
  )
}
