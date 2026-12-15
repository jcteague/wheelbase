# Contract: positions:create-pmcc (amended)

## Purpose

Records a new PMCC and returns, among its existing fields, the position's list row; this story
makes that row carry the same `ivr` a `positions:list` refetch would return.

## Request

```typescript
// CreatePmccPositionPayloadSchema — unchanged.
```

## Response (success)

```typescript
// CreatePmccPositionResult — unchanged except that listItem (PmccListItem | null) now includes
{
  listItem: {
    // …every existing PmccListItem field…
    ivr: IvRankPair // see contracts/positions-list.md
  } | null
}
```

`useCreatePmccPosition` inserts `listItem` into the cached list without a refetch, so the row
must match the list's own. The handler reads the clock once and passes
`{ today: etDateOf(now), now, runState }`; `createPmccPosition` keeps `{ today }` for its
date rules and hands `{ now, runState }` to `readPmccListItem`.

## Error codes

| field | code | message                                                                                   |
| ----- | ---- | ----------------------------------------------------------------------------------------- |
| —     | —    | No story-specific errors. Existing create validation and the standard envelope unchanged. |

## Source

- Handler: `src/main/ipc/positions.ts` (`positions:create-pmcc`)
- Service: `src/main/services/create-pmcc-position.ts` (`createPmccPosition`)
- Service: `src/main/services/list-positions.ts` (`readPmccListItem`)
