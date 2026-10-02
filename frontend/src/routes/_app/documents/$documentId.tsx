import { createFileRoute } from "@tanstack/react-router"

import { DocumentPage } from "@/features/documents/document-page"
import { prefetchDocument } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/documents/$documentId")({
  loader: ({ context, params }) =>
    prefetchDocument(context.queryClient, params.documentId),
  component: DocumentPage,
})
