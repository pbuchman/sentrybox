import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";

export async function linuxTopology({
  readLinks = () => readFile("/proc/net/dev", "utf8"),
  interfaces = networkInterfaces,
} = {}) {
  const links = (await readLinks())
    .split("\n")
    .slice(2)
    .filter((line) => line.includes(":"))
    .map((line) => line.split(":", 1)[0].trim())
    .sort();
  const current = interfaces();
  const loopback = current?.lo;
  // This fixture reaches the published ports via IPv4 loopback. Missing
  // interface data cannot count as a stable network observation.
  if (
    !links.includes("lo") ||
    !Array.isArray(loopback) ||
    !loopback.some(
      ({ family, address, internal }) =>
        family === "IPv4" && address === "127.0.0.1" && internal === true,
    )
  ) {
    return null;
  }
  const addresses = Object.entries(current)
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
  const readSnapshot = async () => {
    const value = await snapshot();
    return typeof value === "string" && value.trim().length > 0 ? value : null;
  };
  let previous = await readSnapshot();
  let quietSince = now();
  while (now() < deadline) {
    await sleep(Math.min(100, deadline - now()));
    const current = await readSnapshot();
    const observedAt = now();
    if (observedAt > deadline) break;
    if (current === null || current !== previous) {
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
