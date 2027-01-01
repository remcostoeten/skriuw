import assert from "node:assert/strict";
import { createAuthClient } from "better-auth/client";
import { test } from "vitest";
import { onDemandSentinel } from "@/features/auth/better-auth/on-demand-sentinel";

function harness(respond: () => Response = () => Response.json({})) {
  let created = 0;
  const visitors: (string | null)[] = [];
  const client = createAuthClient({
    baseURL: "https://cloud.example",
    plugins: [
      onDemandSentinel(() => {
        created += 1;
        return {
          id: "sentinel",
          fetchPlugins: [
            {
              id: "fingerprint",
              name: "fingerprint",
              hooks: {
                async onRequest(context) {
                  context.headers.set("X-Visitor-Id", "visitor");
                  return context;
                },
              },
            },
            {
              id: "solver",
              name: "solver",
              hooks: {
                onRequest: async (context) => context,
                async onResponse(context) {
                  if (context.response.status !== 423) return context;
                  return { ...context, response: Response.json({ solved: true }) };
                },
              },
            },
          ],
        };
      }),
    ],
    fetchOptions: {
      customFetchImpl: async (_url, init) => {
        visitors.push(new Headers(init?.headers).get("X-Visitor-Id"));
        return respond();
      },
    },
  });
  return { client, visitors, created: () => created };
}

const credentials = { email: "reader@example.com", password: "correct horse" };

test("reading the session and signing out never fingerprint the machine", async () => {
  const { client, visitors, created } = harness();

  await client.getSession();
  await client.signOut();

  assert.equal(created(), 0);
  assert.deepEqual(visitors, [null, null]);
});

test("every sign-in carries the fingerprint from one Sentinel client", async () => {
  const { client, visitors, created } = harness();

  await client.signIn.email(credentials);
  await client.signUp.email({ ...credentials, name: "Reader" });

  assert.equal(created(), 1);
  assert.deepEqual(visitors, ["visitor", "visitor"]);
});

test("a proof-of-work challenge on a sign-in still reaches the solver", async () => {
  const { client } = harness(() => new Response(null, { status: 423 }));

  const { data, error } = await client.signIn.email(credentials);

  assert.equal(error, null);
  assert.deepEqual(data, { solved: true });
});
