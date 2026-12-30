import { useState, useEffect, useRef } from "react";
import Modal from "./Modal";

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
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setInputValue("");
    }
  }, [isOpen]);

  const handleConfirm = () => {
    if (required && !inputValue.trim()) return;
    onConfirm(inputValue);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onCancel}
      title={title}
      size="md"
      isBusy={isLoading}
      hideCloseButton
      initialFocusRef={inputRef}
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
            type="button"
            onClick={handleConfirm}
            disabled={isLoading || (required && !inputValue.trim())}
            className="btn-primary gap-2"
          >
            {isLoading && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            )}
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-[0.875rem] leading-relaxed text-ink-600 dark:text-ink-300">
        {message}
      </p>

      <div className="mt-4">
        <label className="field-label" htmlFor="prompt-modal-input">
          {inputLabel}
        </label>
        <textarea
          ref={inputRef}
          id="prompt-modal-input"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          placeholder={inputPlaceholder}
          required={required}
          className="input-field min-h-[100px] resize-y"
          rows={3}
        />
      </div>
    </Modal>
  );
}
