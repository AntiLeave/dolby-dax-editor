export function fieldDomId(key: string): string {
  return `field-${encodeURIComponent(key)}`;
}

export function shortValue(raw: string | undefined, maxLength = 26): string {
  if (raw === undefined) return "";
  if (raw.length <= maxLength) return raw;
  if (raw.includes(",")) {
    const parts = raw.split(",");
    if (parts.length > 4) {
      const compact = `${parts.slice(0, 2).join(",")},…(${parts.length}项)`;
      if (compact.length <= maxLength) return compact;
      return `${parts[0]},…(${parts.length}项)`;
    }
  }
  return `${raw.slice(0, Math.max(0, maxLength - 1))}…`;
}

export function arrayLength(raw: string): number {
  return raw.split(",").length;
}
