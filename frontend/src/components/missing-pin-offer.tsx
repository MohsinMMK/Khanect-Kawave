import { useEffect } from "react"

import { useNavMemory } from "@/components/nav-memory"
import { useNavPinActions } from "@/components/nav-pin-actions"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n/i18n"

/**
 * Under a record's "not found" message (a definite 404, 9 Dec 2026): the
 * record leaves Recent, and a pin to it can be removed from here. Nothing
 * checks pins in the background; this shows only when one is opened.
 */
export function MissingPinOffer({ href }: { href: string }) {
  const t = useT()
  const { isPinned, forgetRecent } = useNavMemory()
  const pins = useNavPinActions()
  useEffect(() => {
    forgetRecent(href)
  }, [forgetRecent, href])
  if (!isPinned(href)) return null
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
      <p>{t("shell.pinMissing")}</p>
      <Button variant="outline" size="sm" onClick={() => pins.unpin(href)}>
        {t("shell.pinRemove")}
      </Button>
    </div>
  )
}
