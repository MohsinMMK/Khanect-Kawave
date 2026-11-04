import { toast } from "@/lib/toast"

import { translate, type Translate } from "@/lib/i18n/i18n"
import { formatCount } from "@/lib/money"

const english: Translate = (key, values) => translate("en", key, values)

/**
 * A register column hidden from its heading menu says so, with a way to
 * bring it straight back. Pass `t` where the page is translated.
 */
export function announceHiddenColumn(
  label: string,
  showAgain: () => void,
  t: Translate = english
) {
  toast(t("table.columnHidden", { label }), {
    description: t("table.columnHiddenNote"),
    action: { label: t("table.showAgain"), onClick: showAgain },
  })
}

/**
 * A register's footer line: the total, or how many rows are loaded while
 * the server has more pages.
 */
export function registerFooter(
  count: number,
  noun: { one: string; many: string },
  hasMore = false
) {
  const words = count === 1 ? noun.one : noun.many
  const figure = formatCount(count)
  return hasMore
    ? `${figure} loaded ${noun.many} · more to load`
    : `Total: ${figure} ${words}`
}
