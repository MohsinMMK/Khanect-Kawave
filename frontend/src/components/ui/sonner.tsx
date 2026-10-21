import { Toaster as Sonner, type ToasterProps } from "sonner"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  CheckmarkCircle02Icon,
  InformationCircleIcon,
  Alert02Icon,
  MultiplicationSignCircleIcon,
  Loading03Icon,
} from "@hugeicons/core-free-icons"

import { useTheme } from "@/components/theme-provider"
import { useToastClearance } from "@/components/toast-clearance"

// Space between a sheet header's bottom edge and the first toast.
const TOAST_GAP_PX = 8

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme } = useTheme()
  // Below an open sheet's header, else Sonner's own edge gaps.
  const clearance = useToastClearance()

  return (
    <Sonner
      // Top right, clear of the Save and Continue buttons at a sheet's foot
      // (owner decision, 21 Oct 2026); phones show it across the top.
      position="top-right"
      offset={clearance ? { top: clearance + TOAST_GAP_PX } : undefined}
      mobileOffset={clearance ? { top: clearance + TOAST_GAP_PX } : undefined}
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: (
          <HugeiconsIcon
            icon={CheckmarkCircle02Icon}
            strokeWidth={2}
            className="size-4"
          />
        ),
        info: (
          <HugeiconsIcon
            icon={InformationCircleIcon}
            strokeWidth={2}
            className="size-4"
          />
        ),
        warning: (
          <HugeiconsIcon
            icon={Alert02Icon}
            strokeWidth={2}
            className="size-4"
          />
        ),
        error: (
          <HugeiconsIcon
            icon={MultiplicationSignCircleIcon}
            strokeWidth={2}
            className="size-4"
          />
        ),
        loading: (
          <HugeiconsIcon
            icon={Loading03Icon}
            strokeWidth={2}
            className="size-4 animate-spin"
          />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
