import { useId, type ComponentProps, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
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
import { useT } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"

/**
 * Settings rows (owner decision, 12 Oct 2026): every setting is one row with
 * its label and description at the start and its control at the end, rows
 * divided by hairlines, no Cards. Rows stack when their group is narrow.
 */

/** A titled group of rows: legend, optional description and action. */
export function SettingsGroup({
  title,
  description,
  action,
  children,
  className,
  ...props
}: Omit<ComponentProps<"fieldset">, "title"> & {
  title: ReactNode
  description?: ReactNode
  /** A small action beside the description, such as Add location. */
  action?: ReactNode
}) {
  return (
    <FieldSet
      data-slot="settings-group"
      density="compact"
      className={cn("min-w-0", className)}
      {...props}
    >
      <FieldLegend>{title}</FieldLegend>
      {description || action ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          {description ? (
            <FieldDescription className="min-w-0">
              {description}
            </FieldDescription>
          ) : (
            <span aria-hidden="true" />
          )}
          {action ? (
            <div className="flex shrink-0 flex-wrap gap-2">{action}</div>
          ) : null}
        </div>
      ) : null}
      <FieldGroup layout="rows">{children}</FieldGroup>
    </FieldSet>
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
  description?: ReactNode
  /**
   * The id of the control the label names. Without it the label is a plain
   * title and the control is named through `aria-labelledby` instead (for
   * ToggleGroup, RadioGroup and other grouped controls).
   */
  htmlFor?: string
  /** Id for the label element; generated when omitted. */
  labelId?: string
  /** Shown under the description, announced, and linked to the control. */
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
 * One setting: label and description at the start, control at the end.
 * Wide containers keep them side by side; narrow ones stack them unless the
 * row is `inline`.
 */
export function SettingsRow({
  label,
  description,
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
  const errorId = error ? `${baseId}-error` : undefined
  const describedBy =
    [descriptionId, errorId].filter(Boolean).join(" ") || undefined
  const controlProps: SettingsRowControlProps = {
    ...(htmlFor ? { id: htmlFor } : { "aria-labelledby": titleId }),
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
    ...(error ? { "aria-invalid": true as const } : {}),
  }
  return (
    <Field
      data-settings-row=""
      data-control={control}
      data-settings-region={highlight}
      data-invalid={error ? true : undefined}
      data-disabled={disabled ? true : undefined}
      orientation={inline ? "horizontal" : "responsive"}
      className={cn(
        inline
          ? "*:data-[slot=settings-row-control]:shrink-0"
          : control === "wide"
            ? "@md/field-group:*:data-[slot=settings-row-control]:max-w-md @md/field-group:*:data-[slot=settings-row-control]:flex-1"
            : "@md/field-group:*:data-[slot=settings-row-control]:w-72 @md/field-group:*:data-[slot=settings-row-control]:shrink-0",
        className
      )}
      {...props}
    >
      <FieldContent className="min-w-0">
        {htmlFor ? (
          <FieldLabel id={titleId} htmlFor={htmlFor}>
            {label}
          </FieldLabel>
        ) : (
          <FieldTitle id={titleId}>{label}</FieldTitle>
        )}
        {description ? (
          <FieldDescription id={descriptionId}>{description}</FieldDescription>
        ) : null}
        {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      </FieldContent>
      <div
        data-slot="settings-row-control"
        className={cn(
          "flex min-w-0 flex-col gap-2",
          inline && "min-h-11 justify-center md:min-h-0"
        )}
      >
        {typeof children === "function" ? children(controlProps) : children}
      </div>
    </Field>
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
 * A list of records inside Settings (locations, sessions, members): rows
 * divided by hairlines, each with optional media, title, description and
 * actions. Pass `SettingsListItem` children. Built from the `Item` parts on
 * plain list rows so the rows align with `SettingsRow` and keep list roles.
 */
export function SettingsList({
  className,
  ...props
}: Omit<ComponentProps<"div">, "role">) {
  return (
    <div
      role="list"
      data-slot="settings-list"
      className={cn("flex w-full flex-col divide-y border-y", className)}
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
        "flex min-h-11 w-full flex-wrap items-center gap-3 py-3 text-sm",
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
