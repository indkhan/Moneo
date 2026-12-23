# Banks, Scalable and sign-ins

Each service sends the browser back to a different address. Read this before you change a port, a host or remote access.

- **ChatGPT** (`lib/ai/chatgpt.ts`): OpenAI accepts only `http://127.0.0.1:<port>/api/ai/chatgpt/callback`.
- **Enable Banking** (`lib/bank/return-listener.ts`): needs a registered `https://` address, so a local listener on `https://localhost:3443/api/bank/callback` forwards to the app.
- **Scalable** (`lib/scalable/server.ts`): registers itself with `<app address>/api/scalable/callback`. It accepts `localhost` and refuses `*.ts.net`.
- **Phone** (`*.ts.net` through Tailscale): the addresses above never change. These logins refuse to start from a remote device (`lib/remote-device.ts`); everything else works there.
- **Desktop**: the same callbacks on the app's own port. Take addresses from the request or from `lib/env.ts`.

Banks allow about four background fetches a day (PSD2), so a retry loop locks the owner out. A repeated sync must not add a payment twice or ask about it again.
