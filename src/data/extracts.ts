import type { MapExtract } from "../types";

/** "pmc"/"scav" mostram as da facção + as compartilhadas + os transits. */
export type ExtractFilter = "all" | "pmc" | "scav" | "off";

export function filterExtracts(
  list: MapExtract[] | undefined,
  filter: ExtractFilter
): MapExtract[] {
  if (!list || filter === "off") return [];
  if (filter === "all") return list;
  return list.filter(
    (e) => e.faction === filter || e.faction === "shared" || e.faction === "transit"
  );
}
