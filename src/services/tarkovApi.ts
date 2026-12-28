import { MapInfo, TaskInfo } from "../types";

const BASE_URL = "https://json.tarkov.dev";

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(`${BASE_URL}/${path}`);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ao buscar ${path}`);
  }
  return response.json();
}

export async function fetchTarkovData(): Promise<{
  maps: MapInfo[];
  tasks: TaskInfo[];
}> {
  const [mapsData, tasksData] = await Promise.all([
    fetchJson<any>("regular/maps"),
    fetchJson<any>("regular/tasks"),
  ]);

  const maps: MapInfo[] = Array.isArray(mapsData)
    ? mapsData
    : mapsData?.maps ?? [];
  const tasks: TaskInfo[] = Array.isArray(tasksData)
    ? tasksData
    : tasksData?.tasks ?? [];

  return { maps, tasks };
}