import { useId, useState, type ComponentProps, type ReactNode } from "react"
import { InformationCircleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import {
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import {
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { SectionTitle } from "@/components/workspace-heading"
import { useT } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"

/**
 * Settings rows (owner decisions, 12 and 13 Oct 2026): every setting is one
 * row with its label at the start and its control at the end, in a two-column
 * grid (2:3) once the group is wide enough; rows stack on narrow groups.
 * Rows are separated by spacing, groups by their heading and one hairline.
 * A row's explanation lives in a tooltip on an info button beside the label;
 * only consequences, errors, counters and status stay visible (`note`).
 */

/** The description text of a Settings row or group. */
type Description = ReactNode

/**
 * The info button beside a label. Hover or keyboard focus shows the text in a
 * Tooltip; a tap (phones and touch screens, where Base UI's hover is
 * mouse-only and focus must be visible) opens it through the click handler,
 * and a tap elsewhere or Escape closes it. The text is also rendered visually
 * hidden under `id`, so the control it explains can reference it through
 * `aria-describedby` and it stays available to assistive technology.
 */
export function SettingsInfo({
  id,
  label,
  children,
}: {
  /** Id of the hidden description text. */
  id: string
  /** The label text the button names itself after ("About <label>"). */
  label: string | undefined
  children: Description
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <>
      <span id={id} className="sr-only">
        {children}
      </span>
      <TooltipProvider delay={200}>
        <Tooltip open={open} onOpenChange={setOpen}>
          <TooltipTrigger
            closeOnClick={false}
            render={
              <Button
                type="button"
                variant="field-help"
                size="icon-xs"
                data-slot="settings-info"
                aria-label={
                  label
                    ? t("settings.row.about", { label })
                    : t("settings.row.aboutSetting")
                }
                onClick={() => setOpen(true)}
              />
            }
          >
            <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent role="tooltip" side="top" align="start">
            {children}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </>
  )
}

/**
 * A titled group of rows: a heading with an optional info tooltip and action,
 * an optional visible `note`, then its rows below one hairline.
 */
export function SettingsGroup({
  title,
  description,
  note,
  action,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "title" | "role"> & {
  title: ReactNode
  /** Explains the group; shown in the heading's info tooltip. */
  description?: Description
  /** Stays visible under the heading: a consequence, a link or a status. */
  note?: ReactNode
  /** A small action at the end of the heading row, such as Add location. */
  action?: ReactNode
}) {
  const generatedId = useId()
  const baseId = `settings-group${generatedId.replace(/[^\w-]/g, "")}`
  const titleId = `${baseId}-title`
  const descriptionId = `${baseId}-description`
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      data-slot="settings-group"
      className={cn("flex min-w-0 flex-col gap-3", className)}
      {...props}
    >
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-1">
            <SectionTitle id={titleId} level={2} size="sm">
              {title}
            </SectionTitle>
            {description ? (
              <SettingsInfo
                id={descriptionId}
                label={typeof title === "string" ? title : undefined}
              >
                {description}
              </SettingsInfo>
            ) : null}
          </div>
          {note ? (
            <p
              data-slot="settings-group-note"
              className="text-sm text-muted-foreground"
            >
              {note}
            </p>
          ) : null}
        </div>
        {action ? (
          <div className="flex shrink-0 flex-wrap gap-2">{action}</div>
        ) : null}
      </div>
      <FieldGroup layout="rows">{children}</FieldGroup>
    </div>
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
  /** Plain text of a non-string `label`, for the info button's name. */
  labelText?: string
  /** Explains the setting; shown in the info tooltip, read by assistive tech. */
  description?: Description
  /**
   * Stays visible under the control (under the label on `inline` rows): a
   * consequence (“Changing it signs you out everywhere”), a live counter or
   * example, or a status. Never the plain explanation; that is `description`.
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
  /** `compact` fits a select or short input; `wide` long text and textareas. */
  control?: "compact" | "wide"
  /** Keeps a Switch or Checkbox beside its label on phones too. */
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
 * One setting: label (with its info tooltip) at the start, control at the
 * end. Wide groups lay them out as a 2:3 grid with the controls on one start
 * line; narrow groups stack them unless the row is `inline`.
 */
export function SettingsRow({
  label,
  labelText,
  description,
  note,
  htmlFor,
  labelId,
  error,
  control = "compact",
  inline = false,
  disabled = false,
  highlight,
  children,
  className,
  ...props
}: SettingsRowProps) {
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
    note || error ? (
      <div data-slot="settings-row-notes" className="flex flex-col gap-1">
        {note ? (
          <p
            id={noteId}
            data-slot="settings-row-note"
            className="text-sm text-muted-foreground"
          >
            {note}
          </p>
        ) : null}
        {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      </div>
    ) : null
  return (
    // A plain group rather than `Field`, which owns its own flex layout and
    // spacing; the row's grid is the layout of this composition.
    <div
      role="group"
      data-slot="settings-row"
      data-settings-row=""
      data-control={control}
      data-settings-region={highlight}
      data-invalid={error ? true : undefined}
      data-disabled={disabled ? true : undefined}
      className={cn(
        "group/field grid w-full min-w-0 gap-2 data-[invalid=true]:text-destructive @md/field-group:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @md/field-group:items-start @md/field-group:gap-x-6",
        inline && "grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4",
        className
      )}
      {...props}
    >
      <div
        data-slot="settings-row-label"
        className="flex min-w-0 flex-col gap-1 @md/field-group:min-h-11 @md/field-group:justify-center @md/field-group:md:min-h-9"
      >
        <div className="flex min-w-0 items-center gap-1">
          {htmlFor ? (
            <FieldLabel id={titleId} htmlFor={htmlFor}>
              {label}
            </FieldLabel>
          ) : (
            <FieldTitle id={titleId}>{label}</FieldTitle>
          )}
          {description && descriptionId ? (
            <SettingsInfo
              id={descriptionId}
              label={
                labelText ?? (typeof label === "string" ? label : undefined)
              }
            >
              {description}
            </SettingsInfo>
          ) : null}
        </div>
        {inline ? notes : null}
      </div>
      <div
        data-slot="settings-row-control"
        className={cn(
          "flex min-w-0 flex-col gap-2 @md/field-group:min-h-11 @md/field-group:justify-center @md/field-group:md:min-h-9",
          !inline && control === "wide" && "@md/field-group:max-w-xl",
          !inline && control === "compact" && "@md/field-group:max-w-xs"
        )}
      >
        {typeof children === "function" ? children(controlProps) : children}
        {inline ? null : notes}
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
 * The one save bar of a Settings page, pinned to the bottom of the settings
 * column while something is unsaved: “N unsaved changes · Discard · Save”.
 * The count is announced politely; a save error is announced at once.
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
          "sticky bottom-0 z-10 flex flex-col gap-2 border-t bg-background pt-3 safe-area-footer-compact",
        className
      )}
    >
      <div
        className={visible ? "flex flex-wrap items-center gap-3" : "contents"}
      >
        <p
          role="status"
          aria-live="polite"
          className={
            visible ? "min-w-0 flex-1 text-sm text-muted-foreground" : "sr-only"
          }
        >
          {summary}
        </p>
        {visible ? (
          <div
            role="group"
            aria-label={t("settings.saveBar.label")}
            className="flex flex-1 justify-end gap-2 sm:flex-none"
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
 * A list of records inside Settings (locations, sessions, members): records
 * divided by hairlines, each with optional media, title, description and
 * actions, with no outer lines (the group heading's hairline is enough).
 * Pass `SettingsListItem` children. Built from the `Item` parts on plain list
 * rows so the rows align with `SettingsRow` and keep list roles.
 */
export function SettingsList({
  className,
  ...props
}: Omit<ComponentProps<"div">, "role">) {
  return (
    <div
      role="list"
      data-slot="settings-list"
      className={cn("flex w-full flex-col divide-y", className)}
      {...props}
    />
  )
}

/** One record in a `SettingsList`, laid out like an `Item` row. */
export function SettingsListItem({
  media,
  title,
  description,
  actions,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "title" | "role"> & {
  media?: ReactNode
  title: ReactNode
  description?: ReactNode
  /** Row actions at the end, such as Sign out or a DropdownMenu. */
  actions?: ReactNode
}) {
  return (
    <div
      role="listitem"
      data-slot="settings-list-item"
      className={cn(
        "flex min-h-11 w-full flex-wrap items-center gap-3 py-3 text-sm first:pt-0 last:pb-0",
        className
      )}
      {...props}
    >
      {media ? <ItemMedia>{media}</ItemMedia> : null}
      <ItemContent className="min-w-0">
        <ItemTitle variant="multiline">{title}</ItemTitle>
        {description ? (
          <ItemDescription variant="multiline">{description}</ItemDescription>
        ) : null}
        {children}
      </ItemContent>
      {actions ? <ItemActions>{actions}</ItemActions> : null}
    </div>
  )
}
