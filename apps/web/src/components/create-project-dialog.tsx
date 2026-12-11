import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { OperatorApi } from "../api/client.js";
import {
  canonicalProjectForm,
  type ProjectEntry,
  type ProjectForm,
  type ProjectReceipt,
} from "../api/project-contract.js";
import { Icon } from "./icons.js";

const ATTEMPT_PREFIX = "sentrybox.project-create.v1.";
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const MAX_ATTEMPTS_PER_TAB = 32;
const REQUEST_DEADLINE_MS = 15_000;

interface CreateProjectDialogProps {
  readonly api: OperatorApi;
  readonly onCreated: (project: ProjectEntry) => void;
  readonly onDismiss: () => void;
  readonly onOpenProject: (slug: string) => void;
}

export function CreateProjectDialog({
  api,
  onCreated,
  onDismiss,
  onOpenProject,
}: CreateProjectDialogProps) {
  const heading = useId();
  const description = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const active = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [token, setToken] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ProjectReceipt | null>(null);
  const [copyMessage, setCopyMessage] = useState("");

  useLayoutEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    alive.current = true;
    if (typeof node.showModal === "function") node.showModal();
    else node.open = true; // Non-browser DOM harnesses do not implement showModal.
    nameInput.current?.focus();
    return () => {
      alive.current = false;
      active.current?.abort();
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
    if (active.current !== null || receipt !== null) return;
    const form = canonicalProjectForm(slug, name);
    if (form === null) {
      setProblem(
        "Use a project name of 1–100 characters and a lowercase slug that starts with a letter.",
      );
      return;
    }
    if (!/^[a-f0-9]{64}$/u.test(token)) {
      setProblem("Enter a valid provisioning token.");
      return;
    }
    const controller = new AbortController();
    const requestSignal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(REQUEST_DEADLINE_MS),
    ]);
    active.current = controller;
    setPending(true);
    setProblem(null);
    setToken("");
    try {
      let operationId: string;
      try {
        operationId = await prepareAttempt(form, controller.signal);
      } catch {
        if (!controller.signal.aborted)
          setProblem(
            "This tab could not keep a retry record. Nothing was sent.",
          );
        return;
      }
      if (controller.signal.aborted) return;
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
      {receipt === null ? (
        <form
          className="project-create-form"
          autoComplete="off"
          onSubmit={(event) => {
            void submit(event);
          }}
        >
          <p id={description}>
            Creates a project and one backend ingest key for{" "}
            <strong>staging</strong>.
          </p>
          <label>
            Project name
            <input
              ref={nameInput}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={200}
              required
              disabled={pending}
            />
          </label>
          <label>
            Project slug
            <input
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              autoCapitalize="none"
              spellCheck={false}
              maxLength={63}
              placeholder="example-backend"
              required
              disabled={pending}
            />
          </label>
          <label>
            Provisioning token
            <input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={64}
              required
              disabled={pending}
            />
          </label>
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
              disabled={pending}
            >
              Create project
            </button>
          </div>
        </form>
      ) : (
        <div className="project-create-result">
          <h3 ref={resultHeading} tabIndex={-1}>
            Staging ingest is ready
          </h3>
          <p id={description}>
            Copy the values into your backend’s protected configuration. Set the
            SDK environment to <strong>staging</strong>.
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
          <div className="project-dialog-actions">
            <button className="button" type="button" onClick={onDismiss}>
              Done
            </button>
            <button
              className="button button-primary"
              type="button"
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

async function prepareAttempt(
  form: ProjectForm,
  signal: AbortSignal,
): Promise<string> {
  const bytes = new TextEncoder().encode(
    JSON.stringify([form.slug, form.name]),
  );
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  signal.throwIfAborted();
  const fingerprint = [...digest]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
  // Tab-scoped storage survives dialog closure and reload, but two open tabs
  // cannot replace each other's lost-response receipt. Never evict an attempt.
  const key = ATTEMPT_PREFIX + fingerprint;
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
