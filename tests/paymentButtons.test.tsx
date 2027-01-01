// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * Tests for the two payment buttons.
 *
 * `PayButton` starts the escrow deposit through Razorpay checkout, and
 * `ReleaseFundsButton` is the client's other release path. Both are guarded by
 * a confirmation and both must report failures instead of silently swallowing
 * them, which is what these tests lock down.
 */

const h = vi.hoisted(() => ({
  actions: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("convex/react", () => ({
  useQuery: (ref: string) =>
    ref === "payments:isPaymentsEnabled" ? true : undefined,
  useAction: (ref: string) => {
    if (!h.actions[ref]) h.actions[ref] = vi.fn();
    return h.actions[ref];
  },
}));

vi.mock("../convex/_generated/api", () => ({
  api: {
    payments: { isPaymentsEnabled: "payments:isPaymentsEnabled" },
    paymentActions: {
      releaseEscrow: "paymentActions:releaseEscrow",
      createRazorpayOrder: "paymentActions:createRazorpayOrder",
    },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { toast } from "sonner";
import { ReleaseFundsButton } from "../src/components/ReleaseFundsButton";
import { PayButton } from "../src/components/PayButton";

const paymentId = "payments_1" as never;
const orderId = "orders_1" as never;

beforeEach(() => {
  for (const key of Object.keys(h.actions)) delete h.actions[key];
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubEnv("VITE_RAZORPAY_KEY_ID", "rzp_test_key");
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete (window as { Razorpay?: unknown }).Razorpay;
  document.querySelectorAll('script[src*="checkout.razorpay.com"]').forEach((s) => s.remove());
});

describe("ReleaseFundsButton", () => {
  it("releases escrow after confirmation", async () => {
    h.actions["paymentActions:releaseEscrow"] = vi.fn().mockResolvedValue(null);
    render(<ReleaseFundsButton paymentId={paymentId} />);

    fireEvent.click(screen.getByRole("button", { name: /approve work & release funds/i }));

    await waitFor(() =>
      expect(h.actions["paymentActions:releaseEscrow"]).toHaveBeenCalledWith({ paymentId })
    );
    expect(toast.success).toHaveBeenCalledWith("Funds released successfully!");
  });

  it("does not call Razorpay when the client cancels the confirmation", () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<ReleaseFundsButton paymentId={paymentId} />);

    fireEvent.click(screen.getByRole("button", { name: /approve work & release funds/i }));

    expect(h.actions["paymentActions:releaseEscrow"]).not.toHaveBeenCalled();
  });

  it("disables the button while the release is in flight", async () => {
    let resolve!: () => void;
    h.actions["paymentActions:releaseEscrow"] = vi.fn(
      () => new Promise<void>((r) => (resolve = r))
    );
    render(<ReleaseFundsButton paymentId={paymentId} />);

    fireEvent.click(screen.getByRole("button", { name: /approve work & release funds/i }));

    const pending = await screen.findByRole("button", { name: /releasing/i });
    expect(pending).toHaveProperty("disabled", true);

    resolve();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /approve work & release funds/i })).toHaveProperty(
        "disabled",
        false
      )
    );
  });

  it("reports a failed release and re-enables the button", async () => {
    h.actions["paymentActions:releaseEscrow"] = vi
      .fn()
      .mockRejectedValue(new Error("Razorpay is unavailable."));
    render(<ReleaseFundsButton paymentId={paymentId} />);

    fireEvent.click(screen.getByRole("button", { name: /approve work & release funds/i }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Failed to release funds. Please try again.")
    );
    expect(screen.getByRole("button", { name: /approve work & release funds/i })).toHaveProperty(
      "disabled",
      false
    );
  });
});

describe("PayButton", () => {
  class FakeRazorpay {
    static last: FakeRazorpay | null = null;
    options: Record<string, unknown>;
    handlers: Record<string, () => void> = {};
    open = vi.fn();

    constructor(options: Record<string, unknown>) {
      this.options = options;
      FakeRazorpay.last = this;
    }

    on(event: string, handler: () => void) {
      this.handlers[event] = handler;
    }
  }

  beforeEach(() => {
    FakeRazorpay.last = null;
    (window as { Razorpay?: unknown }).Razorpay = FakeRazorpay;
  });

  it("creates a Razorpay order and opens checkout for the order amount in paise", async () => {
    h.actions["paymentActions:createRazorpayOrder"] = vi
      .fn()
      .mockResolvedValue("order_rzp_123");
    render(<PayButton orderId={orderId} amount={5000} />);

    const button = screen.getByRole("button", { name: "Pay 5000 rupees" });
    expect(button.textContent).toContain("Pay ₹5,000 securely");

    fireEvent.click(button);

    await waitFor(() =>
      expect(h.actions["paymentActions:createRazorpayOrder"]).toHaveBeenCalledWith({ orderId })
    );
    await waitFor(() => expect(FakeRazorpay.last?.open).toHaveBeenCalled());

    const options = FakeRazorpay.last!.options;
    expect(options.key).toBe("rzp_test_key");
    expect(options.amount).toBe(500_000);
    expect(options.currency).toBe("INR");
    expect(options.order_id).toBe("order_rzp_123");
  });

  it("confirms the payment from the checkout handler without mutating the order", async () => {
    h.actions["paymentActions:createRazorpayOrder"] = vi.fn().mockResolvedValue("order_rzp_123");
    render(<PayButton orderId={orderId} amount={5000} />);

    fireEvent.click(screen.getByRole("button", { name: "Pay 5000 rupees" }));
    await waitFor(() => expect(FakeRazorpay.last).not.toBeNull());

    const onSuccess = FakeRazorpay.last!.options.handler as (r: unknown) => void;
    onSuccess({ razorpay_payment_id: "pay_1" });

    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("Payment received"),
      expect.anything()
    );
    // Order activation belongs to the webhook, never to this callback.
    expect(h.actions["paymentActions:createRazorpayOrder"]).toHaveBeenCalledTimes(1);
  });

  it("reports a failed checkout without duplicating the order", async () => {
    h.actions["paymentActions:createRazorpayOrder"] = vi.fn().mockResolvedValue("order_rzp_123");
    render(<PayButton orderId={orderId} amount={5000} />);

    fireEvent.click(screen.getByRole("button", { name: "Pay 5000 rupees" }));
    await waitFor(() => expect(FakeRazorpay.last).not.toBeNull());

    FakeRazorpay.last!.handlers["payment.failed"]();

    expect(toast.error).toHaveBeenCalledWith("Payment failed. Please try again.");
  });

  it("refuses to start checkout when the payment key is not configured", () => {
    vi.stubEnv("VITE_RAZORPAY_KEY_ID", "");
    render(<PayButton orderId={orderId} amount={5000} />);

    fireEvent.click(screen.getByRole("button", { name: "Pay 5000 rupees" }));

    expect(toast.error).toHaveBeenCalledWith(
      "Payment system is not configured. Please contact support."
    );
    expect(h.actions["paymentActions:createRazorpayOrder"]?.mock.calls ?? []).toHaveLength(0);
  });

  it("shows the server's refusal when the order cannot be paid", async () => {
    h.actions["paymentActions:createRazorpayOrder"] = vi
      .fn()
      .mockRejectedValue(new Error("This order is not awaiting payment."));
    render(<PayButton orderId={orderId} amount={5000} />);

    fireEvent.click(screen.getByRole("button", { name: "Pay 5000 rupees" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("This order is not awaiting payment.")
    );
    expect(FakeRazorpay.last).toBeNull();
  });

  it("waits for the checkout script before enabling payment", () => {
    delete (window as { Razorpay?: unknown }).Razorpay;
    render(<PayButton orderId={orderId} amount={5000} />);

    const button = screen.getByRole("button", { name: "Pay 5000 rupees" });
    expect(button).toHaveProperty("disabled", true);
    expect(button.textContent).toContain("Loading payment");
  });
});
