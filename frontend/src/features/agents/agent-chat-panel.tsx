import { useEffect, useRef } from "react"
import { Cancel01Icon, Maximize01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { HEADER_BAND_TITLE, HeaderBand } from "@/components/header-band"
import { Button } from "@/components/ui/button"
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useMinWidth } from "@/hooks/use-min-width"
import { useT } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"

import { AgentConversation, FavouriteButton } from "./agent-chat"
import {
  AGENT_PANEL_MIN_WIDTH,
  type AgentChatControl,
  type AgentChatTarget,
} from "./agent-chat-provider"
import { agentChatKey, agentsQueryOptions, fetchAgentChat } from "./agents-api"
import { listedAgents } from "./agents-model"
import { useAgentsMessages } from "./use-agents-messages"

/**
 * The chat beside the page (owner approval, 12 Dec 2026): 460px at the end
 * of the frame from 1024px, so the page reflows beside it and stays usable,
 * and a full-screen drawer below that. It stays open while staff move
 * between pages; Close or Open full width ends it.
 */
export function AgentChatPanel({
  control,
  target,
}: {
  control: AgentChatControl
  target: AgentChatTarget
}) {
  // The shell's margin for the panel starts at the same width (`lg`).
  const wide = useMinWidth(AGENT_PANEL_MIN_WIDTH)
  const ready = useAgentsMessages()
  const body = ready ? (
    <PanelBody control={control} target={target} wide={wide} />
  ) : (
    <PanelSkeleton />
  )
  if (wide) {
    return (
      <aside
        data-slot="agent-chat-panel"
        aria-labelledby="agent-chat-panel-title"
        className="no-print fixed inset-y-0 end-0 z-20 flex w-(--app-aside-width) flex-col border-s bg-background md:end-2 md:top-2 md:bottom-2"
      >
        {body}
      </aside>
    )
  }
  return (
    <Drawer open onOpenChange={(open) => (open ? null : control.close())}>
      <DrawerContent size="full" fill printHidden>
        <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      </DrawerContent>
    </Drawer>
  )
}

function PanelSkeleton() {
  return (
    <div className="flex flex-col gap-4 p-4" aria-busy="true">
      <Skeleton className="h-6 w-1/2" />
      <Skeleton className="h-24 w-full" />
    </div>
  )
}

function PanelBody({
  control,
  target,
  wide,
}: {
  control: AgentChatControl
  target: AgentChatTarget
  wide: boolean
}) {
  const t = useT()
  const agents = useQuery(agentsQueryOptions())
  const agent = listedAgents(agents.data).find(
    (entry) => entry.id === target.agentId
  )
  // The same read as the conversation's, for the title and the favourite.
  const chat = useQuery({
    queryKey: agentChatKey(target.chatId ?? ""),
    queryFn: ({ signal }) => fetchAgentChat(target.chatId!, signal),
    enabled: Boolean(target.chatId),
  })
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // A chat opened from a button takes the cursor to its message box.
  useEffect(() => {
    inputRef.current?.focus()
  }, [target.agentId])
  // An agent that went to Trash or was switched off closes its chat.
  const agentGone = agents.isSuccess && (!agent || !agent.enabled)
  useEffect(() => {
    if (agentGone) control.close()
  }, [agentGone, control])

  const title = target.chatId
    ? (chat.data?.chat.title ?? t("agents.chat.untitled"))
    : t("agents.newChat")
  const TitleTag = wide ? "h2" : DrawerTitle

  return (
    <>
      <HeaderBand className="ps-4 pe-2">
        <TitleTag
          id="agent-chat-panel-title"
          className={cn(HEADER_BAND_TITLE, "flex min-w-0 flex-1 gap-2")}
        >
          <span className="shrink-0 font-normal text-muted-foreground">
            {agent?.name ?? t("agents.title")}
          </span>
          <span aria-hidden="true" className="text-muted-foreground">
            /
          </span>
          <span className="truncate">{title}</span>
        </TitleTag>
        {target.chatId && chat.data ? (
          <FavouriteButton
            chatId={target.chatId}
            favourite={chat.data.chat.favourite}
            iconOnly
          />
        ) : null}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("agents.chat.openFull")}
                render={
                  <Link
                    to="/agents"
                    search={{
                      agent: target.agentId,
                      chat: target.chatId ?? undefined,
                    }}
                    onClick={control.close}
                  />
                }
              />
            }
          >
            <HugeiconsIcon icon={Maximize01Icon} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent>{t("agents.chat.openFull")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("agents.chat.close")}
                onClick={control.close}
              />
            }
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent>{t("agents.chat.close")}</TooltipContent>
        </Tooltip>
      </HeaderBand>
      {agent ? (
        <AgentConversation
          key={`${agent.id}:${target.chatId ?? "new"}`}
          agent={agent}
          chatId={target.chatId}
          onChatChange={control.showChat}
          layout="panel"
          inputRef={inputRef}
        />
      ) : agents.isPending ? (
        <PanelSkeleton />
      ) : null}
    </>
  )
}
