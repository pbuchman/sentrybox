## Chat naming

In Codex, use `set_thread_title` only on the first request of a new chat in this project, when available. Skip if unsure the chat is new, preserve manual titles and continue the task if naming fails.

- Use `[SentryBox] Context • Topic` in Polish with original technical names. Omit redundant context and its separator. Aim for 30–50 characters including the prefix, at most 65.
- Avoid sensitive details, emoji, status labels, model names and filler verbs. Include dates only to distinguish events.
- If the initial request was vague, refine the automatic title once during that first task when the topic becomes clear. Then keep it stable.
