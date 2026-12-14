# Spec Delta

## ADDED Requirements

### Requirement: Pi Vim preset cycling key event
While Multiverse is enabled, the system SHALL register a `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` event handler for interactive parent sessions. Emitting the event SHALL forward-cycle through the built-in baseline (`[default]`) followed by configured named presets in configuration order, wrapping around. A successful switch SHALL apply any target parent model action, activate and record the selection, refresh the preset status footer, and notify the user of the active preset.

#### Scenario: Forward-cycling through baseline and named presets
- **WHEN** an interactive parent session with presets `fast` and `smart` starts on the built-in baseline and emits `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` three times
- **THEN** the active selection transitions baseline -> `fast` -> `smart` -> baseline, applying each target's parent model action, recording each switch, updating the `🧠 <preset-name>` footer (and clearing it on baseline), and showing a brief notification for each switch

#### Scenario: Cycling works under either parent persona
- **WHEN** an interactive parent session using the `default` persona emits `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset`
- **THEN** the preset advances normally without changing the parent persona or its persisted persona preference

#### Scenario: Parent model action failure preserves current preset
- **WHEN** cycling targets a named preset whose `megamind` parent model action fails to resolve or switch
- **THEN** the user is notified, the previous preset remains active, no selection record is appended, and cycling does not skip ahead to another preset

#### Scenario: No named presets configured
- **WHEN** an interactive parent session has no configured named presets and emits `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset`
- **THEN** the baseline remains active, no selection record is appended, and the user receives a brief notice that no named presets are configured

#### Scenario: Re-entrant key events while switching are ignored
- **WHEN** `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` is emitted again while an earlier preset switch is still awaiting its parent model action
- **THEN** the concurrent event is ignored so switches cannot interleave or race

#### Scenario: Ineligible sessions do not cycle presets
- **WHEN** Multiverse is disabled, the active session is a child session, or the session is not in TUI mode
- **THEN** emitting `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` performs no preset switch, parent model action, or selection record

#### Scenario: Session change updates cycling target
- **WHEN** a user switches to another parent session in the same process and emits `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset`
- **THEN** cycling reads and updates the new session's configuration, selection, and status rather than the previous session's
