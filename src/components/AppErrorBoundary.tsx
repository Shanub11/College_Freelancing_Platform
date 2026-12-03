import React, { Component, ReactNode, ErrorInfo } from "react";
import * as Sentry from "@sentry/react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export default class AppErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(_: Error): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught app error:", error, errorInfo);
    // Report to Sentry so errors don't get lost silently
    Sentry.captureException(error, { extra: { componentStack: errorInfo.componentStack } });
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F7F5EF] flex flex-col items-center justify-center p-6 text-center">
          <div className="w-10 h-10 rounded bg-ink-900 text-[#F7F5EF] flex items-center justify-center font-display text-base mb-5">CG</div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-500">Unexpected error</p>
          <h2 className="font-display text-[1.75rem] text-ink-900 mt-2">Something went wrong on this screen.</h2>
          <p className="text-sm text-ink-500 mt-2 max-w-sm">
            The error has been reported. Reloading usually fixes it. If it keeps happening, email
            support@collegegig.in with what you were doing.
          </p>
          <button onClick={this.handleReload} className="mt-6 btn-primary">
            Reload page
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}