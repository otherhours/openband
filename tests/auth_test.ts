import { AuthError, createAuth } from "../supabase/functions/daymark/auth.ts";

const access = "__Host-daymark-access";
const refresh = "__Host-daymark-refresh";
const owner = {
  id: "30d5660d-82a5-473f-a353-92132b5e1e47",
  email: "owner@example.com",
  email_confirmed_at: "2026-11-28T20:00:00Z",
};
const session = {
  user: owner,
  access_token: "sample.access.token",
  refresh_token: "sample-refresh-token",
  expires_in: 3600,
};

function assert(value: unknown, message = "Assertion failed"): asserts value {
  if (!value) throw new Error(message);
}

async function status(promise: Promise<unknown>, expected: number) {
  try {
    await promise;
  } catch (error) {
    assert(error instanceof AuthError && error.status === expected);
    return error;
  }
  throw new Error(`Expected status ${expected}`);
}

function env(overrides: Record<string, string | undefined> = {}) {
  const settings = {
    SUPABASE_URL: "https://daymark-test.supabase.co",
    DAYMARK_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example_123",
    DAYMARK_OWNER_EMAIL: "Owner@example.com",
    DAYMARK_OWNER_USER_ID: owner.id,
    SUPABASE_ANON_KEY: undefined,
    ...overrides,
  };
  const previous = new Map(
    Object.keys(settings).map((name) => [name, Deno.env.get(name)]),
  );
  for (const [name, value] of Object.entries(settings)) {
    if (value === undefined) Deno.env.delete(name);
    else Deno.env.set(name, value);
  }
  return () => {
    for (const [name, value] of previous) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  };
}

function withFetch(
  mock: (input: string, options: RequestInit) => Response,
  run: () => Promise<void>,
) {
  const original = globalThis.fetch;
  const restore = env();
  globalThis.fetch = (input, options) =>
    Promise.resolve(mock(String(input), options ?? {}));
  return run().finally(() => {
    globalThis.fetch = original;
    restore();
  });
}

Deno.test("owner sign-in sets two host-bound secret cookies", () =>
  withFetch((input, options) => {
    assert(input.endsWith("/auth/v1/token?grant_type=password"));
    assert(
      options.method === "POST" && options.redirect === "error" &&
        options.signal,
    );
    assert(
      new Headers(options.headers).get("apikey") ===
        "sb_publishable_example_123",
    );
    const body = JSON.parse(String(options.body));
    assert(
      body.email === owner.email && body.password === "sample login password",
    );
    return Response.json(session);
  }, async () => {
    const result = await createAuth().signIn(
      "OWNER@example.com",
      "sample login password",
    );
    assert(result.authenticated && result.cookies.length === 2);
    for (const value of result.cookies) {
      assert(value.startsWith("__Host-"));
      assert(value.includes("Path=/; Secure; HttpOnly; SameSite=Lax"));
      assert(!value.includes("Domain="));
    }
    assert(result.cookies[0].includes("Max-Age=3600"));
  }));

Deno.test("non-owner sign-in is rejected before contacting the provider", () =>
  withFetch(() => {
    throw new Error("Unexpected auth request");
  }, async () => {
    await status(createAuth().signIn("other@example.com", "password"), 401);
  }));

Deno.test("expired access rotates both cookies with the owner's refresh token", () =>
  withFetch((input, options) => {
    if (input.endsWith("/auth/v1/user")) {
      assert(
        new Headers(options.headers).get("Authorization") ===
          "Bearer expired.token",
      );
      return new Response(null, { status: 401 });
    }
    assert(input.endsWith("grant_type=refresh_token"));
    assert(JSON.parse(String(options.body)).refresh_token === "old-token");
    return Response.json(session);
  }, async () => {
    const result = await createAuth().session(
      `${access}=expired.token; ${refresh}=old-token`,
    );
    assert(
      result.authenticated && result.cookies[1].includes(session.refresh_token),
    );
  }));

Deno.test("the account must have both the configured owner ID and a confirmed email", () => {
  const invalidUsers = [
    { ...owner, email_confirmed_at: undefined },
    { ...owner, id: "another" },
  ];
  return withFetch(() => Response.json(invalidUsers.shift()), async () => {
    for (let i = 0; i < 2; i++) {
      const result = await createAuth().session(`${access}=sample.token`);
      assert(
        !result.authenticated &&
          result.cookies.every((entry) => entry.includes("Max-Age=0")),
      );
    }
  });
});

Deno.test("sign-out revokes this device and clears cookies even if the service fails", () => {
  let revoked = false;
  return withFetch((input) => {
    if (input.endsWith("/auth/v1/user")) return Response.json(owner);
    assert(input.endsWith("/auth/v1/logout?scope=local"));
    revoked = true;
    return new Response(null, { status: 503 });
  }, async () => {
    const result = await createAuth().signOut(`${access}=sample.token`);
    assert(revoked && !result.authenticated && result.cookies.length === 2);
    assert(result.cookies.every((entry) => entry.includes("Max-Age=0")));
  });
});

Deno.test("provider error bodies and cookie values do not leak to the caller", () =>
  withFetch(
    () => Response.json({ reason: "sample.access.token" }, { status: 500 }),
    async () => {
      const error = await status(
        createAuth().session(`${access}=sample.access.token`),
        503,
      );
      assert(!error.message.includes("sample.access.token"));
    },
  ));

Deno.test("legacy anon keys work while service-role keys and insecure URLs fail", () => {
  const encodeKey = (role: string) =>
    `mock.${btoa(JSON.stringify({ role })).replace(/=+$/, "")}.mock`;
  for (
    const [settings, allowed] of [
      [{
        DAYMARK_SUPABASE_PUBLISHABLE_KEY: undefined,
        SUPABASE_ANON_KEY: encodeKey("anon"),
      }, true],
      [{ DAYMARK_SUPABASE_PUBLISHABLE_KEY: "sb_secret_example_123" }, false],
      [{ DAYMARK_SUPABASE_PUBLISHABLE_KEY: encodeKey("service_role") }, false],
      [{ SUPABASE_URL: "http://daymark-test.supabase.co" }, false],
    ] as const
  ) {
    const restore = env(settings);
    try {
      const auth = createAuth();
      assert(allowed && auth);
    } catch (error) {
      assert(!allowed && error instanceof AuthError && error.status === 503);
    } finally {
      restore();
    }
  }
});
