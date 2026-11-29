import * as Sentry from "@sentry/react";

// The harness observes the ID and leaves the browser SDK's transport intact.
globalThis.startCapture = (dsn) => {
  Sentry.init({
    dsn,
    environment: "staging",
    autoSessionTracking: false,
    beforeSend(event) {
      globalThis.capturedId = event.event_id;
      return event;
    },
  });
  globalThis.document.querySelector("button").addEventListener("click", () => {
    throw new Error("Checkout browser example");
  });
};
globalThis.finishCapture = () => Sentry.flush(5000);
