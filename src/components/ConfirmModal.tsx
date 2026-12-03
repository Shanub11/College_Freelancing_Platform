import React, { useEffect, useRef } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";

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

  // Focus trap: focus confirm button on open
  useEffect(() => {
    if (isOpen) confirmRef.current?.focus();
  }, [isOpen]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  const confirmClass = confirmVariant === "danger" ? "btn-danger" : "btn-primary";

  return (
    <div className="modal-overlay" onClick={onCancel} role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title">
      <div className="modal-content max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="modal-body">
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
          <h2 id="confirm-modal-title" className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">
            {title}
          </h2>
          <p className="mt-1.5 text-[0.875rem] leading-relaxed text-ink-600 dark:text-ink-300">{message}</p>
        </div>
        <div className="modal-footer">
          <button onClick={onCancel} disabled={isLoading} className="btn-secondary">
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            onClick={onConfirm}
            disabled={isLoading}
            className={`${confirmClass} gap-2`}
          >
            {isLoading && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            )}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
