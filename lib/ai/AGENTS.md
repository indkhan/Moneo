# The assistant, voice and agents

- **Give it the tool, not the sentence.** When the assistant gets a request wrong it lacks a tool, data or a scope. Never add a line to its system prompt (`lib/ai/provider.ts`, `lib/ai/voice-*`) that names one request, keyword or example; the prompt has a budget in `lib/ai/provider.test.ts`.
- Read tools get a `ReadonlyDb` and can only select. A new one in `lib/ai/read-tools.ts` reaches MCP too, unless an area in `lib/mcp/tools.ts` covers it.

## Writes

Everything the AI suggests is a card the owner accepts, applied by `lib/ai/agent-apply.ts`. Only these skip the card, and each is audited and can be undone:

- The organizer labels categories and merchants it is fairly sure of, marked as AI. They never become the owner's rules.
- `transactions_setCategory` sets the category the owner named on the exact payment they named.
- `shared_split` splits a booked payment the owner pinned, when every person and amount resolves exactly. In a call it prepares a draft, and `shared_split_confirm` needs the owner's yes to the names and amounts read back.
- Changes to the app's look (`lib/customize/`) apply at once and never touch financial data.

Nobody but the owner, in the app, confirms that someone paid them back.

## Agents over MCP

`lib/mcp/`, one module per area in `lib/mcp/areas/`, served at `/api/mcp`. Each connection reads, reads and suggests (writes become Inbox cards), or reads and writes, as the owner chose. Direct writes use the app's own functions with versions and request ids, and record their undo in `mcp_activity`. At no level can an agent place or cancel a Scalable order, confirm a payback, change models, keys or data sharing, or read a scope the owner turned off for AI.

## Voice

Dictation and calls run only on the owner's OpenAI key (`lib/ai/voice-access.ts`): without one the microphone is hidden and Call asks for the key. The microphone needs https or localhost.
