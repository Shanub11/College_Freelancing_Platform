// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * Behaviour tests for the order action row: approving a delivery, requesting a
 * revision, extending a deadline, cancelling a late order, and opening a
 * dispute. These are the controls that move escrowed money or start support
 * escalation, so both the permission gating (which role/status sees what) and
 * the validation that guards each mutation are asserted here.
 */

const h = vi.hoisted(() => ({
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("convex/react", () => ({
  useMutation: (ref: string) => {
    if (!h.mutations[ref]) h.mutations[ref] = vi.fn();
    return h.mutations[ref];
  },
}));

vi.mock("../convex/_generated/api", () => ({
  api: {
    disputes: { openDispute: "disputes:openDispute" },
    projects: {
      completeOrderAndReleaseFunds: "projects:completeOrderAndReleaseFunds",
      requestRevision: "projects:requestRevision",
      extendDeadline: "projects:extendDeadline",
      cancelLateOrder: "projects:cancelLateOrder",
      declineOrder: "projects:declineOrder",
    },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../src/lib/analytics", () => ({ track: vi.fn() }));

import { toast } from "sonner";
import { track } from "../src/lib/analytics";
import { OrderActionButtons } from "../src/components/OrderActionButtons";

const DAY = 24 * 60 * 60 * 1000;

function order(overrides: Record<string, unknown> = {}) {
  return {
    _id: "order_1",
    title: "Landing page build",
    status: "submitted",
    price: 5000,
    deadline: Date.now() + 2 * DAY,
    ...overrides,
  };
}

// Mutations only exist once the component has rendered and called useMutation,
// so tests that configure a rejection before rendering create it here.
function mutation(ref: string) {
  if (!h.mutations[ref]) h.mutations[ref] = vi.fn();
  return h.mutations[ref];
}

beforeEach(() => {
  for (const key of Object.keys(h.mutations)) delete h.mutations[key];
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(track).mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("OrderActionButtons — approval and release", () => {
  it("releases escrow after the client confirms, and only reports analytics once it succeeds", async () => {
    const current = order();
    render(<OrderActionButtons order={current} role="client" />);

    mutation("projects:completeOrderAndReleaseFunds").mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: /approve & release/i }));

    await waitFor(() =>
      expect(mutation("projects:completeOrderAndReleaseFunds")).toHaveBeenCalledWith({
        orderId: "order_1",
      })
    );
    await waitFor(() =>
      expect(track).toHaveBeenCalledWith("funds_released", { source: "order_card" })
    );
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("funds are being released")
    );
  });

  it("does nothing when the client dismisses the confirmation dialog", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<OrderActionButtons order={order()} role="client" />);

    fireEvent.click(screen.getByRole("button", { name: /approve & release/i }));

    expect(mutation("projects:completeOrderAndReleaseFunds")).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("surfaces a failed release and does not report a conversion", async () => {
    mutation("projects:completeOrderAndReleaseFunds").mockRejectedValue(
      new Error("Payment is not funded yet.")
    );
    render(<OrderActionButtons order={order()} role="client" />);

    fireEvent.click(screen.getByRole("button", { name: /approve & release/i }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Payment is not funded yet.")
    );
    expect(track).not.toHaveBeenCalled();
  });

  it("renders no actions for a completed, cancelled or disputed order", () => {
    for (const status of ["completed", "cancelled", "disputed"]) {
      const { container, unmount } = render(
        <OrderActionButtons order={order({ status })} role="client" />
      );
      expect(container.querySelectorAll("button")).toHaveLength(0);
      unmount();
    }
  });

  it("shows the client extend and revision controls only in the right states", () => {
    const { unmount } = render(
      <OrderActionButtons order={order({ status: "active" })} role="client" />
    );
    expect(screen.getByRole("button", { name: /extend deadline/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /approve & release/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /request revision/i })).toBeNull();
    unmount();

    render(<OrderActionButtons order={order({ status: "submitted" })} role="client" />);
    expect(screen.getByRole("button", { name: /request revision/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /extend deadline/i })).toBeNull();
  });

  it("offers no client-only controls to the freelancer but keeps disputes reachable", () => {
    render(<OrderActionButtons order={order({ status: "submitted" })} role="freelancer" />);

    expect(screen.queryByRole("button", { name: /approve & release/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /request revision/i })).toBeNull();
    expect(screen.getByRole("button", { name: /open dispute/i })).toBeTruthy();
  });

  it("lets a client cancel an order that is past its grace period", async () => {
    render(
      <OrderActionButtons
        order={order({ status: "active", deadline: Date.now() - 3 * DAY })}
        role="client"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /cancel late order/i }));

    await waitFor(() =>
      expect(mutation("projects:cancelLateOrder")).toHaveBeenCalledWith({ orderId: "order_1" })
    );
  });

  it("lets the freelancer decline an active direct order after a confirmation", async () => {
    mutation("projects:declineOrder").mockResolvedValue(undefined);
    render(<OrderActionButtons order={order({ status: "active" })} role="freelancer" />);

    // The client never sees the freelancer's decline control.
    expect(screen.getByRole("button", { name: /decline order/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /decline order/i }));

    await waitFor(() =>
      expect(mutation("projects:declineOrder")).toHaveBeenCalledWith({ orderId: "order_1" })
    );
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("declined"));
  });

  it("hides the decline control from the client and after a delivery", () => {
    const { unmount } = render(
      <OrderActionButtons order={order({ status: "active" })} role="client" />
    );
    expect(screen.queryByRole("button", { name: /decline order/i })).toBeNull();
    unmount();

    render(<OrderActionButtons order={order({ status: "submitted" })} role="freelancer" />);
    expect(screen.queryByRole("button", { name: /decline order/i })).toBeNull();
  });

  it("hides moves the state machine rejects", () => {
    // A submitted order past its grace period cannot be cancelled as late; it
    // must be approved or revised.
    const { unmount } = render(
      <OrderActionButtons
        order={order({ status: "submitted", deadline: Date.now() - 3 * DAY })}
        role="client"
      />
    );
    expect(screen.queryByRole("button", { name: /cancel late order/i })).toBeNull();
    unmount();

    // An unpaid order has no escrow to dispute.
    render(
      <OrderActionButtons order={order({ status: "pending_payment" })} role="client" />
    );
    expect(screen.queryByRole("button", { name: /open dispute/i })).toBeNull();
  });
});

describe("OrderActionButtons — disputes", () => {
  async function openDisputeDialog() {
    render(<OrderActionButtons order={order()} role="client" />);
    fireEvent.click(screen.getByRole("button", { name: /open dispute/i }));
    return screen.getByRole("dialog");
  }

  it("requires a reason of at least 10 characters before confirming", async () => {
    await openDisputeDialog();

    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(confirm).toHaveProperty("disabled", true);

    fireEvent.change(screen.getByLabelText(/what went wrong/i), {
      target: { value: "too short" },
    });
    expect(screen.getByRole("alert").textContent).toContain("currently 9");
    expect(screen.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);
    expect(mutation("disputes:openDispute")).not.toHaveBeenCalled();
  });

  it("will not submit a disputed amount above the order price", async () => {
    await openDisputeDialog();

    fireEvent.change(screen.getByLabelText(/what went wrong/i), {
      target: { value: "Deliverable was never handed over." },
    });
    fireEvent.change(screen.getByLabelText(/disputed amount/i), {
      target: { value: "5001" },
    });
    expect(screen.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);
  });

  it("submits a trimmed reason and the order amount", async () => {
    mutation("disputes:openDispute").mockResolvedValue("dispute_1");
    await openDisputeDialog();

    fireEvent.change(screen.getByLabelText(/what went wrong/i), {
      target: { value: "  Deliverable was never handed over.  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(mutation("disputes:openDispute")).toHaveBeenCalledWith({
        orderId: "order_1",
        reason: "Deliverable was never handed over.",
        amount: 5000,
      })
    );
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Dispute opened"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the dialog open with the server's message when opening fails", async () => {
    mutation("disputes:openDispute").mockRejectedValue(
      new Error("This order already has an open dispute.")
    );
    await openDisputeDialog();

    fireEvent.change(screen.getByLabelText(/what went wrong/i), {
      target: { value: "Deliverable was never handed over." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("This order already has an open dispute.")
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("OrderActionButtons — revision and deadline", () => {
  it("submits revision notes", async () => {
    mutation("projects:requestRevision").mockResolvedValue(undefined);
    render(<OrderActionButtons order={order()} role="client" />);

    fireEvent.click(screen.getByRole("button", { name: /request revision/i }));
    fireEvent.change(screen.getByLabelText(/what needs to change/i), {
      target: { value: "Please swap the hero image and fix the footer." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(mutation("projects:requestRevision")).toHaveBeenCalledWith({
        orderId: "order_1",
        notes: "Please swap the hero image and fix the footer.",
      })
    );
  });

  it("rejects an out-of-range extension and accepts a valid one", async () => {
    mutation("projects:extendDeadline").mockResolvedValue(undefined);
    render(<OrderActionButtons order={order({ status: "active" })} role="client" />);

    fireEvent.click(screen.getByRole("button", { name: /extend deadline/i }));
    const days = screen.getByLabelText(/extra days/i);

    fireEvent.change(days, { target: { value: "0" } });
    expect(screen.getByRole("alert").textContent).toContain("between 1 and 30");
    expect(screen.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);

    fireEvent.change(days, { target: { value: "7" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(mutation("projects:extendDeadline")).toHaveBeenCalledWith({
        orderId: "order_1",
        days: 7,
      })
    );
  });
});
