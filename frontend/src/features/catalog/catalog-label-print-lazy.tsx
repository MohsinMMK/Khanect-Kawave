import {
  Component,
  lazy,
  Suspense,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react"

import { useQuery } from "@tanstack/react-query"

import { ErrorAlert } from "@/components/query-state"
import { fetchLabelPrinters } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"

function lazyLabels() {
  return {
    Print: lazy(() =>
      import("./catalog-label-print").then((module) => ({
        default: module.CatalogLabelPrint,
      }))
    ),
    Sample: lazy(() =>
      import("./catalog-label-print").then((module) => ({
        default: module.CatalogLabelSample,
      }))
    ),
  }
}

// React remembers a failed load, so trying again needs new lazy components.
let labels = lazyLabels()

/**
 * Keeps a failed load here: without it the router replaces the whole page,
 * and with it the form being typed.
 */
class LabelLoadBoundary extends Component<
  {
    onFailed?: () => void
    fallback: (retry: () => void, error: unknown) => ReactNode
    children: () => ReactNode
  },
  { failed: boolean; error: unknown }
> {
  state = { failed: false, error: undefined as unknown }

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error }
  }

  componentDidCatch() {
    labels = lazyLabels()
    this.props.onFailed?.()
  }

  render() {
    if (!this.state.failed) return this.props.children()
    return this.props.fallback(
      () => this.setState({ failed: false, error: undefined }),
      this.state.error
    )
  }
}

type LabelPrintProps = ComponentProps<ReturnType<typeof lazyLabels>["Print"]>

/**
 * The sheet with the shop's label printers, whose rolls are its first sizes.
 * Until they load, or if they cannot, the ready-made sizes still print.
 */
function LabelPrintWithPrinters(props: Omit<LabelPrintProps, "labelPrinters">) {
  const printers = useQuery({
    queryKey: keys.labelPrinters,
    queryFn: fetchLabelPrinters,
    staleTime: 60_000,
  })
  return (
    <labels.Print
      {...props}
      labelPrinters={printers.isError ? [] : printers.data}
    />
  )
}

/**
 * The label sheet and its barcode encoder, loaded the first time it opens and
 * kept after that, so it can close with its usual motion. A failed load closes
 * it with a message; opening it again tries again.
 */
export function CatalogLabelPrint(
  props: Omit<LabelPrintProps, "labelPrinters">
) {
  const [opened, setOpened] = useState(props.open)
  if (props.open && !opened) setOpened(true)
  if (!opened) return null
  return (
    <LabelLoadBoundary
      fallback={() => null}
      onFailed={() => {
        setOpened(false)
        props.onOpenChange(false)
        toast.error("Labels could not load.", {
          description: "Check the connection and try again.",
        })
      }}
    >
      {() => (
        <Suspense fallback={null}>
          <LabelPrintWithPrinters {...props} />
        </Suspense>
      )}
    </LabelLoadBoundary>
  )
}

type LabelSampleProps = ComponentProps<ReturnType<typeof lazyLabels>["Sample"]>

/** The preview with the shop's printer rolls among its sizes, once known. */
function LabelSampleWithPrinters(
  props: Omit<LabelSampleProps, "labelPrinters">
) {
  const printers = useQuery({
    queryKey: keys.labelPrinters,
    queryFn: fetchLabelPrinters,
    staleTime: 60_000,
  })
  return (
    <labels.Sample
      {...props}
      labelPrinters={printers.isError ? [] : printers.data}
    />
  )
}

/** The label preview and its size choice, loaded when it is shown. */
export function CatalogLabelSample(
  props: Omit<LabelSampleProps, "labelPrinters">
) {
  return (
    <LabelLoadBoundary
      fallback={(retry, error) => (
        <ErrorAlert
          error={error}
          title="Label preview could not load."
          recovery="Check the connection and try again."
          onRetry={retry}
        />
      )}
    >
      {() => (
        <Suspense fallback={null}>
          <LabelSampleWithPrinters {...props} />
        </Suspense>
      )}
    </LabelLoadBoundary>
  )
}
