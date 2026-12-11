import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";

async function linuxTopology() {
  const links = (await readFile("/proc/net/dev", "utf8"))
    .split("\n")
    .slice(2)
    .filter((line) => line.includes(":"))
    .map((line) => line.split(":", 1)[0].trim())
    .sort();
  const addresses = Object.entries(networkInterfaces())
    .map(([name, ips]) => [
      name,
      (ips ?? [])
        .map(({ family, address, scopeid }) => [family, address, scopeid])
        .sort(),
    ])
    .sort();
  return JSON.stringify([links, addresses]);
}

export async function waitForNetworkQuiescence({
  snapshot = linuxTopology,
  now = () => performance.now(),
  sleep = setTimeout,
} = {}) {
  // Compose recreates the app's veth. Linux Chromium coalesces topology
  // notifications for up to 2s and can abort a loopback response mid-body.
  // Wait before launching, never by retrying the navigation or assertions.
  const deadline = now() + 12000;
  let previous = await snapshot();
  let quietSince = now();
  while (now() < deadline) {
    await sleep(Math.min(100, deadline - now()));
    const current = await snapshot();
    const observedAt = now();
    if (observedAt > deadline) break;
    if (current !== previous) {
      previous = current;
      quietSince = observedAt;
    } else if (observedAt - quietSince >= 2300) {
      return;
    }
  }
  throw new Error(
    "Linux network topology did not settle before Chromium startup",
  );
}
