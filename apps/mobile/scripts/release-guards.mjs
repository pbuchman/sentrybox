import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const version = process.env.SENTRYBOX_ANDROID_VERSION_NAME;
const code = Number(process.env.SENTRYBOX_ANDROID_VERSION_CODE);
const pinned = process.env.SENTRYBOX_ANDROID_PREVIEW_CATALOG;
const cert = process.env.SENTRYBOX_ANDROID_CERT_SHA256?.toLowerCase();
const origin = process.env.SENTRYBOX_ANDROID_ORIGIN;
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
function configuration() {
  assert(
    /^(0|[1-9]\d{0,5})(\.(0|[1-9]\d{0,5})){2}$/u.test(version ?? ""),
    "Invalid Android Preview version",
  );
  assert(
    Number.isSafeInteger(code) && code > 0 && code <= 2_100_000_000,
    "Invalid Android Preview code",
  );
  assert(
    pinned === "https://pbuchman.github.io/sentrybox/preview/index.json",
    "Invalid Android Preview catalog",
  );
  assert(
    origin === "https://sentrybox.intexuraos.cloud" ||
      /^https:\/\/[a-z0-9][a-z0-9.-]*\.ts\.net(?::\d+)?$/u.test(origin ?? ""),
    "Missing approved operator HTTPS origin",
  );
  assert(
    /^[a-f0-9]{64}$/u.test(cert ?? ""),
    "Missing expected signing certificate fingerprint",
  );
  if (process.env.SENTRYBOX_FCM_ENABLED === "true") {
    const expectedProject = process.env.SENTRYBOX_ANDROID_FIREBASE_PROJECT_ID;
    assert(
      /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u.test(expectedProject ?? ""),
      "Missing approved Android Firebase project",
    );
    let firebase;
    try {
      firebase = JSON.parse(
        readFileSync(
          new URL("../android/app/google-services.json", import.meta.url),
          "utf8",
        ),
      );
    } catch {
      throw new Error("Missing or invalid Android Firebase configuration");
    }
    assert(
      firebase?.project_info?.project_id === expectedProject &&
        Array.isArray(firebase.client) &&
        firebase.client.filter(
          (client) =>
            client?.client_info?.android_client_info?.package_name ===
            "com.sentrybox.mobile",
        ).length === 1,
      "Firebase client does not match the approved SentryBox project and package",
    );
  }
}
function verify(apk, output) {
  configuration();
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  assert(sdk && apk && output, "SDK, package and metadata output are required");
  const stat = statSync(apk);
  assert(
    stat.isFile() && stat.size > 0 && stat.size <= 256 * 1024 * 1024,
    "APK exceeds supported size",
  );
  const signer = join(sdk, "build-tools", "36.0.0", "apksigner");
  const proof = execFileSync(
    signer,
    ["verify", "--verbose", "--print-certs", apk],
    { encoding: "utf8" },
  );
  const certificates = [
    ...proof.matchAll(
      /^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]{64})$/gimu,
    ),
  ].map((match) => match[1].toLowerCase());
  assert(
    certificates.length === 1 && certificates[0] === cert,
    "Unexpected APK signing certificate",
  );
  const analyzer = join(sdk, "cmdline-tools", "latest", "bin", "apkanalyzer");
  const manifest = (field) =>
    execFileSync(analyzer, ["manifest", field, apk], {
      encoding: "utf8",
    }).trim();
  assert(
    manifest("application-id") === "com.sentrybox.mobile" &&
      manifest("version-code") === String(code) &&
      manifest("version-name") === version &&
      manifest("min-sdk") === "26" &&
      manifest("target-sdk") === "37",
    "APK manifest does not match the candidate",
  );
  const assets = execFileSync("unzip", ["-Z1", apk], { encoding: "utf8" });
  assert(
    assets.includes("assets/public/index.html") &&
      /assets\/public\/assets\/start-[^/]+\.js/u.test(assets),
    "APK does not contain local web resources",
  );
  assert(
    !/\b(?:fixture-api|browser-main|\.env|google-services\.json|\.keystore|\.jks)\b/u.test(
      assets,
    ),
    "Unexpected resources in APK",
  );
  const nativeConfig = JSON.parse(
    execFileSync("unzip", ["-p", apk, "assets/capacitor.config.json"], {
      encoding: "utf8",
    }),
  );
  assert(
    nativeConfig.appId === "com.sentrybox.mobile" &&
      nativeConfig.server === undefined,
    "APK contains remote WebView configuration",
  );
  const html = execFileSync("unzip", ["-p", apk, "assets/public/index.html"], {
    encoding: "utf8",
  });
  assert(
    !/fixture-bootstrap|sentrybox\.v1\.fixture/u.test(html),
    "APK contains fixture entry code",
  );
  const sha256 = createHash("sha256").update(readFileSync(apk)).digest("hex");
  writeFileSync(
    output,
    JSON.stringify(
      {
        schemaVersion: 1,
        channel: "preview",
        android: {
          version,
          versionCode: code,
          size: stat.size,
          sha256,
          url: `https://github.com/pbuchman/sentrybox/releases/download/v${version}/SentryBox-${version}-android.apk`,
        },
      },
      null,
      2,
    ) + "\n",
  );
  process.stdout.write(
    `Verified SentryBox Android ${version} (${code}) and generated unpublished Preview metadata.\n`,
  );
}

const [mode, apk, output] = process.argv.slice(2);
if (mode === "check-config") configuration();
else if (mode === "verify-apk") verify(apk, output);
else throw new Error("Expected check-config or verify-apk");
