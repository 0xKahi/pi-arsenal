# Spec Delta

## ADDED Requirements

### Requirement: Equal council member pane sizes

After a council member pane is spawned or a member leaves the council, the extension SHALL resize the live spawned member panes so each receives an equal share of the council area along the layout's stacking axis. This SHALL apply to `"float"` and `"default"` council layouts in Rex and tmux. Resizing SHALL NOT change the caller pane's size, SHALL NOT steal focus, and failures SHALL NOT fail the add or kick.

#### Scenario: Four members in a Rex floating layer share width equally
- **WHEN** running in `rex` with `councilLayout` `{ layout: "float", float: { layout: "vertical" } }` and an agent adds `agent1`, `agent2`, `agent3`, then `agent4`
- **THEN** each of the four member panes occupies one quarter of the floating layer's width

#### Scenario: Horizontal floating layer shares height equally
- **WHEN** running in `rex` with `councilLayout` `{ layout: "float", float: { layout: "horizontal" } }` and an agent adds three members
- **THEN** each member pane occupies one third of the floating layer's height

#### Scenario: Default layout stack shares height equally
- **WHEN** running in `rex` or `tmux` with `councilLayout.layout` set to `"default"` and an agent adds three members
- **THEN** each member pane in the right-hand stack occupies one third of the stack's height, and the caller pane keeps its width

#### Scenario: Caller pane width is preserved in tmux
- **WHEN** running in `tmux` with `councilLayout.layout` set to `"default"`, the caller pane has been resized to 70% of the window width, and an agent adds a second and then a third member
- **THEN** the member panes share the right-hand stack's height equally and the caller pane still occupies 70% of the window width

#### Scenario: Single member is not resized
- **WHEN** the council has exactly one live spawned member pane, either after the first add or after kicking one of two members
- **THEN** no resize is applied and the caller and member panes keep their current sizes

#### Scenario: Remaining members rebalance after a member leaves
- **WHEN** four members are live in the council area and `agent2` is kicked or leaves
- **THEN** the three remaining live member panes each occupy one third of the council area along the stacking axis

#### Scenario: Rebalance after a failed spawn closes its pane
- **WHEN** three members are live and a fourth member's pane is created but the spawn fails and its pane is closed
- **THEN** after the failed pane closes, the three live member panes each occupy one third of the council area along the stacking axis

#### Scenario: Manual resizing is overwritten on the next rebalance
- **WHEN** the user drags a border between member panes and an agent then adds another member
- **THEN** all live member panes are resized to equal shares, discarding the manual adjustment

#### Scenario: Rebalance failure does not fail the operation
- **WHEN** the multiplexer rejects a resize command while an agent adds or kicks a member
- **THEN** the add or kick reports the same result it would have without rebalancing
