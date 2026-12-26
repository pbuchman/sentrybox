import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { URL } from "node:url";

import {
  applyAndWriteProjectConfiguration,
  applyProjectConfiguration,
  disableCodeAgentDestinations,
  disableLegacyForwarding,
  enableCodeAgentDestinations,
  openAdminDatabase,
  validateStoredProjectConfiguration,
  verifyProtectedRuntimeBindings,
} from "./generate-project-config.mjs";
import {
  validateDeliveryTransition,
  validateHomeDevConfiguration,
  validateProjectConfiguration,
} from "./validate-project-config.mjs";

const CREATED_AT = "2026-07-28T12:00:00.000Z";
const ENABLED_AT = "2026-07-28T13:00:00.000Z";
const CONFIG = JSON.parse(
  readFileSync(
    new URL("../../deploy/home-dev/config.example.json", import.meta.url),
    "utf8",
  ),
);

test("standalone bootstrap accepts an independent staging project and empty browser origins", () => {
  const configuration = JSON.parse(
    readFileSync(
      new URL("../../deploy/standalone/projects.json", import.meta.url),
      "utf8",
    ),
  );
  const database = fixtureDatabase();
  try {
    const { dsns } = applyProjectConfiguration({
      database,
      configuration,
      createdAt: CREATED_AT,
    });
    assert.equal(dsns.length, 1);
    assert.equal(dsns[0].environment, "staging");
    assert.equal(new URL(dsns[0].dsn).origin, configuration.publicBaseUrl);
    validateStoredProjectConfiguration({
      database,
      configuration,
      environment: "staging",
      expectedWebhookMode: "disabled",
    });
    assert.throws(
      () => validateHomeDevConfiguration(configuration),
      /version 1/u,
    );
    for (const origin of [
      "https://*.example.com",
      "https://example.com/path",
      "http://example.com",
    ]) {
      const invalid = clone(configuration);
      invalid.ingestKeys[0].allowedOrigins = [origin];
      assert.throws(() => validateProjectConfiguration(invalid));
    }
  } finally {
    database.close();
  }
});

test("the canonical configuration defines two projects and four environment-bound keys", () => {
  const configuration = validateProjectConfiguration(CONFIG);

  assert.deepEqual(
    configuration.projects.map(({ slug }) => slug),
    ["intexuraos-backend", "intexuraos-web"],
  );
  assert.deepEqual(
    configuration.ingestKeys.map(({ id }) => id),
    [
      "intexuraos-backend-dev",
      "intexuraos-backend-prod",
      "intexuraos-web-dev",
      "intexuraos-web-prod",
    ],
  );
});

test("the bundled configuration starts every environment with forwarding permanently disabled", () => {
  const configuration = validateProjectConfiguration(CONFIG);
  const database = fixtureDatabase();
  let keyByte = 70;

  applyProjectConfiguration({
    database,
    configuration,
    createdAt: CREATED_AT,
    randomBytes: () => Buffer.alloc(16, keyByte++),
  });

  const forwarding = database
    .prepare(
      `SELECT environment, forwarding_mode, forwarding_secret_ref
       FROM project_ingest_keys
       ORDER BY project_id, environment`,
    )
    .all();
  assert.deepEqual(forwarding, [
    {
      environment: "dev",
      forwarding_mode: "disabled",
      forwarding_secret_ref: null,
    },
    {
      environment: "prod",
      forwarding_mode: "disabled",
      forwarding_secret_ref: null,
    },
    {
      environment: "dev",
      forwarding_mode: "disabled",
      forwarding_secret_ref: null,
    },
    {
      environment: "prod",
      forwarding_mode: "disabled",
      forwarding_secret_ref: null,
    },
  ]);
  assert.deepEqual(
    [
      ...new Set(
        configuration.ingestKeys.map(({ codeAgent }) => codeAgent.secretRef),
      ),
    ].sort(),
    ["CODE_AGENT_HMAC_DEV", "CODE_AGENT_HMAC_PROD"],
  );
  database.close();
});

test("duplicate project IDs, slugs, key IDs, and project/environment pairs are rejected", () => {
  for (const mutate of [
    (copy) => {
      copy.projects[1].id = copy.projects[0].id;
    },
    (copy) => {
      copy.projects[1].slug = copy.projects[0].slug;
    },
    (copy) => {
      copy.ingestKeys[1].id = copy.ingestKeys[0].id;
    },
    (copy) => {
      copy.ingestKeys[1].projectId = copy.ingestKeys[0].projectId;
      copy.ingestKeys[1].environment = copy.ingestKeys[0].environment;
    },
  ]) {
    const copy = clone(CONFIG);
    mutate(copy);
    assert.throws(() => validateProjectConfiguration(copy), /duplicate/u);
  }
});

test("a key identity cannot disagree with its project or environment", () => {
  const copy = clone(CONFIG);
  copy.ingestKeys[0].environment = "prod";

  assert.throws(
    () => validateProjectConfiguration(copy),
    /key identity.*environment/u,
  );
});

test("every key requires a non-empty exact browser-origin allowlist", () => {
  const copy = clone(CONFIG);
  copy.ingestKeys[0].allowedOrigins = [];

  assert.throws(() => validateProjectConfiguration(copy), /allowedOrigins/u);
});

test("the exact local Vite origin is allowed only for development keys", () => {
  const configuration = validateProjectConfiguration(CONFIG);
  const developmentKeys = configuration.ingestKeys.filter(
    ({ environment }) => environment === "dev",
  );
  const productionKeys = configuration.ingestKeys.filter(
    ({ environment }) => environment === "prod",
  );

  assert.ok(
    developmentKeys.every(({ allowedOrigins }) =>
      allowedOrigins.includes("http://localhost:3000"),
    ),
  );
  assert.ok(
    productionKeys.every(
      ({ allowedOrigins }) => !allowedOrigins.includes("http://localhost:3000"),
    ),
  );

  const productionCopy = clone(CONFIG);
  productionCopy.ingestKeys[1].allowedOrigins.push("http://localhost:3000");
  assert.throws(
    () => validateProjectConfiguration(productionCopy),
    /local Vite origin.*development/u,
  );

  for (const invalidOrigin of [
    "http://127.0.0.1:3000",
    "http://localhost:3001",
    "http://localhost:3000/path",
    "http://localhost:3000?query=true",
  ]) {
    const developmentCopy = clone(CONFIG);
    developmentCopy.ingestKeys[0].allowedOrigins.push(invalidOrigin);
    assert.throws(
      () => validateProjectConfiguration(developmentCopy),
      /exact HTTPS origin|local Vite origin/u,
    );
  }
});

test("legacy forwarding and Code Agent destinations cannot cross environments", () => {
  const forwarding = clone(CONFIG);
  forwarding.ingestKeys[0].forwarding.environment = "prod";
  assert.throws(
    () => validateProjectConfiguration(forwarding),
    /forwarding environment/u,
  );

  const codeAgent = clone(CONFIG);
  codeAgent.ingestKeys[0].codeAgent.environment = "prod";
  assert.throws(
    () => validateProjectConfiguration(codeAgent),
    /Code Agent environment/u,
  );
});

test("Code Agent delivery starts disabled and live activation requires an immutable baseline", () => {
  assert.throws(
    () =>
      validateDeliveryTransition({
        from: "disabled",
        to: "live",
        enabledAt: null,
      }),
    /baseline timestamp/u,
  );
  assert.throws(
    () =>
      validateDeliveryTransition({
        from: "disabled",
        to: "disabled",
        enabledAt: ENABLED_AT,
      }),
    /disabled.*timestamp/u,
  );
  assert.throws(
    () =>
      validateDeliveryTransition({
        from: "live",
        to: "live",
        enabledAt: ENABLED_AT,
      }),
    /already live/u,
  );
  assert.deepEqual(
    validateDeliveryTransition({
      from: "disabled",
      to: "live",
      enabledAt: ENABLED_AT,
    }),
    { from: "disabled", to: "live", enabledAt: ENABLED_AT },
  );
});

test("generation inserts only four unique key hashes and never persists clear DSNs", () => {
  const database = fixtureDatabase();
  const keys = [
    Buffer.alloc(16, 1),
    Buffer.alloc(16, 2),
    Buffer.alloc(16, 3),
    Buffer.alloc(16, 4),
  ];

  const result = applyProjectConfiguration({
    database,
    configuration: CONFIG,
    createdAt: CREATED_AT,
    randomBytes: () => keys.shift(),
  });

  assert.equal(result.dsns.length, 4);
  assert.equal(
    database.prepare("SELECT count(*) AS count FROM projects").get().count,
    2,
  );
  const stored = database
    .prepare(
      `SELECT public_key_hash, webhook_mode, webhook_target_url,
              webhook_secret_ref, enabled_at
       FROM project_ingest_keys
       ORDER BY id`,
    )
    .all();
  assert.equal(stored.length, 4);
  assert.equal(
    new Set(
      stored.map(({ public_key_hash }) => public_key_hash.toString("hex")),
    ).size,
    4,
  );
  assert.ok(
    stored.every(({ public_key_hash }) => public_key_hash.length === 32),
  );
  assert.ok(stored.every(({ webhook_mode }) => webhook_mode === "disabled"));
  assert.ok(
    stored.every(({ webhook_target_url }) => webhook_target_url === null),
  );
  assert.ok(
    stored.every(({ webhook_secret_ref }) => webhook_secret_ref === null),
  );
  assert.ok(stored.every(({ enabled_at }) => enabled_at === null));
  for (const { dsn } of result.dsns) {
    const clearKey = new URL(dsn).username;
    assert.ok(clearKey.length > 0);
    assert.equal(
      database
        .prepare(
          `SELECT count(*) AS count
           FROM project_ingest_keys
           WHERE CAST(public_key_hash AS TEXT) LIKE ?`,
        )
        .get(`%${clearKey}%`).count,
      0,
    );
  }
  assert.doesNotThrow(() =>
    validateStoredProjectConfiguration({
      database,
      configuration: CONFIG,
      expectedWebhookMode: "disabled",
    }),
  );
  database.close();
});

test("duplicate generated keys abort the entire configuration transaction", () => {
  const database = fixtureDatabase();

  assert.throws(
    () =>
      applyProjectConfiguration({
        database,
        configuration: CONFIG,
        createdAt: CREATED_AT,
        randomBytes: () => Buffer.alloc(16, 7),
      }),
    /duplicate generated public key/u,
  );
  assert.equal(
    database.prepare("SELECT count(*) AS count FROM projects").get().count,
    0,
  );
  database.close();
});

test("project configuration identifies missing SentryBox migrations", () => {
  const database = openAdminDatabase(":memory:");
  let generatedKey = 0;
  try {
    assert.throws(
      () =>
        applyProjectConfiguration({
          database,
          configuration: CONFIG,
          createdAt: CREATED_AT,
          randomBytes: () => Buffer.alloc(16, (generatedKey += 1)),
        }),
      /SentryBox database migrations must run/u,
    );
  } finally {
    database.close();
  }
});

test("the CLI prints generated DSNs once and never reveals them on a retry", () => {
  const directory = mkdtempSync(join(tmpdir(), "error-hub-project-config-"));
  const databasePath = join(directory, "error-hub.sqlite");
  writeFileSync(databasePath, "", { mode: 0o600 });
  const database = openAdminDatabase(databasePath);
  database.exec(
    readFileSync(
      new URL(
        "../../apps/server/src/storage/migrations/001_initial.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  database.close();
  const command = [
    new URL("./generate-project-config.mjs", import.meta.url).pathname,
    "--database",
    databasePath,
    "--config",
    new URL("../../deploy/home-dev/config.example.json", import.meta.url)
      .pathname,
  ];
  try {
    const generated = spawnSync(process.execPath, command, {
      encoding: "utf8",
    });
    assert.equal(generated.status, 0, generated.stderr);
    assert.match(generated.stdout, /Generated DSNs/u);
    for (const key of CONFIG.ingestKeys) {
      assert.equal(
        generated.stdout.split(`${key.id}=`).length - 1,
        1,
        `${key.id} must appear exactly once`,
      );
    }

    const retry = spawnSync(process.execPath, command, { encoding: "utf8" });
    assert.equal(retry.status, 1);
    assert.equal(retry.stdout, "");
    assert.match(retry.stderr, /implicit DSN rotation is forbidden/u);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a failed one-time DSN write rolls back every generated key", () => {
  const database = fixtureDatabase();
  let keyByte = 20;

  assert.throws(
    () =>
      applyAndWriteProjectConfiguration({
        database,
        configuration: CONFIG,
        createdAt: CREATED_AT,
        randomBytes: () => Buffer.alloc(16, keyByte++),
        writeOutput: () => {
          throw new Error("operator output disconnected");
        },
      }),
    /operator output disconnected/u,
  );
  assert.equal(
    database.prepare("SELECT count(*) AS count FROM projects").get().count,
    0,
  );
  assert.equal(
    database.prepare("SELECT count(*) AS count FROM project_ingest_keys").get()
      .count,
    0,
  );
  database.close();
});

test("live activation atomically uses the environment-bound target and one explicit baseline", () => {
  const database = fixtureDatabase();
  let byte = 10;
  applyProjectConfiguration({
    database,
    configuration: CONFIG,
    createdAt: CREATED_AT,
    randomBytes: () => Buffer.alloc(16, byte++),
  });

  enableCodeAgentDestinations({
    database,
    configuration: CONFIG,
    enabledAt: ENABLED_AT,
    environment: "dev",
  });

  const rows = database
    .prepare(
      `SELECT environment, webhook_mode, webhook_target_url,
              webhook_secret_ref, enabled_at
       FROM project_ingest_keys
       ORDER BY project_id, environment`,
    )
    .all();
  assert.ok(
    rows
      .filter(({ environment }) => environment === "dev")
      .every(
        ({ webhook_mode, enabled_at }) =>
          webhook_mode === "live" && enabled_at === ENABLED_AT,
      ),
  );
  assert.ok(
    rows
      .filter(({ environment }) => environment === "prod")
      .every(
        ({
          webhook_mode,
          enabled_at,
          webhook_target_url,
          webhook_secret_ref,
        }) =>
          webhook_mode === "disabled" &&
          enabled_at === null &&
          webhook_target_url === null &&
          webhook_secret_ref === null,
      ),
  );
  assert.equal(
    rows.find(({ environment }) => environment === "dev").webhook_target_url,
    "https://dev.intexuraos.cloud/api/code/webhooks/sentry",
  );
  assert.throws(
    () =>
      enableCodeAgentDestinations({
        database,
        configuration: CONFIG,
        enabledAt: "2026-07-28T14:00:00.000Z",
        environment: "dev",
      }),
    /already live/u,
  );
  disableCodeAgentDestinations({
    database,
    configuration: CONFIG,
    disabledAt: "2026-07-28T15:00:00.000Z",
    environment: "dev",
  });
  assert.doesNotThrow(() =>
    validateStoredProjectConfiguration({
      database,
      configuration: CONFIG,
      expectedWebhookMode: "disabled",
    }),
  );
  database.close();
});

test("the CLI requires an explicit environment for Code Agent activation", () => {
  const script = new URL("./generate-project-config.mjs", import.meta.url)
    .pathname;
  const common = [
    script,
    "--database",
    "/does/not/matter.sqlite",
    "--config",
    "/does/not/matter.json",
    "--enable-code-agent-at",
    ENABLED_AT,
  ];

  const missing = spawnSync(process.execPath, common, { encoding: "utf8" });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /--environment is required/u);

  const invalid = spawnSync(
    process.execPath,
    [...common, "--environment", "qa"],
    {
      encoding: "utf8",
    },
  );
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /--environment must be dev or prod/u);
});

test("the retained migration-only shadow transition can disable a legacy environment atomically", () => {
  const database = fixtureDatabase();
  const migrationConfiguration = clone(CONFIG);
  for (const key of migrationConfiguration.ingestKeys.filter(
    ({ environment }) => environment === "dev",
  )) {
    key.forwarding = {
      mode: "shadow",
      environment: "dev",
      secretRef: "LEGACY_MIGRATION_DSN_DEV",
    };
  }
  let keyByte = 30;
  applyProjectConfiguration({
    database,
    configuration: migrationConfiguration,
    createdAt: CREATED_AT,
    randomBytes: () => Buffer.alloc(16, keyByte++),
  });

  disableLegacyForwarding({
    database,
    configuration: migrationConfiguration,
    environment: "dev",
    disabledAt: "2026-08-04T13:00:00.000Z",
  });

  const rows = database
    .prepare(
      `SELECT environment, forwarding_mode, forwarding_secret_ref
       FROM project_ingest_keys
       ORDER BY project_id, environment`,
    )
    .all();
  assert.ok(
    rows
      .filter(({ environment }) => environment === "dev")
      .every(
        ({ forwarding_mode, forwarding_secret_ref }) =>
          forwarding_mode === "disabled" && forwarding_secret_ref === null,
      ),
  );
  assert.ok(
    rows
      .filter(({ environment }) => environment === "prod")
      .every(
        ({ forwarding_mode, forwarding_secret_ref }) =>
          forwarding_mode === "disabled" && forwarding_secret_ref === null,
      ),
  );
  assert.doesNotThrow(() =>
    validateStoredProjectConfiguration({
      database,
      configuration: migrationConfiguration,
      environment: "dev",
      expectedWebhookMode: "disabled",
      expectedForwardingMode: "disabled",
    }),
  );
  assert.throws(
    () =>
      disableLegacyForwarding({
        database,
        configuration: migrationConfiguration,
        environment: "dev",
        disabledAt: "2026-08-04T14:00:00.000Z",
      }),
    /not in shadow mode/u,
  );
  database.close();
});

function fixtureDatabase() {
  const database = openAdminDatabase(":memory:");
  database.exec(
    readFileSync(
      new URL(
        "../../apps/server/src/storage/migrations/001_initial.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  return database;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test("add and rotate retry against their prepared predecessor and preserve unrelated settings", async () => {
  const { prepareKeyChange, applyKeyChange } =
    await import("./manage-ingest-key.mjs");
  const configuration = JSON.parse(
    readFileSync(
      new URL("../../deploy/standalone/projects.json", import.meta.url),
      "utf8",
    ),
  );
  const database = fixtureDatabase();
  try {
    applyProjectConfiguration({
      database,
      configuration,
      createdAt: CREATED_AT,
    });
    const first = configuration.ingestKeys[0];
    configuration.projects.push({
      id: 22,
      slug: "worker",
      name: "Worker",
      enabled: true,
    });
    configuration.ingestKeys.push({
      ...first,
      id: "worker-preview",
      projectId: 22,
      environment: "preview",
    });
    const worker = prepareKeyChange(
      database,
      configuration,
      "worker-preview",
      "add",
    );
    const apply = (receipt) => applyKeyChange(database, configuration, receipt);
    apply(worker);
    apply(worker);
    database
      .prepare(
        "UPDATE project_ingest_keys SET webhook_mode='live', webhook_target_url='https://example.test/hook',webhook_secret_ref='TEST_HOOK',enabled_at=? WHERE project_id=1",
      )
      .run(CREATED_AT);
    const rows = () =>
      database
        .prepare("SELECT * FROM project_ingest_keys ORDER BY project_id")
        .all();
    const before = rows();
    const rotation = prepareKeyChange(
      database,
      configuration,
      first.id,
      "rotate",
    );
    const competing = prepareKeyChange(
      database,
      configuration,
      first.id,
      "rotate",
    );
    apply(rotation);
    apply(rotation);
    assert.throws(() => apply(competing), /changed after preparation/u);
    const after = rows();
    assert.equal(after.length, 2);
    assert.deepEqual(after[1], before[1]);
    assert.notDeepEqual(after[0].public_key_hash, before[0].public_key_hash);
    assert.deepEqual(
      {
        ...after[0],
        public_key_hash: before[0].public_key_hash,
        updated_at: before[0].updated_at,
      },
      before[0],
    );
    const second = prepareKeyChange(
      database,
      configuration,
      first.id,
      "rotate",
    );
    apply(second);
    assert.throws(() => apply(rotation), /changed after preparation/u);
  } finally {
    database.close();
  }
});

function mixedManifest() {
  const config = clone(CONFIG);
  config.version = 3;
  config.profile = "home-dev-mixed";
  config.projects.push({
    id: 73,
    slug: "mdc-api",
    name: "Synthetic MDC",
    enabled: true,
  });
  for (const environment of ["dev", "prod", "staging"]) {
    config.ingestKeys.push({
      id: `mdc-api-${environment}`,
      projectId: 73,
      environment,
      allowedOrigins: [],
    });
  }
  return config;
}

test("mixed profile is explicit and preserves strict reference matrix", () => {
  const mixed = mixedManifest();
  assert.throws(() => validateHomeDevConfiguration(mixed), /version 1/u);
  assert.throws(
    () => validateProjectConfiguration({ ...mixed, profile: undefined }),
    /profile/u,
  );
  assert.throws(
    () =>
      validateProjectConfiguration({ ...CONFIG, profile: "home-dev-mixed" }),
    /profile/u,
  );
  const unauthorizedFields = mixedManifest();
  unauthorizedFields.ingestKeys.at(-1).unknown = "synthetic forbidden field";
  assert.throws(
    () => validateProjectConfiguration(unauthorizedFields),
    /unexpected field/u,
  );
  const normalized = validateProjectConfiguration(mixed);
  assert.equal(normalized.profile, "home-dev-mixed");
  assert.deepEqual(
    normalized.ingestKeys.slice(0, 4),
    validateHomeDevConfiguration(CONFIG).ingestKeys,
  );
  assert.ok(
    normalized.ingestKeys.slice(4).every((key) => key.codeAgent === null),
  );
  for (const edited of [
    (candidate) => {
      candidate.ingestKeys.shift();
    },
    (candidate) => {
      candidate.ingestKeys.at(-1).codeAgent = candidate.ingestKeys[0].codeAgent;
    },
    (candidate) => {
      candidate.projects.at(-1).id = 1;
    },
    (candidate) => {
      candidate.projects.at(-1).slug = "intexuraos-web";
    },
    (candidate) => {
      candidate.ingestKeys.at(-1).projectId = 999;
    },
  ]) {
    const invalid = mixedManifest();
    edited(invalid);
    assert.throws(() => validateProjectConfiguration(invalid));
  }
});

test("mixed transitions validate all rows and only change reference keys, even for shared labels", async () => {
  const { applyKeyChange, prepareKeyChange } =
    await import("./manage-ingest-key.mjs");
  const database = fixtureDatabase();
  try {
    const mixed = mixedManifest();
    applyProjectConfiguration({
      database,
      configuration: CONFIG,
      createdAt: CREATED_AT,
    });
    const transition = (configuration, environment, operation, instant) =>
      operation({
        database,
        configuration,
        environment,
        enabledAt: instant,
        disabledAt: instant,
      });
    transition(CONFIG, "dev", enableCodeAgentDestinations, ENABLED_AT);
    for (const environment of ["dev", "prod", "staging"]) {
      const prepared = prepareKeyChange(
        database,
        mixed,
        `mdc-api-${environment}`,
        "add",
      );
      applyKeyChange(database, mixed, prepared);
      applyKeyChange(database, mixed, prepared);
    }
    const rows = () =>
      database.prepare("SELECT * FROM project_ingest_keys ORDER BY id").all();
    const mdc = rows().filter((row) => row.project_id === 73);
    const later = "2026-07-28T14:00:00.000Z";
    transition(mixed, "dev", disableCodeAgentDestinations, later);
    transition(mixed, "dev", enableCodeAgentDestinations, later);
    transition(mixed, "prod", enableCodeAgentDestinations, later);
    transition(mixed, "prod", disableCodeAgentDestinations, later);
    transition(mixed, "prod", enableCodeAgentDestinations, later);
    assert.deepEqual(
      rows().filter((row) => row.project_id === 73),
      mdc,
    );
    assert.ok(
      mdc.every(
        (row) =>
          row.webhook_mode === "disabled" &&
          row.webhook_target_url === null &&
          row.webhook_secret_ref === null &&
          row.enabled_at === null &&
          row.forwarding_mode === "disabled",
      ),
    );
    assert.throws(
      () =>
        validateStoredProjectConfiguration({
          database,
          configuration: CONFIG,
          environment: "prod",
          expectedWebhookMode: "live",
          enabledAt: later,
        }),
      /project count/u,
    );
    database
      .prepare(
        "UPDATE project_ingest_keys SET cors_origins_json='[\"https://unknown.example\"]' WHERE project_id=73 AND environment='staging'",
      )
      .run();
    const invalid = rows();
    assert.throws(
      () => transition(mixed, "prod", disableCodeAgentDestinations, later),
      /does not match/u,
    );
    assert.deepEqual(rows(), invalid);
  } finally {
    database.close();
  }
});

test("mixed custom key revocation is scoped, retry-safe, and preserves rows", async () => {
  const { applyKeyChange, prepareKeyChange } =
    await import("./manage-ingest-key.mjs");
  const database = fixtureDatabase();
  try {
    const mixed = mixedManifest();
    applyProjectConfiguration({
      database,
      configuration: CONFIG,
      createdAt: CREATED_AT,
    });
    const rows = () =>
      database.prepare("SELECT * FROM project_ingest_keys ORDER BY id").all();
    for (const environment of ["dev", "prod", "staging"])
      applyKeyChange(
        database,
        mixed,
        prepareKeyChange(database, mixed, `mdc-api-${environment}`, "add"),
      );
    const before = rows();
    const keyId = "mdc-api-staging";
    const stale = prepareKeyChange(database, mixed, keyId, "rotate");
    const revoked = prepareKeyChange(database, mixed, keyId, "revoke");
    assert.equal(revoked.dsn, undefined);
    applyKeyChange(database, mixed, revoked);
    const after = rows();
    assert.equal(after.length, before.length);
    assert.deepEqual(after.slice(0, -1), before.slice(0, -1));
    assert.notDeepEqual(
      after.at(-1).public_key_hash,
      before.at(-1).public_key_hash,
    );
    applyKeyChange(database, mixed, revoked);
    assert.deepEqual(rows(), after);
    assert.throws(
      () => applyKeyChange(database, mixed, stale),
      /changed after preparation/u,
    );
    assert.throws(
      () =>
        prepareKeyChange(database, mixed, "intexuraos-backend-dev", "revoke"),
      /custom/u,
    );
    validateStoredProjectConfiguration({
      database,
      configuration: mixed,
      expectedWebhookMode: "disabled",
    });
    applyKeyChange(
      database,
      mixed,
      prepareKeyChange(database, mixed, keyId, "rotate"),
    );
    assert.notDeepEqual(
      rows().at(-1).public_key_hash,
      after.at(-1).public_key_hash,
    );
  } finally {
    database.close();
  }
});

test("mixed add refuses unexpected rows and drift without changing database", async () => {
  const { applyKeyChange, prepareKeyChange } =
    await import("./manage-ingest-key.mjs");
  const database = fixtureDatabase();
  try {
    const mixed = mixedManifest();
    applyProjectConfiguration({
      database,
      configuration: CONFIG,
      createdAt: CREATED_AT,
    });
    const receipt = prepareKeyChange(database, mixed, "mdc-api-staging", "add");
    database
      .prepare(
        "UPDATE project_ingest_keys SET cors_origins_json='[]' WHERE project_id=1 AND environment='dev'",
      )
      .run();
    const rows = () =>
      database.prepare("SELECT * FROM project_ingest_keys ORDER BY id").all();
    const before = rows();
    assert.throws(
      () => applyKeyChange(database, mixed, receipt),
      /does not match/u,
    );
    assert.deepEqual(rows(), before);
    assert.equal(
      database.prepare("SELECT 1 FROM projects WHERE id=73").get(),
      undefined,
    );
  } finally {
    database.close();
  }
});

test("key receipt reader accepts streaming stdin and rejects oversized input", async () => {
  const { Readable } = await import("node:stream");
  const { readPreparedReceipt } = await import("./manage-ingest-key.mjs");
  const delayed = Readable.from(
    (async function* () {
      yield Buffer.from('{"key');
      await new Promise((resolve) => setTimeout(resolve, 10));
      yield Buffer.from('Id":"synthetic"}');
    })(),
  );
  assert.deepEqual(await readPreparedReceipt(delayed), { keyId: "synthetic" });
  await assert.rejects(
    () => readPreparedReceipt(Readable.from([Buffer.alloc(64_000)])),
    /invalid prepared key file/u,
  );
  await assert.rejects(
    () => readPreparedReceipt(Readable.from([Buffer.from("null")])),
    /invalid prepared key file/u,
  );
});

test("managed runtime verifies every stored mixed binding without provisioning configured new keys", async (t) => {
  const { applyKeyChange, prepareKeyChange } =
    await import("./manage-ingest-key.mjs");
  const source = fixtureDatabase();
  t.after(() => source.close());
  const directory = mkdtempSync(join(tmpdir(), "sentrybox-bindings-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = join(directory, "fixture.sqlite");
  const mixed = mixedManifest();
  applyProjectConfiguration({
    database: source,
    configuration: CONFIG,
    createdAt: CREATED_AT,
  });
  await source.backup(filename);
  assert.doesNotThrow(() => verifyProtectedRuntimeBindings(filename, mixed));
  applyKeyChange(
    source,
    mixed,
    prepareKeyChange(source, mixed, "mdc-api-staging", "add"),
  );
  await source.backup(filename);
  assert.doesNotThrow(() => verifyProtectedRuntimeBindings(filename, mixed));
  const incompatible = structuredClone(mixed);
  incompatible.projects.find(({ id }) => id === 73).name = "Drift";
  assert.throws(
    () => verifyProtectedRuntimeBindings(filename, incompatible),
    /stored project does not match/u,
  );
  source
    .prepare(
      "UPDATE project_ingest_keys SET cors_origins_json = '[\"https://other.invalid\"]' WHERE project_id = 73",
    )
    .run();
  await source.backup(filename);
  assert.throws(
    () => verifyProtectedRuntimeBindings(filename, mixed),
    /stored ingest key does not match/u,
  );
});

async function verifyProtectedConfigure(environment) {
  const database = fixtureDatabase();
  database.exec(
    readFileSync(
      new URL(
        "../../apps/server/src/storage/migrations/009_runtime_project_provisions.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  try {
    applyProjectConfiguration({
      database,
      configuration: CONFIG,
      createdAt: CREATED_AT,
    });
    const check = () =>
      validateStoredProjectConfiguration({
        database,
        configuration: CONFIG,
        environment: "dev",
        expectedWebhookMode: "disabled",
      });
    const id = 73,
      slug = "runtime-fixture",
      name = "Runtime fixture";
    database
      .prepare("INSERT INTO projects VALUES(?,?,?,1,?,?)")
      .run(id, slug, name, CREATED_AT, CREATED_AT);
    const addKey = database.prepare(
      "INSERT INTO project_ingest_keys(project_id,environment,public_key_hash,cors_origins_json,forwarding_mode,webhook_mode,created_at,updated_at) VALUES(?,?,?,'[]','disabled','disabled',?,?)",
    );
    const hash = Buffer.alloc(32, 31);
    const otherEnvironment = environment === "prod" ? "staging" : "prod";
    const key = Number(
      addKey.run(id, environment, hash, CREATED_AT, CREATED_AT).lastInsertRowid,
    );
    const fingerprint = (targetEnvironment) =>
      createHash("sha256")
        .update(
          JSON.stringify(
            targetEnvironment === "prod" ? [slug, name, "prod"] : [slug, name],
          ),
        )
        .digest("hex");
    assert.throws(check);
    database
      .prepare(
        "INSERT INTO runtime_project_provisions(operation_id,project_id,key_id,request_fingerprint,derivation_version,issued_key_hash,receiver_origin_hash,created_at,current_key_hash) VALUES(?,?,?,?,1,?,?,?,?)",
      )
      .run(
        "11000000-0000-4000-8000-000000000001",
        id,
        key,
        fingerprint(otherEnvironment),
        hash,
        "1".repeat(64),
        CREATED_AT,
        hash,
      );
    assert.throws(check, /runtime project binding is invalid/u);
    database
      .prepare(
        "UPDATE runtime_project_provisions SET request_fingerprint=? WHERE project_id=?",
      )
      .run(fingerprint(environment), id);
    assert.doesNotThrow(check);
    addKey.run(
      id,
      otherEnvironment,
      Buffer.alloc(32, 32),
      CREATED_AT,
      CREATED_AT,
    );
    assert.throws(check);
    database
      .prepare(
        "DELETE FROM project_ingest_keys WHERE project_id=? AND environment=?",
      )
      .run(id, otherEnvironment);
    database
      .prepare("UPDATE project_ingest_keys SET public_key_hash=? WHERE id=?")
      .run(Buffer.alloc(32, 33), key);
    assert.throws(check);
    database
      .prepare("UPDATE project_ingest_keys SET public_key_hash=? WHERE id=?")
      .run(hash, key);

    const { prepareRuntimeKeyChange, applyRuntimeKeyChange } =
      await import("./runtime-project-key-change.mjs");
    assert.throws(() =>
      prepareRuntimeKeyChange(
        database,
        CONFIG,
        String(CONFIG.projects[0].id),
        "revoke",
      ),
    );
    const rotate = prepareRuntimeKeyChange(
      database,
      CONFIG,
      String(id),
      "rotate",
    );
    assert.equal(rotate.authority, `runtime-${environment}-v1`);
    assert.throws(() =>
      applyRuntimeKeyChange(database, CONFIG, {
        ...rotate,
        authority: `runtime-${otherEnvironment}-v1`,
      }),
    );
    assert.throws(() =>
      applyRuntimeKeyChange(database, CONFIG, { ...rotate, keyId: key + 1 }),
    );
    applyRuntimeKeyChange(database, CONFIG, rotate);
    assert.throws(() => applyRuntimeKeyChange(database, CONFIG, rotate));
    const readKey = database.prepare(
      "SELECT environment, public_key_hash FROM project_ingest_keys WHERE id=?",
    );
    const rotatedHash = createHash("sha256")
      .update(new URL(rotate.dsn).username)
      .digest();
    assert.deepEqual(readKey.get(key), {
      environment,
      public_key_hash: rotatedHash,
    });
    assert.doesNotThrow(check);
    const revoke = prepareRuntimeKeyChange(
      database,
      CONFIG,
      String(id),
      "revoke",
    );
    const forgedKey = "f".repeat(32);
    const forgedHash = createHash("sha256").update(forgedKey).digest("hex");
    assert.throws(() =>
      applyRuntimeKeyChange(database, CONFIG, {
        ...revoke,
        revokedHash: forgedHash,
      }),
    );
    assert.equal(revoke.revokedHash, undefined);
    applyRuntimeKeyChange(database, CONFIG, revoke);
    const lifecycle = database
      .prepare(
        "SELECT key_revision,key_state,issued_key_hash FROM runtime_project_provisions WHERE project_id=?",
      )
      .get(id);
    assert.deepEqual(lifecycle, {
      key_revision: 2,
      key_state: "revoked",
      issued_key_hash: hash,
    });
    const digestMatchesIngress = (digest) =>
      database
        .prepare(
          "SELECT 1 FROM project_ingest_keys WHERE project_id=? AND public_key_hash=?",
        )
        .get(id, digest);
    assert.equal(
      digestMatchesIngress(Buffer.from(forgedHash, "hex")),
      undefined,
    );
    assert.equal(digestMatchesIngress(hash), undefined);
    assert.equal(digestMatchesIngress(rotatedHash), undefined);
    database
      .prepare("UPDATE project_ingest_keys SET public_key_hash=? WHERE id=?")
      .run(hash, key);
    database
      .prepare(
        "UPDATE runtime_project_provisions SET current_key_hash=? WHERE project_id=?",
      )
      .run(hash, id);
    assert.throws(check);
  } finally {
    database.close();
  }
}
for (const environment of ["staging", "prod"]) {
  test(`protected configure partitions verified ${environment} runtime bindings without adopting or ignoring foreign rows`, () =>
    verifyProtectedConfigure(environment));
}
