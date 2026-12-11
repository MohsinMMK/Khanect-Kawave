import type { Job } from "@/lib/types"

/** People per job from any list of people with a job. */
export function countJobs<T>(
  people: readonly T[],
  jobOfPerson: (person: T) => Job
): Partial<Record<Job, number>> {
  const counts: Partial<Record<Job, number>> = {}
  for (const person of people) {
    const job = jobOfPerson(person)
    counts[job] = (counts[job] ?? 0) + 1
  }
  return counts
}
