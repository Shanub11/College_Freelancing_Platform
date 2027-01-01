// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * Piece 10 UI: while PAYMENTS_ENABLED is not true, payment actions show
 * "Payments are opening soon" and the buttons are disabled. The admin
 * verification queue also shows "Unrecognised domain" for flagged emails.
 */

const state = vi.hoisted(() => ({
  paymentsEnabled: false as boolean | undefined,
  pendingVerifications: [] as any[],
}));

const h = vi.hoisted(() => ({
  actions: {} as Record<string, ReturnType<typeof vi.fn>>,
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("convex/react", () => ({
  useQuery: (ref: string) => {
    if (ref === "payments:isPaymentsEnabled") return state.paymentsEnabled;
    if (ref === "profiles:getPendingVerifications") return state.pendingVerifications;
    if (ref === "contact:getContactMessages") return [];
    if (ref === "disputes:getOpenTickets") return { disputes: [], support: [] };
    return undefined;
  },
  useAction: (ref: string) => {
    if (!h.actions[ref]) h.actions[ref] = vi.fn();
    return h.actions[ref];
  },
  useMutation: (ref: string) => {
    if (!h.mutations[ref]) h.mutations[ref] = vi.fn();
    return h.mutations[ref];
  },
}));

vi.mock("../convex/_generated/api", () => ({
  api: {
    payments: { isPaymentsEnabled: "payments:isPaymentsEnabled" },
    paymentActions: {
      createRazorpayOrder: "paymentActions:createRazorpayOrder",
      saveBankDetailsAndStartRouteOnboarding:
        "paymentActions:saveBankDetailsAndStartRouteOnboarding",
    },
    proposals: {
      acceptProposal: "proposals:acceptProposal",
      rejectProposal: "proposals:rejectProposal",
    },
    profiles: {
      getPendingVerifications: "profiles:getPendingVerifications",
      approveVerification: "profiles:approveVerification",
      rejectVerification: "profiles:rejectVerification",
    },
    contact: { getContactMessages: "contact:getContactMessages" },
    disputes: { getOpenTickets: "disputes:getOpenTickets" },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("../src/lib/analyticsEvents", () => ({
  analyticsEvents: { orderCreated: vi.fn() },
  trackWhenSucceeded: async (promise: Promise<unknown>) => promise,
}));

vi.mock("../src/SignOutButton", () => ({
  SignOutButton: () => null,
}));

import { PayButton } from "../src/components/PayButton";
import { ProposalActions } from "../src/components/ProposalActions";
import { ConnectRazorpay } from "../src/components/ConnectRazorpay";
import { AdminDashboard } from "../src/components/AdminDashboard";

class FakeRazorpay {
  static last: FakeRazorpay | null = null;
  handlers: Record<string, () => void> = {};
  open = vi.fn();
  constructor(_options: Record<string, unknown>) {
    FakeRazorpay.last = this;
  }
  on(event: string, handler: () => void) {
    this.handlers[event] = handler;
  }
}

beforeEach(() => {
  state.paymentsEnabled = false;
  state.pendingVerifications = [];
  for (const key of Object.keys(h.actions)) delete h.actions[key];
  for (const key of Object.keys(h.mutations)) delete h.mutations[key];
  vi.stubEnv("VITE_RAZORPAY_KEY_ID", "rzp_test_key");
  (window as { Razorpay?: unknown }).Razorpay = FakeRazorpay;
  FakeRazorpay.last = null;
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete (window as { Razorpay?: unknown }).Razorpay;
});

const orderId = "orders_1" as never;
const proposalId = "proposals_1" as never;

describe("payments opening soon UI", () => {
  it("disables Pay and shows the notice when payments are off", () => {
    render(<PayButton orderId={orderId} amount={5000} />);

    expect(screen.getByText(/Payments are opening soon/i)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Pay 5000 rupees" });
    expect(button).toHaveProperty("disabled", true);
  });

  it("enables Pay and hides the notice when payments are on", () => {
    state.paymentsEnabled = true;
    render(<PayButton orderId={orderId} amount={5000} />);

    expect(screen.queryByText(/Payments are opening soon/i)).toBeNull();
    const button = screen.getByRole("button", { name: "Pay 5000 rupees" });
    expect(button).toHaveProperty("disabled", false);
  });

  it("disables Accept & Pay and shows the notice when payments are off", () => {
    render(<ProposalActions proposalId={proposalId} amount={800} />);

    expect(screen.getByText(/Payments are opening soon/i)).toBeTruthy();
    const button = screen.getByRole("button", { name: /Accept & Pay/i });
    expect(button).toHaveProperty("disabled", true);
  });

  it("enables Accept & Pay when payments are on", () => {
    state.paymentsEnabled = true;
    render(<ProposalActions proposalId={proposalId} amount={800} />);

    expect(screen.queryByText(/Payments are opening soon/i)).toBeNull();
    const button = screen.getByRole("button", { name: /Accept & Pay/i });
    expect(button).toHaveProperty("disabled", false);
  });

  it("disables payout setup and shows the notice when payments are off", () => {
    render(<ConnectRazorpay userId={"users_1" as never} />);

    expect(screen.getByText(/Payments are opening soon/i)).toBeTruthy();
    const button = screen.getByRole("button", { name: /Connect Payout Account/i });
    expect(button).toHaveProperty("disabled", true);
  });

  it("enables payout setup when payments are on", () => {
    state.paymentsEnabled = true;
    render(<ConnectRazorpay userId={"users_1" as never} />);

    expect(screen.queryByText(/Payments are opening soon/i)).toBeNull();
    const button = screen.getByRole("button", { name: /Connect Payout Account/i });
    expect(button).toHaveProperty("disabled", false);
  });
});

describe("admin sees unrecognised college email domains", () => {
  it("shows the Unrecognised domain flag on a pending request", () => {
    state.pendingVerifications = [
      {
        _id: "verification_1",
        _creationTime: Date.now(),
        profileId: "profiles_1",
        profileName: "Test Student",
        collegeName: "Test College",
        collegeEmail: "student@gmail.com",
        course: "B.Tech",
        department: "CSE",
        unrecognisedDomain: true,
        studentIdUrl: null,
        govtIdUrl: null,
      },
    ];

    render(<AdminDashboard adminId={"admins_1" as never} />);

    fireEvent.click(screen.getByRole("button", { name: /Test Student/i }));

    expect(screen.getByText(/Unrecognised domain/i)).toBeTruthy();
  });
});
