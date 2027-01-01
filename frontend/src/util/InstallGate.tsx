import React from "react";
import "./InstallGate.css";

const SKIPPED_KEY = "sh-in-browser";

/** True on an iPhone browser tab whose player has not chosen to stay in the browser. */
export function needsInstall(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    /iPhone|iPod/.test(nav.userAgent) &&
    !localStorage.getItem(SKIPPED_KEY) &&
    !nav.standalone &&
    !window.matchMedia("(display-mode: standalone)").matches
  );
}

export default function InstallGate() {
  // The home screen app opens without the invite link, so show its code to type in.
  const lobby = new URLSearchParams(window.location.search)
    .get("lobby")
    ?.toUpperCase()
    .slice(0, 4);

  return (
    <main className="install-gate">
      <h1>Add the game to your Home Screen</h1>
      <p>
        The app can notify you when it's your turn. You can also just play here
        in the browser, without notifications.
      </p>
      <button
        onClick={() => {
          localStorage.setItem(SKIPPED_KEY, "1");
          window.location.reload();
        }}
      >
        Play in browser
      </button>
      <ol>
        <li>
          Tap <strong>Share</strong> (the square with an arrow, sometimes inside
          the <strong>...</strong> menu).
        </li>
        <li>
          Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
        </li>
        <li>
          Open <strong>Secret Hitler</strong> from your Home Screen.
        </li>
      </ol>
      {lobby && (
        <p className="install-gate-code">
          Opening from the Home Screen? Type this lobby code:{" "}
          <strong>{lobby}</strong>
        </p>
      )}
      <p>
        No Add to Home Screen option? You are probably inside another app's
        browser. Open this page in Safari.
      </p>
    </main>
  );
}
