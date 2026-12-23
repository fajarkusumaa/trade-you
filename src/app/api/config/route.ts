import { connection, type NextRequest } from "next/server";
import type { ConfigSaveResult, ConfigStatus } from "@/lib/types";
import { brokerKind } from "@/lib/server/broker";
import { getCredentials, saveCredentials } from "@/lib/server/credentials";
import { mt5Health } from "@/lib/server/mt5";
import { getAccountSummary, OandaError } from "@/lib/server/oanda";
import { json } from "@/lib/server/http";

export async function GET() {
  await connection();
  const kind = brokerKind();
  if (kind === "mock") {
    return json<ConfigStatus>({
      configured: true,
      environment: "practice",
      accountId: "101-001-0000000-001",
      mock: true,
      broker: "oanda",
    });
  }
  if (kind === "mt5") {
    const h = await mt5Health();
    const base = { environment: "practice", mock: false, broker: "mt5" } as const;
    if (!h.ok) return json<ConfigStatus>({ ...base, configured: false, error: h.error ?? "MT5 is not available" });
    const serverName = [h.company, h.server].filter(Boolean).join(" · ");
    if (!h.demo && process.env.MT5_ALLOW_REAL !== "1") {
      return json<ConfigStatus>({
        ...base,
        configured: false,
        accountId: h.login,
        serverName,
        error: "MT5 is logged in to a real-money account. Log in to a demo account instead.",
      });
    }
    return json<ConfigStatus>({
      ...base,
      configured: true,
      accountId: h.login,
      serverName,
      ...(h.warning ? { warning: h.warning } : {}),
    });
  }
  const creds = await getCredentials();
  return json<ConfigStatus>({
    configured: creds !== null,
    environment: "practice",
    ...(creds ? { accountId: creds.accountId } : {}),
    mock: false,
    broker: "oanda",
  });
}

const fail = (error: string, httpStatus: number, status?: number) =>
  json<ConfigSaveResult & { error: string }>({ ok: false, error, ...(status ? { status } : {}) }, httpStatus);

export async function POST(request: NextRequest) {
  const kind = brokerKind();
  // Mock mode never contacts OANDA and never overwrites real credentials.
  if (kind === "mock") return json<ConfigSaveResult>({ ok: true });
  if (kind === "mt5") return fail("MT5 uses the account logged in to the terminal; there is nothing to save", 400);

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
