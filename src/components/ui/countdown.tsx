"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { formatRemaining } from "@/lib/countdown";

function subscribe(onTick: () => void) {
  const timer = setInterval(onTick, 1000);
  return () => clearInterval(timer);
}
const currentSecond = () => Math.floor(Date.now() / 1000);
// The server cannot know the viewer's clock, so it renders nothing.
const noClock = () => null;

/**
 * Time left until `until`, updated every second. With `refreshOnEnd`, the page
 * reloads its data when the time runs out, so actions that no longer apply go away.
 */
export function Countdown({
  until,
  refreshOnEnd = false,
}: {
  until: string;
  refreshOnEnd?: boolean;
}) {
  const now = useSyncExternalStore(subscribe, currentSecond, noClock);
  const router = useRouter();
  // Rounded up, so "passed" is never shown before the moment itself.
  const seconds = now === null ? null : Math.ceil(new Date(until).getTime() / 1000) - now;
  const running = seconds !== null && seconds > 0;
  const ended = seconds !== null && seconds <= 0;
  const wasRunning = useRef(false);

  useEffect(() => {
    if (running) wasRunning.current = true;
    if (!ended || !refreshOnEnd || !wasRunning.current) return;
    router.refresh();
    // Once more shortly, in case this device's clock runs ahead of the server's.
    const retry = setTimeout(() => router.refresh(), 30_000);
    return () => clearTimeout(retry);
  }, [running, ended, refreshOnEnd, router]);

  if (seconds === null) return null;
  return (
    <time dateTime={until} className="tabular-nums">
      {formatRemaining(seconds)}
    </time>
  );
}
