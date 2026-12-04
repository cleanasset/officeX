import { fetchDbFromCloud, persistDbToCloud } from "./cloud-db-sync";

function buildKey(namespace: string, orgId: string): string {
  const safeOrg = (orgId || "unscoped").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return `ox_${namespace}:${safeOrg}`;
}

export async function readOrgKv<T>(namespace: string, orgId: string, fallback: T): Promise<T> {
  if (!orgId) return JSON.parse(JSON.stringify(fallback));
  const data = await fetchDbFromCloud(buildKey(namespace, orgId));
  if (data === null || data === undefined) {
    return JSON.parse(JSON.stringify(fallback));
  }
  return data as T;
}

export async function writeOrgKv<T>(namespace: string, orgId: string, value: T): Promise<void> {
  if (!orgId) return;
  await persistDbToCloud(value, buildKey(namespace, orgId));
}

export async function readPlatformKv<T>(key: string, fallback: T): Promise<T> {
  const data = await fetchDbFromCloud(`ox_platform:${key}`);
  if (data === null || data === undefined) {
    return JSON.parse(JSON.stringify(fallback));
  }
  return data as T;
}

export async function writePlatformKv<T>(key: string, value: T): Promise<void> {
  await persistDbToCloud(value, `ox_platform:${key}`);
}
