// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

/**
 * Support links from an order navigate to /contact with router state. This
 * pins that the page forwards those ids to contactMessages instead of dropping
 * them, which is what lets the admin queue show the linked order.
 */

const h = vi.hoisted(() => ({
  submit: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useQuery: () => null,
  useMutation: (ref: string) =>
    ref === "contact:submitContactForm" ? h.submit : vi.fn(),
}));

vi.mock("../convex/_generated/api", () => ({
  api: {
    auth: { loggedInUser: "auth:loggedInUser" },
    contact: { submitContactForm: "contact:submitContactForm" },
  },
}));

import { ContactPage } from "../src/components/ContactPage";

const MESSAGE = "The escrow payment for this order has not been released yet.";

function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText(/full name/i), {
    target: { value: "Client Tester" },
  });
  fireEvent.change(screen.getByLabelText(/email address/i), {
    target: { value: "client@college.edu" },
  });
  fireEvent.change(screen.getByLabelText(/^subject$/i), {
    target: { value: "Payment & Billing" },
  });
  fireEvent.change(screen.getByLabelText(/^message$/i), {
    target: { value: MESSAGE },
  });
  fireEvent.click(screen.getByRole("button", { name: /send message/i }));
}

beforeEach(() => {
  h.submit.mockReset().mockResolvedValue("message_1");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ContactPage order navigation", () => {
  it("submits the order and project ids carried from the order card", async () => {
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/contact",
            state: { orderId: "order_123", projectId: "project_456" },
          },
        ]}
      >
        <ContactPage />
      </MemoryRouter>
    );

    fillAndSubmit();

    await waitFor(() =>
      expect(h.submit).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: "order_123",
          projectId: "project_456",
          source: "landing",
        })
      )
    );
    await screen.findByText(/we've received your message/i);
  });

  it("still stores the order when only an order id was provided", async () => {
    render(
      <MemoryRouter
        initialEntries={[{ pathname: "/contact", state: { orderId: "order_789" } }]}
      >
        <ContactPage />
      </MemoryRouter>
    );

    fillAndSubmit();

    await waitFor(() =>
      expect(h.submit).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: "order_789",
          projectId: undefined,
        })
      )
    );
  });
});
