export interface PlayerPosition {
  x: number;
  y: number;
  z: number;
  yaw: number;
  filename?: string;
}

export interface MapInfo {
  name: string;
  normalizedName: string;
  id?: string;
}

export interface TaskObjective {
  type?: string;
  description?: string;
  maps?: { name: string; normalizedName: string }[];
  zones?: { position?: { x: number; y: number; z: number } }[];
}

export interface TaskInfo {
  id?: string;
  name: string;
  objectives?: TaskObjective[];
}