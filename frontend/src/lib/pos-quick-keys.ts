import type { Translate } from "@/lib/i18n/i18n"
import { characterCount, hasControlCharacter } from "@/lib/profile-api"
import type { PosQuickKey, PosQuickKeyPage } from "@/lib/types"

/** The server's limits (`backend/src/domain/pos_quick_keys.rs`). */
export const QUICK_KEY_MAX_PAGES = 8
export const QUICK_KEY_MAX_PER_PAGE = 48
export const QUICK_KEY_PAGE_NAME_MAX = 24

/** A key's identity, unique within one page. */
export function quickKeyId(key: Pick<PosQuickKey, "kind" | "id">) {
  return `${key.kind}:${key.id}`
}

/** What a save sends: names trimmed, keys as references. */
export function quickKeyLayoutBody(pages: readonly PosQuickKeyPage[]) {
  return pages.map((page) => ({
    name: page.name.trim(),
    keys: page.keys.map(({ kind, id }) => ({ kind, id })),
  }))
}

/** Why a page name cannot be saved, checked the way the server checks it. */
export function quickKeyPageNameError(
  pages: readonly PosQuickKeyPage[],
  index: number,
  t: Translate
): string | undefined {
  const name = pages[index].name.trim()
  const length = characterCount(name)
  if (length < 1 || length > QUICK_KEY_PAGE_NAME_MAX)
    return t("settings.quickKeys.nameLength", { max: QUICK_KEY_PAGE_NAME_MAX })
  if (hasControlCharacter(name)) return t("settings.quickKeys.nameHidden")
  const folded = name.toLocaleLowerCase()
  const taken = pages.some(
    (page, other) =>
      other !== index && page.name.trim().toLocaleLowerCase() === folded
  )
  return taken ? t("settings.quickKeys.nameTaken") : undefined
}
