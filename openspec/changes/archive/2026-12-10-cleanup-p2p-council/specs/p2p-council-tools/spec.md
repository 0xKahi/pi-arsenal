# Spec Delta

## ADDED Requirements

### Requirement: Structured codemode output for p2p tools

`p2p_ls`, `p2p_chat`, and `p2p_council` SHALL remain default direct-exposed extension tools so dynamic connection and multiplexer activation gating continues to apply, and SHALL declare an `outputSchema` and return matching `structuredContent` alongside formatted text so codemode scripts can inspect roster entries, permissions, per-target delivery or reply outcomes, and per-member management results without parsing text.

#### Scenario: Codemode script reads structured roster from p2p_ls
- **WHEN** a codemode script invokes `tools.p2p_ls({})` while connected to a council
- **THEN** the tool returns `structuredContent` matching its `outputSchema` containing the council name, caller role, allowed harnesses and variants, and per-member `name`, `isSelf`, `role`, `harness`, `variant`, `cwd`, `status`, and `canKick` fields

#### Scenario: Codemode script branches on structured p2p_chat and p2p_council outcomes
- **WHEN** a codemode script invokes `tools.p2p_chat(...)` or `tools.p2p_council(...)` while active
- **THEN** each tool returns `structuredContent` matching its `outputSchema` with ordered per-target or per-member status, reply or metadata fields, and error reasons alongside the formatted text output

#### Scenario: Inactive p2p tools remain gated in codemode
- **WHEN** a session is disconnected from any council (or outside `rex` and `tmux` for `p2p_council`)
- **THEN** the inactive p2p tools remain excluded from active tool exposure rather than being exposed via `codemode` or `deferred` bypass

### Requirement: p2p_chat batch size bound

`p2p_chat` SHALL bound its `requests` array to at most 20 entries and SHALL reject calls exceeding that limit before dispatching any requests.

#### Scenario: Batch size cap is enforced
- **WHEN** `p2p_chat` is called with more than 20 entries in `requests`
- **THEN** input validation rejects the call before dispatching any requests
