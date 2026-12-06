import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Application ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8F9FA] dark:bg-[#0B0F17] p-6">
          <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924] p-6">
            <div className="flex items-center gap-3 mb-3">
              <img
                src="/logo.png"
                alt="CamTubeApp"
                width={40}
                height={40}
                className="w-10 h-10 rounded-xl object-contain shrink-0"
              />
              <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                CamTubeApp
              </span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              មានបញ្ហាបច្ចេកទេស / Something went wrong
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 px-4 py-2.5 rounded-xl bg-red-600 text-white text-sm font-medium hover:bg-red-700 transition-colors cursor-pointer"
            >
              ផ្ទុកកម្មវិធីឡើងវិញ / Reload App
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
