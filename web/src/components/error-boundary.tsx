"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("DropVault UI error:", error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="surface-card w-full max-w-md space-y-4 p-7 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-destructive/12 text-destructive">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold tracking-tight">Что-то пошло не так</h1>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Интерфейс столкнулся с неожиданной ошибкой. Попробуйте обновить состояние или вернуться в личный Vault.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Button
              type="button"
              onClick={() => this.setState({ hasError: false })}
            >
              <RotateCcw className="h-4 w-4" />
              Попробовать снова
            </Button>
            <Link href="/" onClick={() => this.setState({ hasError: false })}>
              <Button type="button" variant="outline">
                В личный Vault
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }
}
