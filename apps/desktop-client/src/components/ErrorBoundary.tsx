import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import i18n from '../i18n';
import { Button } from './ui/Button';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  error: Error | null;
}

/** Keeps one broken screen from taking down the app. Give it a key per screen. */
export class ErrorBoundary extends Component<Props, State> {
  public state: State = { error: null };

  public static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
  }

  public render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback;
    const t = (key: string) => i18n.t(key, { ns: 'nav' });

    return (
      <div role="alert" className="flex h-full min-h-80 flex-col items-center justify-center p-6 text-center text-ink">
        <AlertTriangle size={32} strokeWidth={1.5} className="mb-3 text-bad" aria-hidden />
        <h2 className="text-lg font-semibold">{t('crashed')}</h2>
        <p className="mt-1 max-w-md text-sm text-ink-muted">{t('crashedHint')}</p>
        <Button variant="primary" className="mt-5" onClick={() => this.setState({ error: null })}>{t('tryAgain')}</Button>
        <details className="mt-6 max-w-lg text-left text-sm text-ink-muted">
          <summary className="cursor-pointer text-center">{t('details')}</summary>
          <p className="mt-2 select-text break-words font-mono text-xs">{error.message}</p>
        </details>
      </div>
    );
  }
}
