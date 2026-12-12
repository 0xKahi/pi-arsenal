# Spec Delta

## MODIFIED Requirements

### Requirement: Council modal Setup tab

The `Setup` tab SHALL display read-only agent-managed council configuration: whether `p2p_council` is enabled (naming the detected `rex` or `tmux` multiplexer) or `p2p_council: disabled (requires tmux or rex terminal)` when neither is detected, the allowed harnesses (`pi` plus any configured `externalHarnesses`), and the configured `pi`, `claude`, and `gemini` variants. Pi rows SHALL show any configured `multiversePreset` separately from the variant name.

#### Scenario: Setup tab inside rex or tmux
- **WHEN** the user switches to the `Setup` tab while running in `rex` with `claude` and `gemini` and variants configured
- **THEN** the tab shows `p2p_council` enabled for `rex`, lists `pi`, `claude`, and `gemini` as allowed harnesses, and lists the configured Pi, Claude, and Gemini variants

#### Scenario: Setup tab outside tmux and rex
- **WHEN** the user switches to the `Setup` tab outside both `tmux` and `rex`
- **THEN** the tab shows `p2p_council: disabled (requires tmux or rex terminal)` alongside the configured harnesses and variants

#### Scenario: Explicit baseline differs from omission
- **WHEN** Setup lists Pi variants with a named selector, literal `default`, and no selector
- **THEN** the first two rows show their respective selector values and the third does not claim an explicit selection
