# Spec Delta

## MODIFIED Requirements

### Requirement: Preset selection is fixed per spawn call
Each spawn call SHALL capture its active preset, effective subagent configurations, and effective subagent availability before dispatch. That selection SHALL apply to both create and continue tasks, including tasks queued by concurrency limits. A later preset switch SHALL affect subsequent spawn calls only and SHALL NOT change models, reasoning, or availability in already-dispatched batches. Continuations SHALL use the new call's configuration rather than retaining the previous interaction's preset.

#### Scenario: New child after switch
- **WHEN** a parent switches from default to smart and then creates a child
- **THEN** the new interaction resolves its model using smart

#### Scenario: Continued child after switch
- **WHEN** a child last ran under default and a later spawn call continues it after smart is selected
- **THEN** the child retains its conversation checkpoint but resolves the new interaction's model using smart

#### Scenario: Switch while batch is pending
- **WHEN** a batch was dispatched under smart and the user selects another preset while some tasks are running or queued
- **THEN** all tasks in that batch retain smart's captured configuration and only later spawn calls use the new selection

#### Scenario: Switch disables an agent with queued tasks
- **WHEN** a batch has queued visualizer tasks and the user switches to a preset that disables visualizer
- **THEN** those tasks still run, and later spawn calls cannot create or continue visualizer children
