import { HugeiconsIcon } from "@hugeicons/react"
import { KeyboardIcon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { usesCommandKey } from "./use-editor-shortcuts"

/** The modifier label for this platform: ⌘ on Apple devices, else Ctrl. */
function modifierLabel(): string {
  return usesCommandKey() ? "⌘" : "Ctrl"
}

/**
 * Desktop-only list of the document editor shortcuts (hidden on phones,
 * which have no physical keyboard by default). `primaryLabel` names the
 * editor's primary action, for example “Review invoice”.
 */
export function EditorShortcutsHelp({
  primaryLabel,
}: {
  primaryLabel: string
}) {
  const mod = modifierLabel()
  const rows: { label: string; keys: string[][] }[] = [
    { label: "Find or scan an item", keys: [["/"]] },
    { label: "Search & actions", keys: [[mod, "K"]] },
    { label: primaryLabel, keys: [[mod, "Enter"]] },
    { label: "Save now", keys: [[mod, "S"]] },
    { label: "Clear the item search", keys: [["Esc"]] },
  ]
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Keyboard shortcuts"
            className="max-md:hidden"
          />
        }
      >
        <HugeiconsIcon icon={KeyboardIcon} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end" printHidden>
        <PopoverHeader>
          <PopoverTitle variant="compact">Keyboard shortcuts</PopoverTitle>
        </PopoverHeader>
        <dl className="flex flex-col gap-2">
          {rows.map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-3"
            >
              <dt className="min-w-0">{row.label}</dt>
              <dd className="flex shrink-0 items-center gap-1.5">
                {row.keys.map((combo, index) => (
                  <span
                    key={combo.join("+")}
                    className="flex items-center gap-1.5"
                  >
                    {index > 0 ? (
                      <span className="text-xs text-muted-foreground">or</span>
                    ) : null}
                    <KbdGroup>
                      {combo.map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                      ))}
                    </KbdGroup>
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )
}
