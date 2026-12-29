export interface PlayerPosition {
  x: number;
  y: number;
  z: number;
  yaw: number;
  filename?: string;
}

export interface MapInfo {
  name: string;
  normalizedName?: string;
}

export interface TaskObjectiveCoord {
  x: number;
  y?: number;
  z: number;
}

export interface TaskObjective {
  id?: string;
  description?: string;
  type?: string;
  maps?: MapInfo[];
  zones?: Array<{
    map?: MapInfo;
    outline?: TaskObjectiveCoord[];
    position?: TaskObjectiveCoord;
  }>;
  possibleLocations?: Array<{
    map?: MapInfo;
    positions?: TaskObjectiveCoord[];
  }>;
}

export interface TaskInfo {
  id?: string;
  name: string;
  trader?: { name?: string };
  map?: MapInfo | null;
  objectives?: TaskObjective[];
}

export interface MapMarker {
  id: string;
  label: string;
  x: number;
  z: number;
  mapNormalizedName?: string;
}
export type ExtractFaction = "pmc" | "scav" | "shared" | "transit";

export interface MapExtract {
  id: string;
  name: string;
  faction: ExtractFaction;
  x: number;
  y: number;
  z: number;
}
