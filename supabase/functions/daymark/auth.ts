const ACCESS_COOKIE = "__Host-daymark-access";
const REFRESH_COOKIE = "__Host-daymark-refresh";
const COOKIE_ATTRIBUTES = "Path=/; Secure; HttpOnly; SameSite=Lax";
const INVALID_SESSION = new Set([400, 401, 403, 404, 422]);
const REFRESH_MAX_AGE = 14 * 24 * 60 * 60;
const AUTH_RESPONSE_LIMIT = 64_000;

type JsonObject = Record<string, unknown>;
type SessionResult = { authenticated: boolean; cookies: string[] };
type Session = { access: string; cookies: string[] };

export class AuthError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "AuthError";
  }
}

function unavailable() {
  return new AuthError(503, "Sign-in is temporarily unavailable.");
}

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function token(value: unknown): string {
  return typeof value === "string" && /^[A-Za-z0-9._~-]{1,4000}$/.test(value)
    ? value
    : "";
}

function isPublicKey(value: string): boolean {
  if (!token(value)) return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return true;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  try {
    const body = JSON.parse(
      atob(parts[1].replaceAll("-", "+").replaceAll("_", "/")),
    );
    return body.role === "anon";
  } catch {
    return false;
  }
}

function cookie(name: string, value: string, seconds: number): string {
  return `${name}=${value}; Max-Age=${seconds}; ${COOKIE_ATTRIBUTES}`;
}

function clear(): string[] {
  return [cookie(ACCESS_COOKIE, "", 0), cookie(REFRESH_COOKIE, "", 0)];
}

function readCookies(header: string): { access: string; refresh: string } {
  const cookies = new Map<string, string>();
  for (const item of header.split(";")) {
    const equals = item.indexOf("=");
    if (equals < 0) continue;
    const name = item.slice(0, equals).trim();
    if (name !== ACCESS_COOKIE && name !== REFRESH_COOKIE) continue;
    cookies.set(
      name,
      cookies.has(name) ? "" : token(item.slice(equals + 1).trim()),
    );
  }
  return {
    access: cookies.get(ACCESS_COOKIE) ?? "",
    refresh: cookies.get(REFRESH_COOKIE) ?? "",
  };
}

async function readResponse(response: Response): Promise<JsonObject> {
  if (!response.body) return {};
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > AUTH_RESPONSE_LIMIT) {
        await reader.cancel();
        throw unavailable();
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  body += decoder.decode();
  const payload: unknown = body ? JSON.parse(body) : {};
  if (!isObject(payload)) throw unavailable();
  return payload;
}

class Auth {
  constructor(
    private readonly url: string,
    private readonly key: string,
    private readonly owner: string,
    private readonly ownerId: string,
  ) {}

  private async request(
    method: "GET" | "POST",
    path: string,
    { access, data }: { access?: string; data?: JsonObject } = {},
  ): Promise<{ status: number; payload: JsonObject }> {
    const headers = new Headers({
      Accept: "application/json",
      apikey: this.key,
    });
    if (access) headers.set("Authorization", `Bearer ${access}`);
    if (data) headers.set("Content-Type", "application/json");
    try {
      const response = await fetch(`${this.url}/auth/v1${path}`, {
        method,
        headers,
        body: data ? JSON.stringify(data) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      const status = response.status;
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (status === 429) {
          throw new AuthError(
            429,
            "Too many sign-in requests. Try again shortly.",
          );
        }
        if (INVALID_SESSION.has(status)) return { status, payload: {} };
        throw unavailable();
      }
      return { status, payload: await readResponse(response) };
    } catch (error) {
      if (error instanceof AuthError) throw error;
      throw unavailable();
    }
  }

  private isOwner(user: unknown): boolean {
    return isObject(user) &&
      typeof user.email_confirmed_at === "string" &&
      !!user.email_confirmed_at &&
      typeof user.email === "string" &&
      user.email.toLowerCase() === this.owner &&
      (!this.ownerId ||
        typeof user.id === "string" && user.id.toLowerCase() === this.ownerId);
  }

  private readNewSession(payload: JsonObject): Session {
    if (!this.isOwner(payload.user)) return { access: "", cookies: clear() };
    const access = token(payload.access_token);
    const refresh = token(payload.refresh_token);
    const expires = payload.expires_in;
    if (
      !access || !refresh || typeof expires !== "number" ||
      !Number.isSafeInteger(expires) || expires <= 0
    ) {
      throw unavailable();
    }
    return {
      access,
      cookies: [
        cookie(ACCESS_COOKIE, access, Math.min(expires, REFRESH_MAX_AGE)),
        cookie(REFRESH_COOKIE, refresh, REFRESH_MAX_AGE),
      ],
    };
  }

  async signIn(email: unknown, password: unknown): Promise<SessionResult> {
    const badCredentials = () =>
      new AuthError(401, "Email or password is incorrect.");
    if (
      typeof email !== "string" || email.length > 254 ||
      email.trim().toLowerCase() !== this.owner ||
      typeof password !== "string" || !password || password.length > 4096
    ) {
      throw badCredentials();
    }
    const { status, payload } = await this.request(
      "POST",
      "/token?grant_type=password",
      { data: { email: this.owner, password } },
    );
    if (INVALID_SESSION.has(status)) throw badCredentials();
    const { access, cookies } = this.readNewSession(payload);
    if (!access) throw badCredentials();
    return { authenticated: true, cookies };
  }

  private async resolveSession(header: string): Promise<Session> {
    const { access, refresh } = readCookies(header);
    if (access) {
      const { status, payload } = await this.request("GET", "/user", {
        access,
      });
      if (status === 200) {
        return this.isOwner(payload)
          ? { access, cookies: [] }
          : { access: "", cookies: clear() };
      }
    }
    if (refresh) {
      const { status, payload } = await this.request(
        "POST",
        "/token?grant_type=refresh_token",
        { data: { refresh_token: refresh } },
      );
      if (status === 200) return this.readNewSession(payload);
    }
    return { access: "", cookies: access || refresh ? clear() : [] };
  }

  async session(header: string): Promise<SessionResult> {
    const { access, cookies } = await this.resolveSession(header);
    return { authenticated: !!access, cookies };
  }

  async signOut(header: string): Promise<SessionResult> {
    try {
      const { access } = await this.resolveSession(header);
      if (access) {
        await this.request("POST", "/logout?scope=local", { access });
      }
    } catch (error) {
      // Clear this browser's cookies even when the upstream session is unavailable.
      if (!(error instanceof AuthError)) throw error;
    }
    return { authenticated: false, cookies: clear() };
  }
}

export function createAuth(): Auth {
  const fail = () =>
    new AuthError(503, "Openband sign-in has not been configured.");
  const configured = Deno.env.get("SUPABASE_URL")?.trim() ?? "";
  const key = Deno.env.get("DAYMARK_SUPABASE_PUBLISHABLE_KEY")?.trim() ||
    Deno.env.get("SUPABASE_ANON_KEY")?.trim() || "";
  const owner = Deno.env.get("DAYMARK_OWNER_EMAIL")?.trim().toLowerCase() ?? "";
  const ownerId = Deno.env.get("DAYMARK_OWNER_USER_ID")?.trim().toLowerCase() ??
    "";
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw fail();
  }
  if (
    url.protocol !== "https:" || url.username || url.password || url.port ||
    !/^[a-z0-9.-]+$/.test(url.hostname) || !url.hostname.includes(".") ||
    url.pathname !== "/" || url.search || url.hash || /\s/.test(configured) ||
    !isPublicKey(key) || !/^[^@\s]+@[^@\s]+$/.test(owner) ||
    owner.length > 254 ||
    ownerId && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(ownerId)
  ) {
    throw fail();
  }
  return new Auth(url.origin, key, owner, ownerId);
}
