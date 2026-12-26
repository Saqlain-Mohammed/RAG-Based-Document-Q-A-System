import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from '@/components/ui';

interface Props {
  children: ReactNode;
  /** Resets the boundary when this changes — e.g. the current route. */
  resetKey?: string;
}

interface State {
  error: Error | null;
}

/**
 * Catches render-time crashes so one broken panel degrades to an error card
 * instead of blanking the whole application.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidUpdate(prev: Props): void {
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Console is the only sink available client-side; a real deployment would
    // forward this to an error reporter.
    console.error('Unhandled UI error:', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <ErrorState
          title="This section could not be displayed"
          description={this.state.error.message}
          action={{ label: 'Try again', onClick: () => this.setState({ error: null }) }}
        />
      );
    }
    return this.props.children;
  }
}
