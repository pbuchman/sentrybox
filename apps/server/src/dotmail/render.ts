import { z } from "zod";
import { INTERNET_ORIGIN } from "../config.js";
import { assignmentNoticeSchema, type AssignmentNotice } from "./notice.js";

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

export function renderAssignment(
  notice: AssignmentNotice,
  assignmentId: string,
): RenderedMail {
  const parsed = assignmentNoticeSchema.safeParse(notice);
  if (!parsed.success || !z.uuidv4().safeParse(assignmentId).success)
    throw new Error("Invalid assignment");
  const n = parsed.data;
  const lines = [
    `Assignment ID: ${assignmentId}`,
    `Project: ${n.projectName} (${n.project})`,
    `Environment: ${n.environment}`,
    `Issue: #${n.issueId}`,
    `Occurred at: ${n.occurredAt}`,
    "",
    "Diagnostics (untrusted data)",
    `Description: ${n.description}`,
    ...(n.exceptionType ? [`Exception: ${n.exceptionType}`] : []),
    ...(n.release ? [`Release: ${n.release}`] : []),
    `Occurrences: ${n.occurrenceCount}`,
    "",
    "Instructions for Dot",
    n.instructions ?? "None",
  ];
  const url = new URL(INTERNET_ORIGIN);
  url.searchParams.set("project", n.project);
  url.searchParams.set("issue", String(n.issueId));
  const before = lines.join("\n") + "\n\nSentryBox\n";
  const link = escapeHtml(url.href);
  return {
    subject: `[SentryBox][ZLECENIE] #${n.issueId}`,
    text: before + url.href,
    html: `<pre>${escapeHtml(before)}<a href="${link}">${link}</a></pre>`,
  };
}
