import { useQuery } from "@tanstack/react-query"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { fetchHealth, fetchReady } from "@/lib/api"
import { SectionTitle } from "@/components/workspace-heading"

export function ApiStatus() {
  const health = useQuery({
    queryKey: ["api", "health"],
    queryFn: fetchHealth,
    retry: false,
  })
  const ready = useQuery({
    queryKey: ["api", "ready"],
    queryFn: fetchReady,
    retry: false,
  })

  return (
    <section
      aria-labelledby="api-status-heading"
      className="flex flex-col gap-3"
    >
      <div className="max-w-prose">
        <SectionTitle id="api-status-heading">API status</SectionTitle>
        <p className="mt-1 text-sm text-foreground/80">
          Checks the configured <code>/api</code> connection and database
          readiness. These probes do not read or change shop records.
        </p>
      </div>
      {health.isPending || ready.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-16 w-full max-w-xl" />
          <Skeleton className="h-16 w-full max-w-xl" />
        </div>
      ) : null}
      {health.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Health unreachable</AlertTitle>
          <AlertDescription>
            {health.error instanceof Error
              ? health.error.message
              : "Health request failed"}
            . Start the Rust API locally, then use Check again.
          </AlertDescription>
        </Alert>
      ) : null}
      {health.data ? (
        <Alert>
          <AlertTitle>
            <span className="flex items-center gap-2">
              Process health
              <Badge variant="secondary">{health.data.status}</Badge>
            </span>
          </AlertTitle>
          <AlertDescription>
            Service {health.data.service}. Process up is not the same as
            database ready.
          </AlertDescription>
        </Alert>
      ) : null}
      {ready.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Readiness unreachable</AlertTitle>
          <AlertDescription>
            {ready.error instanceof Error
              ? ready.error.message
              : "Ready request failed"}
          </AlertDescription>
        </Alert>
      ) : null}
      {health.isError || ready.isError ? (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={health.isFetching || ready.isFetching}
            onClick={() => {
              void health.refetch()
              void ready.refetch()
            }}
          >
            {health.isFetching || ready.isFetching
              ? "Checking…"
              : "Check again"}
          </Button>
        </div>
      ) : null}
      {ready.data ? (
        <Alert variant={ready.data.ready ? "default" : "destructive"}>
          <AlertTitle>
            <span className="flex items-center gap-2">
              Database readiness
              <Badge variant={ready.data.ready ? "secondary" : "outline"}>
                {ready.data.database}
              </Badge>
            </span>
          </AlertTitle>
          <AlertDescription>
            {ready.data.ready
              ? "PostgreSQL accepted a probe query. No business schema is claimed."
              : "Missing or unreachable PostgreSQL is not ready. Configure DATABASE_URL only for local probes."}
          </AlertDescription>
        </Alert>
      ) : null}
    </section>
  )
}
