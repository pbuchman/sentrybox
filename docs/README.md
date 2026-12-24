# SentryBox project map

SentryBox helps an operator investigate an application failure, see whether
it returned and decide whether to assign it to an agent. Start with the
[synthetic investigation](../README.md#try-the-console-locally) to see the
workflow without connecting an application.

## First steps

1. Read the [agent instructions](../AGENTS.md) and [product guide](product.md).
   Find the relevant [decision and rationale](decisions.md).
2. Trace the behavior through the [architecture](architecture.md), the
   contract below and the tests. Use the [development guide](development.md)
   to work from a clean baseline.
3. Follow the appropriate row for **each** affected area. Update descriptions
   that would become inaccurate and [explain any uncovered area](development.md#documentation-impact).
   A green structural check cannot establish that the text is true.

## Change matrix

| Area | Start with | Where to check and update |
| --- | --- | --- |
| `domain` | Grouping, issue state and regression | [Product](product.md), [specification](specification.md#6-grouping-and-issue-lifecycle), [decisions](decisions.md), [testing](testing.md) |
| `protocol` | Envelope parsing, redaction and SDK compatibility | [Specification](specification.md#4-ingest-contract), [compatibility](reference/sentry-compatibility.md), [testing](testing.md) |
| `server` | API, SQLite, authentication, retention and migrations | [Architecture](architecture.md), [specification](specification.md), [operations](operations.md), [testing](testing.md) |
| `web` | Console, navigation and preferences | [Product](product.md), [operator contract](specification.md#9-operator-ui-and-apis), [testing](testing.md) |
| `android` | Mobile UI, native client and Preview updates | [Product](product.md), [Android](android.md), [testing](testing.md) |
| `queue` | Human assignment, exact evidence, claims and skill behavior | [Product](product.md), [queue contract](specification.md#agent-queue), [events skill](../skills/sentrybox-events/SKILL.md), [testing](testing.md) |
| `operations` | Deployment, executable examples, administration and recovery | [Operations](operations.md), [standalone](examples/standalone/README.md), [Home Dev runbooks](examples/intexuraos-home-dev/README.md), [architecture](architecture.md) |
| `tooling` | CI, dependencies and contributor workflow | [Development](development.md), [testing](testing.md), [contributing](../CONTRIBUTING.md) |
| `agents` | Changes to [agent instructions](../AGENTS.md) | [Development](development.md) |

For a queue change that touches the server and both clients, follow all
four relevant rows. Check how a human selects the event, how the server
preserves that identity and what the skill can claim after retention.
A passing server test alone leaves the two client workflows unverified.

## Evidence and scope

The guides describe this checkout. Verify a running installation separately.
For cross-cutting changes, update the [decision record](decisions.md) and
the chapter describing the effect. Use [historical milestones](history.md)
to understand a replaced procedure. Keep temporary plans outside the index.
Report sensitive findings through the [security policy](../SECURITY.md).
