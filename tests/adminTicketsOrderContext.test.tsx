// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

/**
 * The Tickets tab must show which order a support message came from, not only
 * an opaque reference, so an admin can act directly from the queue.
 */

const fixture = {
  disputes: [],
  support: [
    {
      _id: "message_1",
      name: "Client Tester",
      email: "client@college.edu",
      subject: "Payment & Billing",
      message: "The escrow payment for this order has not been released yet.",
      status: "open",
      orderId: "order_123",
      projectId: undefined,
      order: {
        _id: "order_123",
        title: "Landing page build",
        status: "active",
        price: 5000,
      },
      project: null,
    },
  ],
};

vi.mock("convex/react", () => ({
  useQuery: (ref: string) =>
    ref === "disputes:getOpenTickets" ? fixture : undefined,
  useMutation: () => vi.fn(),
}));

vi.mock("../convex/_generated/api", () => ({
  api: {
    disputes: {
      getOpenTickets: "disputes:getOpenTickets",
      resolveDispute: "disputes:resolveDispute",
    },
    contact: { updateContactStatus: "contact:updateContactStatus" },
  },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { TicketsList } from "../src/components/AdminDashboard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("admin Tickets — order context", () => {
  it("renders the linked order's title and id for a support message", () => {
    render(<TicketsList />);

    expect(screen.getByText(/landing page build/i)).toBeTruthy();
    expect(screen.getByText(/order order_123/i)).toBeTruthy();
    expect(screen.getByText(/payment & billing/i)).toBeTruthy();
    expect(screen.getByText(/1 open/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /mark resolved/i })).toBeTruthy();
  });
});
