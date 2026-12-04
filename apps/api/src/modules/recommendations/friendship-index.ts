interface Edge { requesterId: string; addresseeId: string; }

// O(E) build + O(degree(candidate)) lookup, instead of scanning E for every candidate.
export function friendshipIndex(edges: Edge[], candidateIds?: readonly string[]): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  const candidates = candidateIds ? new Set(candidateIds) : undefined;
  for (const { requesterId, addresseeId } of edges) {
    if (!candidates || candidates.has(requesterId)) {
      if (!index.has(requesterId)) index.set(requesterId, new Set());
      index.get(requesterId)!.add(addresseeId);
    }
    if (!candidates || candidates.has(addresseeId)) {
      if (!index.has(addresseeId)) index.set(addresseeId, new Set());
      index.get(addresseeId)!.add(requesterId);
    }
  }
  return index;
}
