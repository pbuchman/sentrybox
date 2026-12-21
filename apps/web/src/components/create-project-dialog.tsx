import { usePreferences } from "../preferences.js";
import {
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { OperatorApi } from "../api/client.js";
import {
  canonicalProjectForm,
  projectFormErrors,
  projectName,
  type ProjectEntry,
  type ProjectForm,
  type ProjectReceipt,
} from "../api/project-contract.js";
import { Icon } from "./icons.js";
import { IntegrationGuide } from "./integration-guide.js";

const ATTEMPT_PREFIX = "sentrybox.project-create.v1.";
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const MAX_ATTEMPTS_PER_TAB = 32;
const REQUEST_DEADLINE_MS = 15_000;

interface CreateProjectDialogProps {
  readonly api: OperatorApi;
  readonly canCreate: boolean;
  readonly onCreated: (project: ProjectEntry) => void;
  readonly onReceived: () => void;
  readonly onDismiss: () => void;
  readonly onOpenProject: (slug: string) => void;
}

export function CreateProjectDialog({
  api,
  canCreate,
  onCreated,
  onReceived,
  onDismiss,
  onOpenProject,
}: CreateProjectDialogProps) {
  const { source } = usePreferences();
  const slugInput = useRef<HTMLInputElement>(null);
  const tokenInput = useRef<HTMLInputElement>(null);
  const nameHint = useId(),
    slugHint = useId(),
    tokenHint = useId();
  const [submitted, setSubmitted] = useState(false);
  const [verified, setVerified] = useState<"checking" | "failed" | "ready">(
    "checking",
  );
  const [check, setCheck] = useState(0);
  const heading = useId();
  const description = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const active = useRef<{
    controller: AbortController;
    dispatched: boolean;
  } | null>(null);
  const alive = useRef(true);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [token, setToken] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ProjectReceipt | null>(null);
  const [copyMessage, setCopyMessage] = useState("");
  const errors = projectFormErrors(slug, name);
  const invalidName = Boolean(errors.name && (submitted || name.length > 0));
  const invalidSlug = Boolean(errors.slug && (submitted || slug.length > 0));
  const invalidToken =
    submitted && !pending && !problem && !/^[a-f0-9]{64}$/u.test(token);
  useLayoutEffect(() => {
    // Cancel preparation when the catalogue revokes creation. Once sent,
    // the request may already have issued a key, so keep its response.
    if (!canCreate && !receipt && !active.current?.dispatched) {
      active.current?.controller.abort();
      onDismiss();
    }
  }, [canCreate, pending, receipt, onDismiss]);

  useEffect(() => {
    if (!receipt) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(4000),
    ]);
    setVerified("checking");
    void api
      .listProjects(signal)
      .then(({ items }) => {
        if (!controller.signal.aborted)
          setVerified(
            items.some(
              (item) =>
                item.enabled &&
                item.id === receipt.project.id &&
                item.slug === receipt.project.slug,
            )
              ? "ready"
              : "failed",
          );
      })
      .catch(() => {
        if (!controller.signal.aborted) setVerified("failed");
      });
    return () => controller.abort();
  }, [api, receipt, check]);
  useEffect(() => {
    function reveal() {
      const target = document.activeElement;
      if (
        target instanceof HTMLInputElement &&
        dialog.current?.contains(target)
      )
        target.scrollIntoView({ block: "nearest" });
    }
    window.addEventListener("resize", reveal);
    return () => window.removeEventListener("resize", reveal);
  }, []);

  useLayoutEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    alive.current = true;
    if (typeof node.showModal === "function") node.showModal();
    else node.open = true; // Non-browser DOM harnesses do not implement showModal.
    nameInput.current?.focus();
    return () => {
      alive.current = false;
      active.current?.controller.abort();
      if (typeof node.close === "function" && node.open) node.close();
    };
  }, []);

  useLayoutEffect(() => {
    if (receipt !== null) resultHeading.current?.focus();
    // The disabled submit button lost focus while the request was in flight.
    else if (!pending && problem !== null) errorMessage.current?.focus();
  }, [pending, problem, receipt]);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!canCreate || active.current !== null || receipt !== null) return;

    setSubmitted(true);
    setProblem(null);
    const form = canonicalProjectForm(slug, name);
    if (form === null || !/^[a-f0-9]{64}$/u.test(token)) {
      const first = errors.name
        ? nameInput
        : errors.slug
          ? slugInput
          : tokenInput;
      first.current?.focus();
      return;
    }
    setSubmitted(false);
    const controller = new AbortController();
    const requestSignal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(REQUEST_DEADLINE_MS),
    ]);
    const attempt = { controller, dispatched: false };
    active.current = attempt;
    setPending(true);
    setProblem(null);
    setToken("");
    try {
      let operationId: string;
      try {
        const key = await attemptRecordKey(form, source);
        requestSignal.throwIfAborted();
        operationId = prepareAttempt(key);
      } catch {
        if (!controller.signal.aborted)
          setProblem(
            "This tab could not keep a retry record. Nothing was sent.",
          );
        return;
      }
      attempt.dispatched = true;
      const result = await api.createProject(
        form,
        token,
        operationId,
        requestSignal,
      );
      if (controller.signal.aborted) return;
      if (requestSignal.aborted || result.kind === "uncertain") {
        setProblem(
          "Creation could not be confirmed. Retry in this tab with the same project details and token.",
        );
      } else if (result.kind === "created") {
        setReceipt(result.receipt);
        onCreated(result.receipt.project);
      } else if (result.kind === "conflict") {
        setProblem(
          "This slug is already in use or the earlier attempt cannot return its key. Check the project list before starting another request.",
        );
      } else if (result.kind === "denied") {
        setProblem(
          "Project creation is not permitted. Check the provisioning token and try again.",
        );
      } else {
        setProblem(
          "The project details were not accepted. Check the name and slug.",
        );
      }
    } catch {
      if (!controller.signal.aborted)
        setProblem(
          "Creation could not be confirmed. Retry in this tab with the same project details and token.",
        );
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  };

  const copy = async (value: string, label: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      if (alive.current) setCopyMessage(`${label} copied.`);
    } catch {
      if (alive.current)
        setCopyMessage(
          `Copy unavailable. You can select the ${label} text directly.`,
        );
    }
  };

  return (
    <dialog
      ref={dialog}
      className="project-dialog"
      aria-labelledby={heading}
      aria-describedby={description}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
    >
      <div className="project-dialog-top">
        <h2 id={heading}>New project</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Close new project"
          onClick={onDismiss}
        >
          <Icon name="close" />
        </button>
      </div>
      <ol className="integration-steps" aria-label="Setup steps">
        <li>Create project</li>
        <li>Connect application</li>
        <li>Verify integration</li>
      </ol>
      {receipt === null ? (
        <form
          className="project-create-form"
          autoComplete="off"
          noValidate
          onChange={() => setProblem(null)}
          onSubmit={(event) => {
            void submit(event);
          }}
        >
          <p id={description}>
            Creates a project and one backend ingest key for{" "}
            <strong>staging</strong>. External delivery stays off.
          </p>
          <label>
            Project name
            <input
              ref={nameInput}
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={invalidName}
              aria-describedby={nameHint}
              required
              disabled={pending}
            />
          </label>
          <p
            id={nameHint}
            className={invalidName ? "project-hint invalid" : "project-hint"}
            aria-live="polite"
          >
            {[...projectName(name)].length} of 100 characters after trimming and
            Unicode normalization. {invalidName ? errors.name : ""}
          </p>
          <label>
            Project slug
            <input
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              autoCapitalize="none"
              spellCheck={false}
              ref={slugInput}
              aria-invalid={invalidSlug}
              aria-describedby={slugHint}
              placeholder="example-backend"
              required
              disabled={pending}
            />
          </label>
          <p
            id={slugHint}
            className={invalidSlug ? "project-hint invalid" : "project-hint"}
          >
            {errors.slug ??
              "Use 1–63 lowercase letters, digits or hyphens. Start with a letter."}
          </p>
          <label>
            Provisioning token
            <input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              ref={tokenInput}
              aria-invalid={invalidToken}
              aria-describedby={invalidToken ? tokenHint : undefined}
              required
              disabled={pending}
            />
          </label>
          {invalidToken ? (
            <p className="project-hint invalid" id={tokenHint}>
              Enter a valid provisioning token.
            </p>
          ) : null}
          {problem === null ? null : (
            <p
              ref={errorMessage}
              className="project-create-error"
              role="alert"
              tabIndex={-1}
            >
              {problem}
            </p>
          )}
          {pending ? <p role="status">Creating project…</p> : null}
          <div className="project-dialog-actions">
            <button type="button" className="button" onClick={onDismiss}>
              Cancel
            </button>
            <button
              type="submit"
              className="button button-primary"
              disabled={pending || !canCreate}
            >
              Create project
            </button>
          </div>
        </form>
      ) : (
        <div className="project-create-result">
          <h3 ref={resultHeading} tabIndex={-1}>
            Staging project created
          </h3>
          <p id={description}>
            <strong>Save the private DSN securely before closing.</strong>{" "}
            You’ll need it to connect your backend to {receipt.project.name} (
            {receipt.project.slug}). External delivery is off.
          </p>
          <div className="project-copy-field">
            <span>Ingestion URL</span>
            <code>{receipt.ingest.url}</code>
            <button
              className="button"
              type="button"
              onClick={() => {
                void copy(receipt.ingest.url, "URL");
              }}
            >
              Copy URL
            </button>
          </div>
          <div className="project-copy-field">
            <span>DSN</span>
            <code data-testid="project-dsn">{receipt.ingest.dsn}</code>
            <button
              className="button"
              type="button"
              onClick={() => {
                void copy(receipt.ingest.dsn, "DSN");
              }}
            >
              Copy DSN
            </button>
          </div>
          <p className="project-copy-status" role="status">
            {copyMessage}
          </p>
          <IntegrationGuide
            api={api}
            project={receipt.project}
            onReceived={onReceived}
          />
          {verified === "failed" ? (
            <p role="status">
              Project access could not be verified.{" "}
              <button
                className="button"
                type="button"
                onClick={() => setCheck((n) => n + 1)}
              >
                Retry project access
              </button>
            </p>
          ) : null}
          <div className="project-dialog-actions">
            <button className="button" type="button" onClick={onDismiss}>
              Done
            </button>
            <button
              className="button button-primary"
              type="button"
              disabled={verified !== "ready"}
              onClick={() => onOpenProject(receipt.project.slug)}
            >
              Open project
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

async function attemptRecordKey(
  form: ProjectForm,
  source: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(
    JSON.stringify([form.slug, form.name]),
  );
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const fingerprint = [...digest]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
  return ATTEMPT_PREFIX + (source === "fixture" ? "demo." : "") + fingerprint;
}

function prepareAttempt(key: string): string {
  // Tab-scoped storage survives dialog closure and reload, but two open tabs
  // cannot replace each other's lost-response receipt. Never evict an attempt.
  // Preserve existing live retry identities across upgrades.
  const storage = window.sessionStorage;
  const existing = storage.getItem(key);
  if (existing !== null) {
    if (!UUID.test(existing)) throw new Error("Invalid project retry record.");
    return existing;
  }
  let attempts = 0;
  for (let index = 0; index < storage.length; index++) {
    if (storage.key(index)?.startsWith(ATTEMPT_PREFIX)) attempts++;
  }
  if (attempts >= MAX_ATTEMPTS_PER_TAB)
    throw new Error("Project retry record limit reached.");
  const id = crypto.randomUUID();
  storage.setItem(key, id);
  if (storage.getItem(key) !== id)
    throw new Error("Project retry record was not retained.");
  return id;
}
