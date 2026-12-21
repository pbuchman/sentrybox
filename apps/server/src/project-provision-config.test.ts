import {
  chmodSync,
  linkSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { readOptionalProjectProvisionAuthority } from "./main.js";
import { loadProjectProvisionAuthority as load } from "./secrets.js";

const token = "1".repeat(64);
const seed = "2".repeat(64);
const prodToken = "3".repeat(64);
const prodSeed = "4".repeat(64);
const host = "receiver.example.test:8443";
const origin = `https://${host}`;
const manifest =
  JSON.stringify({
    version: 3,
    publicBaseUrl: origin,
    projects: [{ id: 7, slug: "reserved" }],
  }) + "\n";
const refs = `SENTRYBOX_PROJECT_PROVISION_TOKEN=${token}\nSENTRYBOX_PROJECT_RECEIPT_SEED_V1=${seed}\n`;
const prodTokenRef = "SENTRYBOX_PROJECT_PROVISION_PROD_TOKEN";
const prodSeedRef = "SENTRYBOX_PROJECT_PROD_RECEIPT_SEED";
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function files() {
  const dir = mkdtempSync(join(tmpdir(), "sentrybox-provision-config-"));
  dirs.push(dir);
  const credentials = join(dir, "private.env");
  const config = join(dir, "admitted.json");
  writeFileSync(credentials, refs, { mode: 0o600 });
  writeFileSync(config, manifest);
  return {
    dir,
    credentials,
    config,
    env: {
      ERROR_HUB_PROJECT_PROVISION_SECRETS_FILE: credentials,
      ERROR_HUB_PROJECT_CONFIG_FILE: config,
    },
  };
}

it("does not read configuration files unless a separate protected writer credential is configured", () => {
  expect(
    load({ ERROR_HUB_PROJECT_CONFIG_FILE: "/fixture/missing" }, [host]),
  ).toBeUndefined();
});

it("projects the receiver and reserved project identities and hides credentials behind narrow operations", () => {
  const { env } = files();
  const authority = load(env, [host]);
  expect(authority?.configuration).toEqual({
    publicOrigin: origin,
    reservations: [{ id: 7, slug: "reserved" }],
  });
  expect(authority?.staging.authorize(token)).toBe(true);
  expect(authority?.staging.authorize(seed)).toBe(false);
  expect(authority?.staging.derive("fixture")).toMatch(/^[a-f0-9]{32}$/u);
  expect(authority?.staging.derive("other")).not.toBe(
    authority?.staging.derive("fixture"),
  );
  expect(authority?.prod).toBeUndefined();
  expect(JSON.stringify(authority)).not.toContain(seed);
});

it("loads independent staging and production authorities from exactly four entries", () => {
  const { env, credentials } = files();
  writeFileSync(
    credentials,
    refs + `${prodTokenRef}=${prodToken}\n${prodSeedRef}=${prodSeed}\n`,
  );
  const authority = load(env, [host]);
  expect(authority?.staging.authorize(token)).toBe(true);
  expect(authority?.staging.authorize(prodToken)).toBe(false);
  expect(authority?.prod?.authorize(prodToken)).toBe(true);
  expect(authority?.prod?.authorize(token)).toBe(false);
  expect(authority?.prod?.authorize(prodSeed)).toBe(false);
  expect(authority?.prod?.derive("fixture")).toMatch(/^[a-f0-9]{32}$/u);
  expect(authority?.prod?.derive("fixture")).not.toBe(
    authority?.staging.derive("fixture"),
  );
  expect(JSON.stringify(authority)).not.toContain(prodSeed);
});

it.each([
  `${prodTokenRef}=${prodToken}\n`,
  `${prodSeedRef}=${prodSeed}\n`,
  `${prodTokenRef}=${prodToken}\nUNRELATED=${prodSeed}\n`,
  `${prodTokenRef}=${token}\n${prodSeedRef}=${prodSeed}\n`,
  `${prodTokenRef}=${prodToken}\n${prodSeedRef}=${seed}\n`,
  `${prodTokenRef}=${prodToken}\n${prodSeedRef}=${prodToken}\n`,
  `${prodTokenRef}=${seed}\n${prodSeedRef}=${prodSeed}\n`,
  `${prodTokenRef}=${prodToken}\n${prodSeedRef}=${token}\n`,
  `${prodTokenRef}=${prodToken}\n${prodSeedRef}=invalid\n`,
])(
  "rejects an invalid or incomplete production credential pair %#",
  (production) => {
    const { env, credentials } = files();
    writeFileSync(credentials, refs + production);
    expect(() => load(env, [host])).toThrow(
      "Invalid project provision credentials",
    );
  },
);

it("refuses a credential symlink, unsafe mode, unexpected secret or unapproved public receiver", () => {
  const { env, dir, credentials } = files();
  const symlink = join(dir, "link.env");
  symlinkSync(credentials, symlink);
  expect(() =>
    load({ ...env, ERROR_HUB_PROJECT_PROVISION_SECRETS_FILE: symlink }, [host]),
  ).toThrow("Invalid project provision credentials");
  chmodSync(credentials, 0o640);
  expect(() => load(env, [host])).toThrow(
    "Invalid project provision credentials",
  );
  chmodSync(credentials, 0o600);
  writeFileSync(credentials, refs + `UNRELATED=${token}\n`);
  expect(() => load(env, [host])).toThrow(
    "Invalid project provision credentials",
  );
  writeFileSync(credentials, refs);
  expect(() => load(env, ["other.example.test"])).toThrow(
    "Invalid admitted project configuration",
  );
});

it("rejects oversized or multiply linked manifests for project creation", () => {
  const { env, dir, config } = files();
  writeFileSync(config, manifest.padEnd(256 * 1024 + 1));
  expect(() => load(env, [host])).toThrow(
    "Invalid admitted project configuration",
  );
  writeFileSync(config, manifest);
  linkSync(config, join(dir, "alias.json"));
  expect(() => load(env, [host])).toThrow(
    "Invalid admitted project configuration",
  );
});

it("disables only optional runtime provisioning when an admitted file cannot be read", () => {
  const { env } = files();
  const report: string[] = [];
  const ignored = {
    ...env,
    ERROR_HUB_PROJECT_PROVISION_SECRETS_FILE: "/fixture/missing",
  };
  expect(
    readOptionalProjectProvisionAuthority(ignored, [host], (text) =>
      report.push(text),
    ),
  ).toBeUndefined();
  expect(report).toEqual([
    "Optional project provisioning disabled: invalid configuration",
  ]);
});
