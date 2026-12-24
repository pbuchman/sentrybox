import { z } from "zod";
import { noticeSchema, type Notice } from "./notice.js";

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// The caller supplies the approved operator origin from server configuration.
function render(
  subject: string,
  lines: string[],
  consoleOrigin: URL,
  taskId?: number,
  deliveryId?: string,
): RenderedMail {
  if (
    consoleOrigin.protocol !== "https:" ||
    consoleOrigin.href !== consoleOrigin.origin + "/"
  )
    throw new Error("Invalid operator origin");
  const url = new URL(consoleOrigin);
  if (taskId !== undefined) url.searchParams.set("agentTask", String(taskId));
  const before = lines.join("\n") + "\n\nSentryBox\n";
  const after = deliveryId ? `\nIdentyfikator wysyłki ${deliveryId}` : "";
  const link = escapeHtml(url.href);
  return {
    subject,
    text: before + url.href + after,
    html: `<pre>${escapeHtml(before)}<a href="${link}">${link}</a>${escapeHtml(after)}</pre>`,
  };
}

const plurals = new Intl.PluralRules("pl");
function occurrences(count: number): string {
  const form = plurals.select(count);
  return form === "one"
    ? "wystąpienie"
    : form === "few"
      ? "wystąpienia"
      : "wystąpień";
}

export function renderNotice(
  notice: Notice,
  consoleOrigin: URL,
  deliveryId: string,
): RenderedMail {
  if (
    !noticeSchema.safeParse(notice).success ||
    !z.uuid().safeParse(deliveryId).success
  )
    throw new Error("Invalid notice");
  const n = notice;
  return render(
    `[SentryBox][ZLECENIE] ${n.project} · #${n.taskId} · r${n.revision}`,
    [
      "Dane zlecenia",
      `Projekt ${n.projectName} (${n.project}) · ${n.environment}${n.release ? ` · wersja ${n.release}` : ""}`,
      `Zlecenie #${n.taskId} · rewizja ${n.revision} · grupa #${n.issueId} · generacja ${n.generation}`,
      `Wybrane wystąpienie ${n.eventId}`,
      `Czas wystąpienia ${n.occurredAt} · ${n.occurrenceCount} ${occurrences(n.occurrenceCount)} w grupie`,
      "",
      "Problem · dane diagnostyczne",
      n.exceptionType ? `${n.exceptionType} · ${n.description}` : n.description,
      "",
      "Instrukcje operatora",
      n.instructions ?? "Brak dodatkowych instrukcji",
    ],
    consoleOrigin,
    n.taskId,
    deliveryId,
  );
}

export function renderTest(code: string, consoleOrigin: URL): RenderedMail {
  if (!/^SB-TEST-[A-Z0-9]{8}$/u.test(code))
    throw new Error("Invalid test code");
  return render(
    `[SentryBox][TEST] ${code}`,
    [
      "TEST · tylko do odnotowania (log only)",
      `Kod próby ${code}`,
      "Przykład fikcyjny · Atlas Demo · po odświeżeniu znika wybrany filtr.",
      "Odnotuj kod wyłącznie w istniejącej rozmowie. Nie odpowiadaj, nie twórz czatów, nie podejmuj pracy ani nie zmieniaj repozytorium lub produkcji.",
    ],
    consoleOrigin,
  );
}
