import { AlertTriangle, Home, RefreshCw } from "lucide-react";
import { isRouteErrorResponse, Link, useRouteError } from "react-router-dom";

/** Shown instead of a screen that failed, keeping the rest of the app usable. */
export function RouteError() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : error instanceof Error ? error.message : String(error);
  // After an update, an open copy of the old version can't find its screen files anymore.
  const outdated = /dynamically imported module|Importing a module script failed|Failed to fetch|ChunkLoadError|error loading dynamically/i.test(message);
  return (
    <div role="alert" className="mx-auto max-w-md py-16 text-center">
      <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-accent-yellow/15 text-accent-yellow">
        <AlertTriangle size={26} aria-hidden />
      </span>
      <h1 className="text-[22px] font-bold">{outdated ? "Life Tracker was updated" : "This screen hit a problem"}</h1>
      <p className="mt-2 text-[14.5px] text-muted">
        {outdated
          ? "Reload to get the new version. Your data is safe on this device."
          : navigator.onLine
            ? "Your data is safe. Reload to try again, or go back Home."
            : "You're offline and this screen hasn't been saved for offline use yet. Your data is safe; try again when you're back online."}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <button type="button" onClick={() => window.location.reload()} className="inline-flex h-11 items-center gap-2 rounded-[14px] bg-brand-strong px-5 font-semibold text-on-brand">
          <RefreshCw size={17} aria-hidden /> Reload
        </button>
        <Link to="/" className="inline-flex h-11 items-center gap-2 rounded-[14px] bg-surface-2 px-5 font-semibold">
          <Home size={17} aria-hidden /> Home
        </Link>
      </div>
      {!outdated && (
        <details className="mt-6 text-left text-[12.5px] text-muted">
          <summary className="cursor-pointer text-center">Technical details</summary>
          <pre className="mt-2 overflow-x-auto rounded-xl bg-surface-2 p-3 whitespace-pre-wrap">{message.slice(0, 500)}</pre>
        </details>
      )}
    </div>
  );
}
