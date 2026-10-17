import { createFileRoute } from "@tanstack/react-router"

import { ConsoleHome } from "@/features/console/console-home"

export const Route = createFileRoute("/console/")({ component: ConsoleHome })
