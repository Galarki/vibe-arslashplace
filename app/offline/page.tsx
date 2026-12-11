import OfflineRetry from "./OfflineRetry";

export const metadata = { title: "ARslashplace · offline" };

/**
 * Shown by the service worker (public/sw.js) when a page is opened without a
 * connection. The world is shared and live, so there's nothing useful to show
 * offline; this page says so and returns to the game once the network is back.
 */
export default function OfflinePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-sky-200 p-6 text-center text-zinc-900">
      <div className="max-w-sm rounded-xl bg-zinc-900/85 p-6 text-zinc-50 shadow-lg">
        <h1 className="text-lg font-semibold">You&apos;re offline</h1>
        <p className="mt-2 text-sm text-zinc-300">
          ARslashplace is a shared, live world, so it needs a connection. You&apos;ll be taken back to the game as
          soon as you&apos;re online again.
        </p>
        <OfflineRetry />
      </div>
    </main>
  );
}
