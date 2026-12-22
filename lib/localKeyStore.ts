import { readFile, writeFile } from "fs/promises";
import { join } from "path";

const LOCAL_KEYS_PATH = join(process.cwd(), "local-api-keys.json");

export interface LocalKey {
  id: string;
  provider: string;
  api_key: string;
  base_url: string | null;
}

export function isFilesystemMode(): boolean {
  return process.env.NEXT_PUBLIC_STORAGE_MODE === "filesystem";
}

export async function getLocalKeys(): Promise<LocalKey[]> {
  try {
    const parsed = JSON.parse(await readFile(LOCAL_KEYS_PATH, "utf-8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeLocalKeys(keys: LocalKey[]): Promise<void> {
  await writeFile(LOCAL_KEYS_PATH, JSON.stringify(keys, null, 2), "utf-8");
}

export async function getLocalKey(provider: string): Promise<LocalKey | null> {
  return (await getLocalKeys()).find((k) => k.provider === provider) ?? null;
}

export async function upsertLocalKey(provider: string, apiKey: string, baseUrl?: string | null): Promise<void> {
  const keys = (await getLocalKeys()).filter((k) => k.provider !== provider);
  keys.push({ id: provider, provider, api_key: apiKey, base_url: baseUrl || null });
  await writeLocalKeys(keys);
}

export async function deleteLocalKey(provider: string): Promise<void> {
  await writeLocalKeys((await getLocalKeys()).filter((k) => k.provider !== provider));
}
