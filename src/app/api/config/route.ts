import { connection, type NextRequest } from "next/server";
import type { ConfigSaveResult, ConfigStatus } from "@/lib/types";
import { getCredentials, isMockMode, saveCredentials } from "@/lib/server/credentials";
import { getAccountSummary, OandaError } from "@/lib/server/oanda";
import { json } from "@/lib/server/http";

export async function GET() {
  await connection();
  if (isMockMode()) {
    return json<ConfigStatus>({ configured: true, environment: "practice", accountId: "101-001-0000000-001", mock: true });
  }
  const creds = await getCredentials();
  return json<ConfigStatus>({
    configured: creds !== null,
    environment: "practice",
    ...(creds ? { accountId: creds.accountId } : {}),
    mock: false,
  });
}

const fail = (error: string, httpStatus: number, status?: number) =>
  json<ConfigSaveResult & { error: string }>({ ok: false, error, ...(status ? { status } : {}) }, httpStatus);

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail("Invalid JSON body", 400);
  }
  const { token, accountId } = (body ?? {}) as { token?: unknown; accountId?: unknown };
  if (typeof token !== "string" || !token.trim()) return fail("API token is required", 400);
  if (typeof accountId !== "string" || !accountId.trim()) return fail("Account ID is required", 400);
  if (!/^[\w-]+$/.test(accountId.trim())) return fail("Account ID has an invalid format", 400);

  // Mock mode never contacts OANDA and never overwrites real credentials.
  if (isMockMode()) return json<ConfigSaveResult>({ ok: true });

  const creds = { token: token.trim(), accountId: accountId.trim() };
  try {
    await getAccountSummary(creds);
  } catch (e) {
    if (e instanceof OandaError) {
      if (e.status === 401) return fail("Invalid or expired token (401)", 400, 401);
      if (e.status === 403) return fail("Token has no access to this account (403)", 400, 403);
      if (e.status === 404 || e.status === 400) return fail(`Account not found (${e.status})`, 400, e.status);
      return fail(e.message, 502, e.status);
    }
    return fail("Could not reach OANDA", 502);
  }
  try {
    await saveCredentials(creds);
  } catch {
    return fail("Could not save credentials on the server", 500);
  }
  return json<ConfigSaveResult>({ ok: true });
}
