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
  optional?: boolean;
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

/** Retorno de `get_watch_status` (lib.rs). */
export interface WatchStatus {
  screenshotsDir: string | null;
  screenshotsDirFound: boolean;
  logsDir: string | null;
  logFile: string | null;
  lastMapId: string | null;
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
