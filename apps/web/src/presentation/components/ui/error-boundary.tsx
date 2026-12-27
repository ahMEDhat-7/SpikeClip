"use client";

import React from "react";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  labels?: { previewUnavailable: string; somethingWentWrong: string };
}

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

const DEFAULT_LABELS = {
  previewUnavailable: "Preview unavailable",
  somethingWentWrong: "Something went wrong",
};

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      const labels = this.props.labels ?? DEFAULT_LABELS;
      return (
        this.props.fallback || (
          <div className="flex items-center justify-center h-64 bg-muted/30 rounded-lg border border-dashed">
            <div className="text-center space-y-2">
              <p className="text-sm text-muted-foreground">{labels.previewUnavailable}</p>
              <p className="text-xs text-muted-foreground/60">
                {this.state.error?.message || labels.somethingWentWrong}
              </p>
            </div>
          </div>
        )
      );
    }
    return this.props.children;
  }
}
