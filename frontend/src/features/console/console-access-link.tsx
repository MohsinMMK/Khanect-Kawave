import { Link } from "@tanstack/react-router"

import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"

import { useT } from "@/lib/i18n/i18n"

import { useHasConsole } from "./console-api"

/**
 * On the waiting page, the product owner's way to the Console, which stays
 * open while their own shop waits. Nothing shows for anyone else.
 */
export function ConsoleAccessLink() {
  const t = useT()
  const hasConsole = useHasConsole()
  if (!hasConsole) return null
  return (
    <Item variant="outline" size="sm">
      <ItemContent>
        <ItemTitle>{t("console.title")}</ItemTitle>
        <ItemDescription>{t("console.access.note")}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button
          role="link"
          nativeButton={false}
          variant="outline"
          render={<Link to="/console" />}
        >
          {t("console.access.open")}
        </Button>
      </ItemActions>
    </Item>
  )
}
