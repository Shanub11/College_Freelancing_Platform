// @vitest-environment jsdom
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import Modal from "../src/components/Modal";
import ConfirmModal from "../src/components/ConfirmModal";
import PromptModal from "../src/components/PromptModal";

afterEach(() => {
  cleanup();
});

function ModalHarness({ isBusy = false }: { isBusy?: boolean }) {
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button ref={openerRef} onClick={() => setOpen(true)}>
        Open dialog
      </button>
      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Test dialog"
        isBusy={isBusy}
        hideCloseButton
        footer={<button type="button">Save</button>}
      >
        <button type="button">First action</button>
        <button type="button">Last action</button>
      </Modal>
    </>
  );
}

function openDialog() {
  const opener = screen.getByRole("button", { name: "Open dialog" });
  opener.focus();
  fireEvent.click(opener);
  return { opener, dialog: screen.getByRole("dialog", { name: "Test dialog" }) };
}

describe("Modal", () => {
  it("renders as a labelled modal dialog and puts focus inside", () => {
    render(<ModalHarness />);
    const { dialog } = openDialog();

    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByRole("dialog", { name: "Test dialog" })).toBe(dialog);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "First action" })
    );
  });

  it("closes on Escape and returns focus to the opener", () => {
    render(<ModalHarness />);
    const { opener } = openDialog();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("does not close on Escape while submitting", () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen onClose={onClose} title="Submitting" isBusy hideCloseButton>
        <button type="button">Inside</button>
      </Modal>
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("traps Tab and Shift+Tab inside the dialog", () => {
    render(<ModalHarness />);
    openDialog();

    const first = screen.getByRole("button", { name: "First action" });
    const save = screen.getByRole("button", { name: "Save" });

    expect(document.activeElement).toBe(first);

    // Shift+Tab from the first control wraps to the last control in the dialog.
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(save);

    // Tab from the last control wraps back to the first.
    save.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    // Tab from outside the dialog moves focus into it.
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);
  });
});

describe("ConfirmModal", () => {
  it("uses the accessible dialog and confirms or cancels", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmModal
        isOpen
        title="Release funds"
        message="Are you sure?"
        confirmLabel="Release"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    expect(screen.getByRole("dialog", { name: "Release funds" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Release" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("does not close on Escape while loading", () => {
    const onCancel = vi.fn();
    render(
      <ConfirmModal
        isOpen
        title="Release funds"
        message="Are you sure?"
        isLoading
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe("PromptModal", () => {
  it("submits the typed value and cancels without confirming", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <PromptModal
        isOpen
        title="Reject verification"
        message="Give a reason."
        inputLabel="Reason"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Not a student ID" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(onConfirm).toHaveBeenCalledWith("Not a student ID");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("does not close on Escape while submitting", () => {
    const onCancel = vi.fn();
    render(
      <PromptModal
        isOpen
        title="Reject verification"
        message="Give a reason."
        inputLabel="Reason"
        isLoading
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();
  });
});
