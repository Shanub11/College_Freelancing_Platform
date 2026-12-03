import React, { useState, useEffect } from "react";

export interface PromptModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  inputLabel: string;
  inputPlaceholder?: string;
  required?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: (value: string) => void;
  onCancel: () => void;
  isLoading?: boolean;
}

export default function PromptModal({
  isOpen,
  title,
  message,
  inputLabel,
  inputPlaceholder,
  required = false,
  confirmLabel = "Submit",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
  isLoading = false,
}: PromptModalProps) {
  const [inputValue, setInputValue] = useState("");

  useEffect(() => {
    if (!isOpen) {
      setInputValue("");
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleConfirm = () => {
    if (required && !inputValue.trim()) return;
    onConfirm(inputValue);
  };

  return (
    <div className="modal-overlay" onClick={onCancel} role="dialog" aria-modal="true" aria-labelledby="prompt-modal-title">
      <div className="modal-content max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="modal-body">
          <h2 id="prompt-modal-title" className="text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">{title}</h2>
          <p className="mt-1.5 text-[0.875rem] leading-relaxed text-ink-600 dark:text-ink-300">{message}</p>

          <div className="mt-4">
            <label className="field-label" htmlFor="prompt-modal-input">{inputLabel}</label>
            <textarea
              id="prompt-modal-input"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder={inputPlaceholder}
              required={required}
              className="input-field min-h-[100px] resize-y"
              rows={3}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button onClick={onCancel} disabled={isLoading} className="btn-secondary">
            {cancelLabel}
          </button>
          <button
            onClick={handleConfirm}
            disabled={isLoading || (required && !inputValue.trim())}
            className="btn-primary gap-2"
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
