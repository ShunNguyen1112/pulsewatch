# Design system

PulseWatch follows a quiet, information-dense SaaS dashboard style: Linear/Vercel-like typography, restrained borders, minimal shadows, one accent green, and status colors that carry operational meaning.

## Typography

- **Inter** (Google Fonts, Latin + Vietnamese subsets), variable font via `next/font`.
- Body 14px / 20px; dense table text 11–12px; page titles 20–24px semibold; card titles 14px semibold.
- Numeric values use tabular numbers (`font-variant-numeric: tabular-nums`) for scanability.
- Headings use tight tracking (`tracking-tight`); labels use uppercase 10–11px with wide tracking where they act as section metadata.

## Color

CSS variables in `globals.css`, mapped to Tailwind tokens. Light/dark themes use the same semantic tokens.

| Token | Meaning |
| --- | --- |
| `background` / `foreground` | Page surface and primary text |
| `card` / `border` | Content surface and separators |
| `muted` / `muted-foreground` | Secondary surfaces and metadata |
| `primary` | Emerald action/accent color |
| `destructive` | Destructive actions and errors |

### Status palette

| Status | Color | Usage |
| --- | --- | --- |
| Up / Operational | Green `#16a34a` | Status pill, history bar, positive trends |
| Down | Red `#dc2626` | Incidents, outage bars, P1 |
| Degraded | Orange `#ea580c` | Slow responses, partial impact |
| Paused / Unknown | Gray `#6b7280` / `#9ca3af` | No checks, insufficient data |
| Maintenance | Blue `#2563eb` | Planned windows |

Status is never conveyed by color alone: pills include a dot and label; history bars have accessible titles. Tables also show text values.

## Spacing and layout

- 4px base unit; common paddings 8/12/16/20/24px.
- Page container max width 1560px, responsive horizontal padding 16→24→32px.
- Sidebar 232px expanded / 60px collapsed; fixed on desktop, Sheet on mobile.
- Sticky top bar 56px; content scrolls independently.
- Cards use 1px borders and `border-radius: 8px`; shadows are reserved for overlays/dropdowns.
- Charts use 220–320px heights and responsive containers.

## Components

shadcn-style primitives in `src/components/ui`: Button, Input, Textarea, Label, Card, Badge, Dialog, Sheet, DropdownMenu, Select, Switch, Checkbox, Tabs, Table, Tooltip, Skeleton, Avatar, Separator, Alert, EmptyState, PageHeader, Spinner, ConfirmDialog.

Domain components: `StatusBadge`, `UptimeBars`, `MonitorFormDialog`, `AppShell`, `ThemeToggle`.

### Rules

- Primary action is the only filled green button in a view.
- Destructive actions are red, require a confirmation dialog, and state whether history is preserved.
- Forms label every field; hints are used for non-obvious constraints; server errors appear inline and in a summary.
- Tables collapse to horizontal scroll on narrow screens rather than hiding critical columns.
- Empty states include a next action when the user can act.
- Loading uses skeletons for page-level content and spinners inside buttons.
- Errors are human-readable and include retry where appropriate.

## States

Every page must implement:

1. **Loading** — skeleton matching the final layout.
2. **Empty** — explanation and safe next action.
3. **Error** — message, retry; no stack traces.
4. **No data** — distinct from zero; e.g. uptime shows “No data” and reports mark insufficient data.
5. **Success** — toast for mutations; inline confirmation for destructive ones.

## Theme

- `next-themes` with light/dark/system, persisted client-side.
- No gradients, no unnecessary animation, no colored glows.
- Chart grid uses the border token; tooltips use popover tokens.
- Dark mode is a near-black neutral surface, not pure black.

## Accessibility

- Semantic headings per page (`h1` from PageHeader).
- Dialog and dropdown primitives from Radix provide focus management and keyboard interaction.
- Icon-only buttons include `aria-label` or sr-only text.
- Form controls are associated with labels.
- Status pills include text; chart/history tooltips provide titles.
- Color contrast targets WCAG AA for text; muted metadata is not used for critical meaning alone.
- Reduced animation is inherent: only short fades/pulses; no motion is required to understand state.

## Responsive behavior

| Breakpoint | Behavior |
| --- | --- |
| `< 640px` | Single-column cards, table scroll, Sheet navigation, stacked actions |
| `640–1024px` | Two-column summary/chart grids, horizontal toolbar wrap |
| `≥ 1024px` | Fixed sidebar, multi-column charts, full tables |
| `≥ 1440px` | 8-column summary cards, wider chart/list split |

## Reusable chart conventions

- Uptime: green area; y-domain 95–100 unless data demands more; null values not connected.
- Response time: primary-colored line; slow threshold dashed orange; incident windows translucent red; Brush for zoom.
- Incidents: red bars, integer y-axis.
- Downtime: orange horizontal bars.
- Tooltips show full local time, metric and unit; empty periods say “No data for this period.”
