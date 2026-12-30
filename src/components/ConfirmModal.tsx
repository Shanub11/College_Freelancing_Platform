import { useRef } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import Modal from "./Modal";

export interface ConfirmModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: "danger" | "success" | "primary";
  onConfirm: () => void;
  onCancel: () => void;
  isLoading?: boolean;
}

export default function ConfirmModal({
  isOpen,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  confirmVariant = "primary",
  onConfirm,
  onCancel,
  isLoading = false,
}: ConfirmModalProps) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  const confirmClass = confirmVariant === "danger" ? "btn-danger" : "btn-primary";

  return (
    <Modal
      isOpen={isOpen}
      onClose={onCancel}
      title={title}
      size="md"
      isBusy={isLoading}
      hideCloseButton
      initialFocusRef={confirmRef}
      bodyClassName="modal-body"
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            disabled={isLoading}
            className="btn-secondary"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            disabled={isLoading}
            className={`${confirmClass} gap-2`}
          >
            {isLoading && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            )}
            {confirmLabel}
          </button>
        </>
      }
    >
      {confirmVariant === "danger" && (
        <div className="mb-4 flex h-9 w-9 items-center justify-center rounded-full bg-[var(--danger-bg)] text-[var(--danger-fg)]">
          <AlertTriangle className="h-[18px] w-[18px]" strokeWidth={1.75} />
        </div>
      )}
      {confirmVariant === "success" && (
        <div className="mb-4 flex h-9 w-9 items-center justify-center rounded-full bg-[var(--success-bg)] text-[var(--success-fg)]">
          <CheckCircle2 className="h-[18px] w-[18px]" strokeWidth={1.75} />
        </div>
      )}
      <p className="text-[0.875rem] leading-relaxed text-ink-600 dark:text-ink-300">
        {message}
      </p>
    </Modal>
  );
}
