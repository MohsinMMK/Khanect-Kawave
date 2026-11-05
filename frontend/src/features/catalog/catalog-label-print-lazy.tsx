import {
  Component,
  lazy,
  Suspense,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react"

import { ErrorAlert } from "@/components/query-state"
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

/**
 * The label sheet and its barcode encoder, loaded the first time it opens and
 * kept after that, so it can close with its usual motion. A failed load closes
 * it with a message; opening it again tries again.
 */
export function CatalogLabelPrint(
  props: ComponentProps<ReturnType<typeof lazyLabels>["Print"]>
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
          <labels.Print {...props} />
        </Suspense>
      )}
    </LabelLoadBoundary>
  )
}

/** The label preview, loaded when it is shown. */
export function CatalogLabelSample(
  props: ComponentProps<ReturnType<typeof lazyLabels>["Sample"]>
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
          <labels.Sample {...props} />
        </Suspense>
      )}
    </LabelLoadBoundary>
  )
}
