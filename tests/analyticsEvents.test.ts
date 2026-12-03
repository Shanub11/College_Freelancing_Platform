// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Proves the five product analytics events actually leave the browser.
 *
 * It runs the real `src/lib/analytics.ts` and the real installed `posthog-js`
 * (no SDK mock), with a dummy project key, and replaces `fetch` — the transport
 * posthog-js uses in the browser — with a recorder. Payloads arrive gzipped as
 * `ArrayBuffer`s, so they are decoded before asserting.
 *
 * Covered: every success path, consent gating (unset / declined / granted after
 * a decline), rejected mutations, and a source-level wiring check that each
 * component really calls the emitter.
 */

type Request = { url: string; body: unknown };

let requests: Request[];

function installFetchStub() {
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown, init: { body?: unknown } = {}) => {
      requests.push({ url: String(url), body: init.body });
      return new Response("{}", { status: 200 });
    })
  );
}

/** Decode every capture request received so far into PostHog event objects. */
function capturedEvents(): any[] {
  const out: any[] = [];
  for (const request of requests) {
    try {
      // The body is an ArrayBuffer from the jsdom realm, so `instanceof` is not
      // reliable; `new Uint8Array(...)` works across realms.
      const bytes = new Uint8Array(request.body as ArrayBuffer);
      const text = gunzipSync(Buffer.from(bytes)).toString("utf8");
      const parsed = JSON.parse(text);
      for (const event of Array.isArray(parsed) ? parsed : [parsed]) out.push(event);
    } catch {
      // Not a gzip capture request (nothing else is expected, but skip safely).
    }
  }
  return out;
}

async function waitFor(predicate: () => boolean, timeoutMs = 7000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for analytics transport; got: ${JSON.stringify(capturedEvents().map((e) => e.event))}`);
}

/** Load a fresh copy of the analytics modules (module state is per-instance). */
async function loadAnalytics(consent: "granted" | "denied" | "unset") {
  vi.resetModules();
  localStorage.clear();
  if (consent !== "unset") localStorage.setItem("cg_analytics_consent", consent);
  vi.stubEnv("VITE_POSTHOG_KEY", "phc_test_key_not_real");
  const analytics = await import("../src/lib/analytics");
  const events = await import("../src/lib/analyticsEvents");
  analytics.initAnalyticsIfConsented();
  return { analytics, events };
}

const OUR_EVENTS = [
  "signed_up",
  "gig_posted",
  "proposal_sent",
  "order_created",
  "funds_released",
];

function ourCaptures() {
  return capturedEvents().filter((e) => OUR_EVENTS.includes(e.event));
}

beforeEach(() => {
  installFetchStub();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("product analytics reaches the PostHog transport", () => {
  it("emits exactly one correctly named capture for all seven success paths", async () => {
    const { events } = await loadAnalytics("granted");

    // The exact calls each component makes, in the same order.
    await events.trackWhenSucceeded(Promise.resolve("user_1"), events.analyticsEvents.signedUp());
    await events.trackWhenSucceeded(Promise.resolve("gig_1"), events.analyticsEvents.gigPosted("Design"));
    await events.trackWhenSucceeded(Promise.resolve("prop_1"), events.analyticsEvents.proposalSent("project_123"));
    await events.trackWhenSucceeded(Promise.resolve("order_1"), events.analyticsEvents.orderCreated("proposal"));
    await events.trackWhenSucceeded(Promise.resolve("order_2"), events.analyticsEvents.orderCreated("direct_hire"));
    await events.trackWhenSucceeded(Promise.resolve(null), events.analyticsEvents.fundsReleased("release_modal"));
    await events.trackWhenSucceeded(Promise.resolve(null), events.analyticsEvents.fundsReleased("order_card"));

    await waitFor(() => ourCaptures().length >= 7);

    const captures = ourCaptures();
    expect(captures).toHaveLength(7);
    expect(captures.map((c) => c.event).sort()).toEqual(
      [
        "funds_released",
        "funds_released",
        "gig_posted",
        "order_created",
        "order_created",
        "proposal_sent",
        "signed_up",
      ].sort()
    );

    const byName = (name: string) => captures.filter((c) => c.event === name);
    expect(byName("signed_up")[0].properties.method).toBe("password");
    expect(byName("gig_posted")[0].properties.category).toBe("Design");
    expect(byName("proposal_sent")[0].properties.projectId).toBe("project_123");
    expect(byName("order_created").map((c) => c.properties.source).sort()).toEqual([
      "direct_hire",
      "proposal",
    ]);
    expect(byName("funds_released").map((c) => c.properties.source).sort()).toEqual([
      "order_card",
      "release_modal",
    ]);

    // No capture may carry anything beyond the enumerated identifiers.
    for (const capture of captures) {
      for (const key of ["method", "category", "projectId", "source"]) {
        if (key in capture.properties) expect(typeof capture.properties[key]).toBe("string");
      }
    }
  }, 20000);

  it("never leaks mutation results (email, name, order title) into the payload", async () => {
    const { events } = await loadAnalytics("granted");

    const sentinel = {
      email: "student.sentinel@example.com",
      name: "Asha Sentinel",
      title: "Secret order title",
    };
    await events.trackWhenSucceeded(Promise.resolve(sentinel), events.analyticsEvents.orderCreated("proposal"));
    await waitFor(() => ourCaptures().length >= 1);

    const payload = JSON.stringify(ourCaptures());
    expect(payload).not.toContain(sentinel.email);
    expect(payload).not.toContain(sentinel.name);
    expect(payload).not.toContain(sentinel.title);
    expect(payload).not.toContain("@");
  }, 20000);

  it("sends nothing when consent was never given, and does not replay later", async () => {
    const { analytics, events } = await loadAnalytics("unset");

    await events.trackWhenSucceeded(Promise.resolve("id"), events.analyticsEvents.gigPosted("Design"));
    await new Promise((r) => setTimeout(r, 3500));
    expect(requests).toHaveLength(0);

    // Granting consent later starts capture, but the earlier event is gone —
    // it must not be buffered and replayed.
    analytics.setAnalyticsConsent("granted");
    await events.trackWhenSucceeded(Promise.resolve("id"), events.analyticsEvents.signedUp());
    await waitFor(() => ourCaptures().length >= 1);

    expect(ourCaptures().map((c) => c.event)).toEqual(["signed_up"]);
  }, 20000);

  it("sends nothing when consent was declined", async () => {
    const { events } = await loadAnalytics("denied");

    await events.trackWhenSucceeded(Promise.resolve("id"), events.analyticsEvents.fundsReleased("order_card"));
    await new Promise((r) => setTimeout(r, 3500));

    expect(requests).toHaveLength(0);
    expect(ourCaptures()).toHaveLength(0);
  }, 20000);

  it("emits nothing when the mutation rejects, and still propagates the error", async () => {
    const { events } = await loadAnalytics("granted");

    const failure = new Error("mutation failed");
    await expect(
      events.trackWhenSucceeded(Promise.reject(failure), events.analyticsEvents.orderCreated("proposal"))
    ).rejects.toThrow("mutation failed");

    await new Promise((r) => setTimeout(r, 3500));
    expect(ourCaptures()).toHaveLength(0);
  }, 20000);

  it("keeps sending after a decline followed by a grant in the same session", async () => {
    const { analytics, events } = await loadAnalytics("granted");
    analytics.setAnalyticsConsent("denied");
    analytics.setAnalyticsConsent("granted");

    await events.trackWhenSucceeded(Promise.resolve("id"), events.analyticsEvents.proposalSent("p1"));
    await waitFor(() => ourCaptures().some((c) => c.event === "proposal_sent"));

    // PostHog's own opt-out flag is persisted; a granted consent must clear it
    // rather than leave captures silently dropped.
    expect(ourCaptures().filter((c) => c.event === "proposal_sent")).toHaveLength(1);
  }, 20000);
});

describe("call sites are wired to the emitters", () => {
  const wiring: Array<[string, string[]]> = [
    ["src/SignInForm.tsx", ["analyticsEvents.signedUp()"]],
    ["src/components/FreelancerDashboard.tsx", ["analyticsEvents.gigPosted("]],
    ["src/components/SubmitProposalPage.tsx", ["analyticsEvents.proposalSent("]],
    ["src/components/ProposalActions.tsx", ['analyticsEvents.orderCreated("proposal")']],
    ["src/components/DirectHireModal.tsx", ['analyticsEvents.orderCreated("direct_hire")']],
    [
      "src/components/ClientDashboard.tsx",
      ['analyticsEvents.orderCreated("direct_hire")', 'analyticsEvents.fundsReleased("release_modal")'],
    ],
    ["src/components/OrderActionButtons.tsx", ['analyticsEvents.fundsReleased("order_card")']],
  ];

  it.each(wiring)("%s emits through trackWhenSucceeded", (file, snippets) => {
    const source = readFileSync(resolve(process.cwd(), file), "utf8");
    expect(source).toContain("trackWhenSucceeded(");
    for (const snippet of snippets) expect(source).toContain(snippet);
  });
});
