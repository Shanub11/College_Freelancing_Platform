// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

/**
 * Routing tests for `src/App.tsx`.
 *
 * App decides the whole route table from Convex's `Authenticated` /
 * `Unauthenticated` wrappers, so the sign-in state is the thing under test.
 * Pages are stubbed: this suite covers *which* page a URL resolves to, not the
 * page contents (their own behaviour is covered by the component suites).
 */

// Convex auth state, mutated per test. `vi.hoisted` keeps it available to the
// hoisted `vi.mock` factories below.
const state = vi.hoisted(() => ({
  signedIn: true,
  profile: null as null | { _id: string },
  isAdmin: false as boolean | undefined,
}));

vi.mock("convex/react", async () => {
  const React = await import("react");
  const fragment = (children: unknown) =>
    React.createElement(React.Fragment, null, children as never);

  return {
    Authenticated: ({ children }: { children?: unknown }) =>
      state.signedIn ? fragment(children) : null,
    Unauthenticated: ({ children }: { children?: unknown }) =>
      state.signedIn ? null : fragment(children),
    // Only the two profile queries App itself calls; anything else stays
    // undefined so an unexpected query surfaces as a loader, not a crash.
    useQuery: (ref: string) => {
      if (ref === "profiles:getCurrentProfile") return state.profile;
      if (ref === "profiles:checkIsAdmin") return state.isAdmin;
      return undefined;
    },
  };
});

vi.mock("../convex/_generated/api", () => ({
  api: {
    profiles: {
      getCurrentProfile: "profiles:getCurrentProfile",
      checkIsAdmin: "profiles:checkIsAdmin",
    },
  },
}));

vi.mock("sonner", () => ({
  Toaster: () => null,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));

vi.mock("../src/components/Dashboard", async () => {
  const React = await import("react");
  return {
    Dashboard: (props: { initialTab?: string }) =>
      React.createElement(
        "div",
        { "data-testid": "page-dashboard" },
        `dashboard tab=${props.initialTab ?? "default"}`
      ),
  };
});

vi.mock("../src/components/AdminDashboard", async () => {
  const React = await import("react");
  return {
    AdminDashboard: () => React.createElement("div", { "data-testid": "page-admin" }, "admin"),
  };
});

vi.mock("../src/components/ProfileSetup", async () => {
  const React = await import("react");
  return {
    ProfileSetup: () =>
      React.createElement("div", { "data-testid": "page-profile-setup" }, "profile setup"),
  };
});

vi.mock("../src/components/LandingPage", async () => {
  const React = await import("react");
  return {
    LandingPage: () => React.createElement("div", { "data-testid": "page-landing" }, "landing"),
  };
});

vi.mock("../src/components/ContactPage", async () => {
  const React = await import("react");
  return {
    ContactPage: () => React.createElement("div", { "data-testid": "page-contact" }, "contact"),
  };
});

vi.mock("../src/components/ResetPassword", async () => {
  const React = await import("react");
  return {
    ResetPassword: () =>
      React.createElement("div", { "data-testid": "page-reset" }, "reset password"),
  };
});

vi.mock("../src/components/NotFound", async () => {
  const React = await import("react");
  return {
    NotFound: () => React.createElement("div", { "data-testid": "page-not-found" }, "not found"),
  };
});

// Everything else App lazily imports still has to resolve, but is never asserted
// on in this suite.
vi.mock("../src/components/SubmitProposalPage", async () => {
  const React = await import("react");
  return {
    SubmitProposalPage: () => React.createElement("div", null, "proposal"),
  };
});
vi.mock("../src/components/ProjectDetailsPage", async () => {
  const React = await import("react");
  return {
    ProjectDetailsPage: () => React.createElement("div", null, "project"),
  };
});
vi.mock("../src/components/TermsOfService", async () => {
  const React = await import("react");
  return {
    TermsOfService: () => React.createElement("div", null, "terms"),
  };
});
vi.mock("../src/components/PrivacyPolicy", async () => {
  const React = await import("react");
  return {
    PrivacyPolicy: () => React.createElement("div", null, "privacy"),
  };
});
vi.mock("../src/components/PublicProfilePage", async () => {
  const React = await import("react");
  return {
    PublicProfilePage: () => React.createElement("div", null, "public profile"),
  };
});
vi.mock("../src/components/ForgotPassword", async () => {
  const React = await import("react");
  return {
    ForgotPassword: () => React.createElement("div", null, "forgot password"),
  };
});
vi.mock("../src/components/VerifyEmail", async () => {
  const React = await import("react");
  return {
    VerifyEmail: () => React.createElement("div", null, "verify email"),
  };
});
vi.mock("../src/components/RefundPolicy", async () => {
  const React = await import("react");
  return {
    RefundPolicy: () => React.createElement("div", null, "refund policy"),
  };
});

import App from "../src/App";

function visit(path: string) {
  window.history.pushState({}, "", path);
  return render(<App />);
}

beforeEach(() => {
  state.signedIn = true;
  state.profile = { _id: "profile_1" };
  state.isAdmin = false;
});

afterEach(() => {
  cleanup();
  window.history.pushState({}, "", "/");
});

describe("App routing — signed-in visitors", () => {
  it("resolves / to the dashboard rather than the marketing page", async () => {
    visit("/");

    expect(await screen.findByTestId("page-dashboard")).toBeTruthy();
    expect(window.location.pathname).toBe("/dashboard");
    expect(screen.queryByTestId("page-landing")).toBeNull();
  });

  it("routes an admin to the admin dashboard instead of the user dashboard", async () => {
    state.isAdmin = true;
    visit("/dashboard");

    expect(await screen.findByTestId("page-admin")).toBeTruthy();
    expect(screen.queryByTestId("page-dashboard")).toBeNull();
  });

  it("routes a signed-in user without a profile to profile setup", async () => {
    state.profile = null;
    visit("/dashboard");

    expect(await screen.findByTestId("page-profile-setup")).toBeTruthy();
    expect(screen.queryByTestId("page-dashboard")).toBeNull();
  });

  it("keeps /contact inside the dashboard with the contact tab selected", async () => {
    visit("/contact");

    const dashboard = await screen.findByTestId("page-dashboard");
    expect(dashboard.textContent).toContain("tab=contact");
  });

  it("redirects /help to the signed-in contact tab", async () => {
    visit("/help");

    const dashboard = await screen.findByTestId("page-dashboard");
    expect(window.location.pathname).toBe("/contact");
    expect(dashboard.textContent).toContain("tab=contact");
  });

  it("shows the branded loader while the profile queries are still resolving", () => {
    state.profile = undefined as never;
    state.isAdmin = undefined;
    visit("/dashboard");

    expect(screen.getByText("Loading")).toBeTruthy();
    expect(screen.queryByTestId("page-dashboard")).toBeNull();
    expect(screen.queryByTestId("page-profile-setup")).toBeNull();
  });

  it("falls back to the 404 page for an unknown URL", async () => {
    visit("/definitely-not-a-page");

    expect(await screen.findByTestId("page-not-found")).toBeTruthy();
  });
});

describe("App routing — signed-out visitors", () => {
  beforeEach(() => {
    state.signedIn = false;
    state.profile = null;
  });

  it("sends /dashboard to the landing page instead of the 404 page", async () => {
    visit("/dashboard");

    expect(await screen.findByTestId("page-landing")).toBeTruthy();
    expect(window.location.pathname).toBe("/");
    expect(screen.queryByTestId("page-dashboard")).toBeNull();
  });

  it("renders the public landing page at /", async () => {
    visit("/");

    expect(await screen.findByTestId("page-landing")).toBeTruthy();
  });

  it("keeps the reset-password page reachable without a session", async () => {
    visit("/reset-password?token=tok_123");

    expect(await screen.findByTestId("page-reset")).toBeTruthy();
    expect(screen.queryByTestId("page-landing")).toBeNull();
  });

  it("wraps /contact in the public page rather than the dashboard", async () => {
    visit("/contact");

    expect(await screen.findByTestId("page-contact")).toBeTruthy();
    expect(screen.queryByTestId("page-dashboard")).toBeNull();
  });

  it("sends /help to the public contact page", async () => {
    visit("/help");

    expect(await screen.findByTestId("page-contact")).toBeTruthy();
    expect(window.location.pathname).toBe("/contact");
  });

  it("falls back to the 404 page for an unknown URL", async () => {
    visit("/nope");

    expect(await screen.findByTestId("page-not-found")).toBeTruthy();
  });
});
