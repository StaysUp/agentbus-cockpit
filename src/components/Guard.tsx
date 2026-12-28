import React from 'react';
import { Button } from './Controls';
import { Notice } from './Notice';

// What a Guard draws in place of the part that failed: the error, and a way to
// draw that part again.
export type GuardFallback = (error: Error, retry: () => void) => React.ReactNode;

// Guard keeps a render error inside one part of the screen. A record the
// service sent in a shape the cockpit does not expect (a title that is not
// text, say) fails only the row, column or panel that draws it; the rest of
// the cockpit stays. Without one, React drops the whole page.
//
// The part is drawn again on Try again, and whenever one of resetKeys changes:
// another session opened, or the data it draws read again (a list, a row, a
// turn), which may have come back right.
//
// A Guard catches errors in what renders under it, not in the props worked
// out before it: work a part's props out inside Inside, under the Guard.
export class Guard extends React.Component<
  { children: React.ReactNode; resetKeys?: readonly unknown[]; fallback?: GuardFallback },
  { error: Error | null; keys: readonly unknown[] }
> {
  state = { error: null as Error | null, keys: this.props.resetKeys ?? [] };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: { resetKeys?: readonly unknown[] }, state: { error: Error | null; keys: readonly unknown[] }) {
    const keys = props.resetKeys ?? [];
    if (keys.length === state.keys.length && keys.every((k, i) => Object.is(k, state.keys[i]))) return null;
    return { error: null, keys };
  }

  retry = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (this.props.fallback ?? guardNotice)(error, this.retry);
  }
}

// Draws what its function returns, worked out as it renders: an error there
// is caught by the Guard above, as one in a child would be.
export const Inside: React.FC<{ children: () => React.ReactNode }> = ({ children }) => <>{children()}</>;

// The plain fallback: the error's own words, then Try again.
export const guardNotice: GuardFallback = (error, retry) => (
  <Notice kind="error" className="guard" role="alert">
    {`Could not show this: ${error.message}`}{' '}
    <Button kind="quiet" small onClick={retry}>
      Try again
    </Button>
  </Notice>
);
