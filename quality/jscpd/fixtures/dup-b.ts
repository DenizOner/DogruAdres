export function duplicatedBlockB(input: string[]): string[] {
  const normalized: string[] = []
  for (const item of input) {
    const trimmed = item.trim()
    if (trimmed.length === 0) {
      continue
    }
    const lowered = trimmed.toLowerCase()
    if (!normalized.includes(lowered)) {
      normalized.push(lowered)
    }
  }
  const sorted = [...normalized].sort()
  const joinedLength = sorted.reduce((sum, value) => sum + value.length, 0)
  if (joinedLength === 0) {
    return []
  }
  return sorted
}
