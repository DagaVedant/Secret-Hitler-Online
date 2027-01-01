import React from "react";
import "./InstallGate.css";

/** True on an iPhone browser tab: iOS only lets the player install the app by hand. */
export function needsInstall(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    /iPhone|iPod/.test(nav.userAgent) &&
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
        On iPhone the game runs as an app, so you can switch away and come back
        without losing your seat.
      </p>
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
          Type this lobby code after opening: <strong>{lobby}</strong>
        </p>
      )}
      <p>
        No Add to Home Screen option? You are probably inside another app's
        browser. Open this page in Safari.
      </p>
    </main>
  );
}
