import { onlineManager } from "@tanstack/react-query";

/**
 * Makes the query client start with the browser's real connection state (#564). By default
 * `onlineManager` assumes "online" and only listens for changes, so an app opened offline
 * showed load errors without the offline banner and didn't load by itself once the connection
 * was back. Call it once, in the browser.
 */
export function trackConnection(): void {
  onlineManager.setEventListener((setOnline) => {
    if (typeof window === "undefined") return undefined;
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  });
}
