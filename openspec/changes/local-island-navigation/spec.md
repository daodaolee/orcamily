# CHG-local-island-navigation · Task focus and evidence reading
L2 · additive · local candidate, pending independent review

REQ · A negative claim flew across the island, a receipt was hidden, and a Lens visit
lost the reader's position. Task commands made players leave the island to find a tab.

SPEC · Worker rechecks local item ownership and stable bindings on demand. Only the
existing trusted CLI with fixed argument arrays may request focus. No new capabilities,
Bot writes, command input or external network. Domain keeps explicit clipping flags and
classifies completed transfers per action. One shared reader serves both HUD surfaces.

~~~gherkin
Scenario: Item binding (tests/navigation.test.ts)
  Given two chats, an expired tab, a missing ID or a linked worker
  When the user follows a waiting item
  Then only the confirmed binding or identified Home fallback may open
  And missing targets leave details readable without claiming success
Scenario: Evidence (tests/claims.test.ts)
  Given a roster, authorization, future plan, denial or a completed receipt
  When stories are built
  Then only executed transfers have directional replay and clipped mentions carry a flag
Scenario: HUD (browser, 320/417 night and 830 day)
  Given zero residents or neutral waiting items and dated stories
  When opening Demo or visiting a task and returning
  Then the guide or original letter remains reachable without overflow
  When visiting Lens from a source and returning
  Then the day, record, expanded quote, scroll and focus survive
  And the short outcome, replay and keyboard calendar fit the compact view
~~~

TASK → TEST · Exercise parser fixtures, bounded navigation and mocked panel failures,
then WebGL interactions, host DOM types, unit, build, privacy, harness, readability,
Piton and CLI plugin checks. Record live desktop coverage separately from mocks.
