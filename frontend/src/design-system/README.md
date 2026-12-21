# Itemize design system

`index.md` is the guide: tokens, status colors, page chrome, cards, dialogs,
forms, feedback and the rules for each. Read it before building a surface.

The `*.test.ts` files beside it are the contracts. They fail the build when a
surface drifts from the guide, so a rule that matters belongs in both places.

| Need | Use |
| --- | --- |
| A page | `PageLayout`, `EntityDetailHeader`, `ResponsiveCardRail` in `components/layout` |
| A status | `defineStatus` from `@/lib/statusVisuals` |
| A dialog | `ModalContent`, `ModalHeader`, `ModalBody`, `ModalFooter` in `components/ui/modal` |
| Activity | `ActivityTimeline` in `components/activity-timeline` |

Engineering notes that are not part of the guide live in `frontend/docs`.
