import { toast } from "@/lib/toast"

import { translate, type Translate } from "@/lib/i18n/i18n"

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
