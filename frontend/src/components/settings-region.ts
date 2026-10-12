/**
 * The preview region named by the Settings row holding `target`
 * (`SettingsRow highlight`), so a page can highlight that part of its preview
 * while focus is inside the row.
 */
export function settingsRegionOf(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null
  return (
    target
      .closest<HTMLElement>("[data-settings-region]")
      ?.getAttribute("data-settings-region") || null
  )
}
