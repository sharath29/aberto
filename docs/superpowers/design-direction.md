# Loki design direction (working notes)

Subject: a seller watching an agent work an account. The metaphor is a map of people around a company.

## Brand: the first palette (now replaced by Aberto's purple, see `src/lib/brand.ts`)
The colors the first version used, kept as tokens in `app/globals.css`:
- Page background `#F2F6F5` (a pale mint grey). Surfaces are white, with a soft shadow that has a faint green cast (`.shadow-card`).
- Primary actions use brand red `#CB4232` with white text. Green is the accent: brand green `#188A6C` for shapes, a slightly deeper `#137A5E` where it is small text, a mint tint `#CDEEE5` for the active nav pill.
- Text is near-black `#15171A`, with `#5A6764` for secondary text. All text colors pass WCAG AA on the page and on white.
- Meaning colors: hypothesis is green (dashed rings), confirmed is a deeper green (filled), signals and held items are amber `#9A5C00`, failures are crimson `#B42318`. Color alone never carries meaning: hypothesis versus confirmed is also dashed versus filled.

## Type and surfaces
- Instrument Serif for the few human moments (page headings, the account name, the plan headline). Geist for the interface. The website's headline face is a tight grotesque, so swapping the serif for one is an option if Loki should match it exactly.
- Nested double-bezel only where the seller must act (approvals, tasks, playbook fields). The feed and chat are an open ledger, not cards. The map is a free canvas.
- Motion: one orchestrated moment (the replan). Everything else answers an event or a click. No loops.

## Quality floor
Visible focus ring in brand green, reduced motion handled with each animation, works at 390px, screenshot critique after each screen.
