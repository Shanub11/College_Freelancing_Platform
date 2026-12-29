// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * The partial refund amount belongs to the dispute ticket it was typed on. It
 * must not leak into another ticket's resolution form.
 */

const fixture = {
  disputes: [
    {
      _id: "dispute_1",
      projectId: undefined,
      orderId: "order_1",
      creatorName: "Client One",
      reason: "First dispute reason long enough",
      amount: 100,
      status: "open",
      project: null,
      order: { _id: "order_1", title: "Order One", price: 1000, status: "disputed" },
    },
    {
      _id: "dispute_2",
      projectId: undefined,
      orderId: "order_2",
      creatorName: "Client Two",
      reason: "Second dispute reason long enough",
      amount: 200,
      status: "open",
      project: null,
      order: { _id: "order_2", title: "Order Two", price: 2000, status: "disputed" },
    },
  ],
  support: [],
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

describe("admin Tickets — partial refund amount reset", () => {
  it("does not carry the partial refund amount to a different dispute ticket", () => {
    render(<TicketsList />);

    const resolveButtons = screen.getAllByRole("button", {
      name: /resolve ticket/i,
    });
    expect(resolveButtons).toHaveLength(2);
    fireEvent.click(resolveButtons[0]);

    const firstInput = screen.getByLabelText(
      /partial refund amount/i
    ) as HTMLInputElement;
    fireEvent.change(firstInput, { target: { value: "300" } });
    expect(firstInput.value).toBe("300");

    fireEvent.click(screen.getByRole("button", { name: /resolve ticket/i }));

    const secondInput = screen.getByLabelText(
      /partial refund amount/i
    ) as HTMLInputElement;
    expect(secondInput.value).toBe("");
  });
});
