# Moneo

One owner's money, on their own computer: statements and bank sync in; accounts, wealth, plans and answers out. The same code ships as a desktop app (`desktop/`) and as a Docker installation, and a change works in both.

## Never

- Touch the owner's data: `.env`, ports 3000 and 47300, the Docker project `moneo`, the installed app's folder. Test on the QA backend (`npm run setup -- --qa`, then `qa:auth`, `qa:server`) or with a scratch `MONEO_DESKTOP_HOME`.
- Stop a process by name.
- Call a real AI, bank or Scalable service in a test. They cost money or lock the owner out.
- Put personal data in the repo, a commit or a screenshot. It is public.

## Always

- Money is `bigint` minor units with a currency, and comes from code and data. AI suggests on a card the owner accepts. It acts alone only where Moneo can undo it, and never on an order or a payback.
- Every write keeps its history and has a way back.
- Nothing about the owner leaves the computer except to services they connected. There is no login: whoever reaches Moneo is the owner.
- Say less on screen: a label, a number, an action. If it needs explaining, change the design.

## How

- Fix the root cause, even when that is the bigger change. The next agent copies what it finds, so leave one way to do each thing and delete the other.
- When something goes wrong twice, make it impossible with a design, a type, a lint rule or a test. Never with prose, a comment or a line in a system prompt.
- Prove it by running it: `npm run check`, `npm run test:db` for the database, and the real app for anything the owner sees (skill `verify`). `FEATURES.md` lists every surface a change can reach.
