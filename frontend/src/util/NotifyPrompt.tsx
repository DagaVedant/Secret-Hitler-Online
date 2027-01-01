import React, { useState } from "react";
import { VAPID_KEY, canNotify } from "../GameSocket";
import "./NotifyPrompt.css";

const DISMISSED_KEY = "sh-notify-dismissed";

export default function NotifyPrompt({
  onEnable,
}: {
  onEnable: () => Promise<void> | undefined;
}) {
  const [show, setShow] = useState(
    () =>
      !!VAPID_KEY &&
      canNotify() &&
      Notification.permission === "default" &&
      !localStorage.getItem(DISMISSED_KEY)
  );
  if (!show) return null;

  return (
    <div className="notify-prompt">
      <span>Get a notification when it's your turn?</span>
      <button
        onClick={() => {
          onEnable();
          setShow(false);
        }}
      >
        Turn on
      </button>
      <button
        className="notify-prompt-later"
        onClick={() => {
          localStorage.setItem(DISMISSED_KEY, "1");
          setShow(false);
        }}
      >
        Not now
      </button>
    </div>
  );
}
