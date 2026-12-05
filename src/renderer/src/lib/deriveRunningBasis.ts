type SnapshotInput = { snapshotAt: string; basisPerShare: string }
type EnrichedLeg<T> = T & { runningCostBasis: string | null }

/**
 * The snapshot's trade date: the first ten characters of snapshotAt are the date makeSnapshotAt
 * wrote literally (not an instant), so no time-zone conversion applies.
 */
function snapshotEventDate(snapshot: SnapshotInput): string {
  return snapshot.snapshotAt.slice(0, 10)
}

function isRollFrom<T extends { legRole?: string }>(leg: T): boolean {
  return leg.legRole === 'ROLL_FROM'
}

type DayResult<T> = {
  enriched: Array<EnrichedLeg<T>>
  finalBasis: string | null
}

function assignDaySnapshots<T extends { fillDate: string; legRole?: string }>(
  dayLegs: T[],
  daySnapshots: SnapshotInput[],
  lastBasis: string | null
): DayResult<T> {
  const eligibleCount = dayLegs.filter((leg) => !isRollFrom(leg)).length
  let currentBasis = lastBasis
  let eligibleIdx = 0

  const enriched = dayLegs.map((leg) => {
    // ROLL_FROM is the closing side of a roll — basis only changes after ROLL_TO
    // completes the atomic pair. Render the basis cell empty for ROLL_FROM.
    if (isRollFrom(leg)) {
      return { ...leg, runningCostBasis: null }
    }

    const isLastEligible = eligibleIdx === eligibleCount - 1
    const snapshotIdx = isLastEligible
      ? Math.max(eligibleIdx, daySnapshots.length - 1)
      : eligibleIdx

    if (snapshotIdx >= 0 && snapshotIdx < daySnapshots.length) {
      currentBasis = daySnapshots[snapshotIdx].basisPerShare
    }
    eligibleIdx++
    return { ...leg, runningCostBasis: currentBasis }
  })

  return { enriched, finalBasis: currentBasis }
}

/**
 * Pairs each leg with the cost basis per share in effect after it.
 *
 * `snapshots` come in `positions:get`'s `allSnapshots` order: within a trade date that is
 * recording order, and the clock time in `snapshotAt` orders nothing. Days are sorted here; a
 * stable sort keeps each day's snapshots in the order they arrived.
 */
export function deriveRunningBasis<T extends { fillDate: string }>(
  legs: T[],
  snapshots: SnapshotInput[]
): Array<EnrichedLeg<T>> {
  const sorted = [...snapshots].sort((a, b) =>
    snapshotEventDate(a).localeCompare(snapshotEventDate(b))
  )

  let si = 0
  let lastBasis: string | null = null
  let legIndex = 0
  const enriched: Array<EnrichedLeg<T>> = []

  while (legIndex < legs.length) {
    const day = legs[legIndex].fillDate
    const dayLegs: T[] = []

    while (legIndex < legs.length && legs[legIndex].fillDate === day) {
      dayLegs.push(legs[legIndex])
      legIndex += 1
    }

    while (si < sorted.length && snapshotEventDate(sorted[si]) < day) {
      lastBasis = sorted[si].basisPerShare
      si++
    }

    const daySnapshots: SnapshotInput[] = []
    while (si < sorted.length && snapshotEventDate(sorted[si]) === day) {
      daySnapshots.push(sorted[si])
      si++
    }

    // Annotated to break the inference cycle: lastBasis feeds this call and is
    // reassigned from its result inside the loop.
    const { enriched: dayEnriched, finalBasis }: DayResult<T> = assignDaySnapshots(
      dayLegs,
      daySnapshots,
      lastBasis
    )
    lastBasis = finalBasis
    enriched.push(...dayEnriched)
  }

  return enriched
}
