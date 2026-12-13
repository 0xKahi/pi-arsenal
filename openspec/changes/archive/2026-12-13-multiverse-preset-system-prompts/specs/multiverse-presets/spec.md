# Spec Delta

## ADDED Requirements

### Requirement: Current named preset status
Enabled Multiverse SHALL show one `🧠 <preset-name>` footer item for the effective named preset in interactive parent sessions under either persona, regardless of prompt file availability. It SHALL preserve unrelated statuses and use Pi's layout between independently owned entries.

#### Scenario: Initial or restored selection
- **WHEN** a parent session starts with `codex-megamind` selected through configuration, CLI or session restoration
- **THEN** the footer shows `🧠 codex-megamind` before the first turn, even with Default persona and no matching file

#### Scenario: Confirmed switch
- **WHEN** a user confirms another named preset in the picker
- **THEN** the displayed name changes immediately without duplicating the item or altering other extensions' statuses

#### Scenario: Preview or persona change
- **WHEN** the user previews a different preset without confirming or toggles the parent persona
- **THEN** the displayed effective selection remains unchanged

#### Scenario: Clear stale status
- **WHEN** the selection becomes baseline, a removed preset falls back to baseline, Multiverse is disabled or the session switches to a child
- **THEN** the Multiverse preset item is absent and unrelated statuses are preserved
