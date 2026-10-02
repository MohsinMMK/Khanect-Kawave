import { Spinner } from "@/components/ui/spinner"

export function RoutePending() {
  return (
    <div
      className="flex min-h-40 min-w-0 flex-col items-center justify-center"
      role="status"
    >
      <Spinner className="size-6" />
      <span className="sr-only">Loading</span>
    </div>
  )
}
