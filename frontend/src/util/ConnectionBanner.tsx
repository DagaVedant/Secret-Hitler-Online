import React, { useEffect, useRef, useState } from "react";
import type { ConnectionStatus } from "../GameSocket";
import "./ConnectionBanner.css";

const BACK_ONLINE_MS = 2000;

function message(status: ConnectionStatus): string {
  const lost = status.offline ? "You're offline." : "Connection lost.";
  return status.pending
    ? lost + " Your choice will be sent when you're back."
    : lost + " Reconnecting...";
}

export default function ConnectionBanner({
  status,
  onRetry,
}: {
  status: ConnectionStatus | null;
  onRetry: () => void;
}) {
  const [recovered, setRecovered] = useState(false);
  const wasDown = useRef(false);

  useEffect(() => {
    if (status) {
      wasDown.current = true;
      setRecovered(false);
      return;
    }
    if (!wasDown.current) return;
    wasDown.current = false;
    setRecovered(true);
    const timer = setTimeout(() => setRecovered(false), BACK_ONLINE_MS);
    return () => clearTimeout(timer);
  }, [status]);

  // The live region stays mounted so screen readers announce changes.
  return (
    <div className="connection-banner" role="status">
      {status ? (
        <div className="connection-banner-bar">
          <span>{message(status)}</span>
          <button onClick={onRetry} disabled={status.trying}>
            {status.trying ? "Retrying..." : "Retry now"}
          </button>
        </div>
      ) : recovered ? (
        <div className="connection-banner-bar">
          <span>Reconnected.</span>
        </div>
      ) : null}
    </div>
  );
}
