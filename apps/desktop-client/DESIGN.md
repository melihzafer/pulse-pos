# Pulse design system

Pulse is a tool people stand at all day. A cashier needs speed and big targets, an owner needs numbers they can trust. The look is quiet: white or dark grey surfaces, one blue, thin lines, Inter. Precision is the style. Nothing decorates.

## Tokens (src/index.css, tailwind.config.js)

Use the semantic classes. They switch with the theme, so never write a `dark:` variant, a raw palette class (`gray-500`, `blue-600`, `zinc-800`) or a hex colour in a screen.

| Role | Classes |
|---|---|
| App background, surface, inset area | `bg-canvas`, `bg-surface`, `bg-surface-sunken` |
| Lines | `border-line`, control borders `border-line-strong` |
| Text | `text-ink`, secondary `text-ink-muted`, hints `text-ink-faint` |
| The one accent: primary action, current selection, links | `bg-accent text-white`, `bg-accent-soft text-accent-ink`, `text-accent-ink` |
| Status, only when it means something | `text-good/warn/bad`, `bg-good-soft/warn-soft/bad-soft` |

Charts read `src/lib/chartColors.ts`. The receipt preview is paper, so it stays white with black mono text in both themes.

## Type

Inter everywhere. Screen title `text-xl font-semibold` (from `Page`), panel title `text-base font-semibold`, body and tables `text-sm`, sales screens `text-base` and up, `text-xs` only for badges. Weights: 400, 500, 600. Sentence case. `font-mono` is only for codes compared character by character (barcode, serial, receipt paper). Money and quantities use `tabular-nums` and are right aligned in tables.

## Components (src/components/ui)

`Page`, `Panel`, `Card`, `DataTable`, `StatStrip`, `Segmented`, `Badge`, `EmptyState`, `SkeletonRows`, `Button`, `IconButton`, `Field` with `Input`/`Select`/`Textarea`, `SearchInput`, `Switch`, `Modal`, `confirm()`, `askText()`. Use them for everything they cover. If one lacks something you need, work around it in the screen and report it. Formatting comes from `src/lib/format.ts`: `money`, `formatDate`, `formatDateTime`, `formatTime`, `formatNumber`, `formatPercent`, `parseAmount`, `toDateInput`.

- Every screen is a `Page`: title, actions on the right (one primary button at most), search and filters in the toolbar, content below. No icon tile beside the title.
- Records are a `DataTable`, not a grid of cards. A row click opens the record. Row actions are `IconButton`s, delete last with `tone="danger"`.
- Key figures are one `StatStrip`. No icon tiles, no coloured boxes, no trend the app does not measure.
- Never a card inside a card.
- Forms use `Field`. Validate on submit, put the message under the field, keep what was typed. Required fields are marked.
- Dialogs use `Modal` with `onSubmit`, `loading` on the submit button and `dismissible={false}` while saving. The confirm button names the action ("Delete product").
- Destructive actions go through `confirm({ danger: true })` and say what is lost. Never `window.confirm`, `alert` or `prompt`.
- Every list has loading, empty, no-match and error states. An empty state says what belongs here and offers the action that fills it. A no-match state offers to clear the filters.
- After an action, a `toast` states the result with the name of the thing ("Milk 1L saved").

## Not allowed

Gradients, gradient text, glass or blur, glow or coloured shadows, coloured icon tiles, blobs in card corners, purple or cyan as decoration, emoji as icons, labels in tracked capitals, a small label above a heading, a coloured bar on one side of a box, middle dots joining facts, scale-on-hover, `transition-all`, entrance animations, decorative status dots.

## Sales screens

Targets are at least 44px high, 56px for the main action. The price and the product name are the largest things on a tile. Every main action has a visible key. The cart total never scrolls away.

## Words

Texts live in `src/locales/<en|tr|bg>/<feature>.json` and are read with `useTranslation('<feature>')`. All three languages ship together. Turkish uses the informal "sen" and short plain words. Shared words are in `common.*` of the base file and in the `nav` namespace. Never show a raw stored value (`net_30`, `buy_x_get_y`): map it to a translated label. Say what the user can do next, not what the system did.
