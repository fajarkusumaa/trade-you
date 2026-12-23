"use client";

import { Mt5SetupScreen } from "@/components/Mt5SetupScreen";
import { SetupScreen } from "@/components/SetupScreen";
import { Terminal } from "@/components/Terminal";
import { APP_BACKGROUND } from "@/components/ui";
import { useConfig } from "@/hooks/useConfig";

export default function Home() {
  const { config, error, reload } = useConfig();

  if (!config) {
    return (
      <main className="flex h-full items-center justify-center" style={{ background: APP_BACKGROUND }}>
        {error ? (
          <div className="flex flex-col items-center gap-3 text-[13px] text-muted" role="alert">
            <p>Couldn’t reach the local server: {error}</p>
            <button
              type="button"
              onClick={() => void reload()}
              className="h-9 rounded-lg border border-white/[0.08] bg-white/5 px-4 text-text hover:bg-white/[0.08]"
            >
              Try again
            </button>
          </div>
        ) : (
          <p className="text-[13px] text-faint" role="status">
            Loading…
          </p>
        )}
      </main>
    );
  }

  if (!config.configured) {
    return config.broker === "mt5" ? (
      <Mt5SetupScreen config={config} onRetry={reload} />
    ) : (
      <SetupScreen onConnected={reload} />
    );
  }
  return <Terminal config={config} />;
}
