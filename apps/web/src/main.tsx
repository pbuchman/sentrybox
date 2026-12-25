import "./design-system/tokens.css";
import "./design-system/components.css";
const root = document.getElementById("root");
if (root === null) throw new Error("SentryBox root element is missing");

if (import.meta.env.VITE_SENTRYBOX_MOBILE === "1") {
  void import("./mobile/start.js").then(({ startMobile }) => startMobile(root));
} else {
  void import("./browser-main.js");
}
