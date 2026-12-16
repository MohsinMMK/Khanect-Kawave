import { useState } from "react"

import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { utcToShopWall } from "@/lib/shop-time"

import { greetingKey } from "./agents-model"

/** "Good afternoon, Sara", by the shop's hour when the screen opened. */
export function useAgentGreeting(): string {
  const t = useT()
  const { user } = useAuth()
  const [hour] = useState(() => Number(utcToShopWall(new Date()).slice(11, 13)))
  const name =
    user?.identity?.display_name?.trim().split(/\s+/)[0] || user?.username
  return name ? t(greetingKey(hour), { name }) : t("agents.greeting.noName")
}
