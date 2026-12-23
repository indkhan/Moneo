# Pages and components

Ink on paper: colour belongs to data, and lime marks one thing at a time. The tokens are in `app/globals.css`, the parts in `components/ui/`, buttons and fields in `components/form-styles.ts`, dates and money in `lib/display-format.ts`. Use them before writing a class of your own.

- **Say less.** A label, a number, an action. No sentence that explains the screen, no heading over a heading, no card in a card. If the owner needs instructions, change the design.
- **Answer first.** The page opens on the number or the question the owner came for. Forms and rare actions live in a drawer or a popover.
- **Fill it in.** When Moneo knows the likely answer, show it filled in with one button to accept it and a quiet way to change it.
- **Nothing appears in steps.** Stream what is slow into a space of its final size; never show a list of things loading.
- **One currency at a time.** Totals are in the owner's display currency, foreign amounts keep their own. An amount that cannot be converted is named, never dropped.
- Motion is short and answers a tap. Nothing moves on its own.
- A page is a list of named sections (`lib/customize/registry.ts`), because the owner can move, resize and hide them. A section that asks a safety question can move but not hide.
- Read files at runtime through a path marked `/*turbopackIgnore: true*/`, or the desktop build traces the source tree and fails.
- An action returns an error the owner can act on (`lib/safe-action.ts`); an exported function in a `"use server"` file is a public endpoint, so export only what a form calls.
