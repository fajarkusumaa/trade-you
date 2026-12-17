import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";

export interface OandaCredentials {
  token: string;
  accountId: string;
}

const DATA_DIR = path.join(process.cwd(), ".data");
const CREDS_FILE = path.join(DATA_DIR, "oanda.json");

export function isMockMode(): boolean {
  return process.env.TRADEYOU_MOCK === "1";
}

/** Reads credentials at request time: `.data/oanda.json` first, then env vars. Never log the token. */
export async function getCredentials(): Promise<OandaCredentials | null> {
  try {
    const raw = await fs.readFile(CREDS_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<OandaCredentials>;
    if (typeof parsed.token === "string" && parsed.token && typeof parsed.accountId === "string" && parsed.accountId) {
      return { token: parsed.token, accountId: parsed.accountId };
    }
  } catch {
    // missing or unreadable file: fall back to env
  }
  const token = process.env.OANDA_API_TOKEN?.trim();
  const accountId = process.env.OANDA_ACCOUNT_ID?.trim();
  if (token && accountId) return { token, accountId };
  return null;
}

export async function saveCredentials(creds: OandaCredentials): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  await fs.writeFile(CREDS_FILE, JSON.stringify(creds, null, 2), { encoding: "utf8", mode: 0o600 });
  // writeFile's mode only applies on creation; enforce it for existing files too.
  await fs.chmod(CREDS_FILE, 0o600);
}
