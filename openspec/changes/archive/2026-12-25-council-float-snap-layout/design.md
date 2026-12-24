# Design

## Context

The council resolves full and partial configuration separately, then merges trusted project fields over global settings. In terminal-mux.ts the first Rex float gets centered bounds; later splits and pane equalization share stackDirection. Rex layer creation already inspects the caller for its window ID and sends session.new_layer with focus disabled.

## Goals / Non-Goals

**Goals:** Match Rex pane-manage side placement on creation and reuse the council's existing pane lifecycle, including minimized layers and failed-spawn cleanup.

**Non-Goals:** No new keybindings, direction overrides, docking, collision management, window resize listener or repositioning of existing layers.

## Decisions

1. Extend the full and partial float.layout enums and published schema. Keep councilLayout.layout limited to default and float. Within float mode, a snap preset replaces the centered split direction and ignores inherited dimensions. A trusted project can override float.layout alone when the global mode is already float.
2. Carry a snap side as placement intent through the first Rex float target, keeping centered bounds unchanged. Resolve snap bounds at layer creation, where asynchronous Rex calls already occur. Use bounded caller-scoped session.view data for the caller block's window-relative rectangle and matching terminal grid, supplementing with block inspection as needed. Do not mix the whole layer's rectangle with a split block's grid.
3. Follow the Rex batch-commands new-layer precedent rather than creating then resizing a visible layer. For rectangle width W and height H in window fractions and grid C columns by R rows, use side margin p = W / C and bottom margin b = 1.3 * H / R. Bounds are [p, 0, 0.4, 1-b] or [0.6-p, 0, 0.4, 1-b]. Require finite positive measurements and valid in-window bounds; otherwise use p = 0.005 and b = 0.015. Use the existing window ID and shell launch path. Do not read dotfiles at runtime.
4. Keep the existing below direction for all modes except vertical centered Rex floats. Council horizontal means split below, not Rex's horizontal layout constructor. Reuse last-live targeting and equalization instead of building a separate pane tree. Only measure when opening a fresh snapped layer; tmux stays tiled.

## Risks / Trade-offs

- Rex metadata may be missing or time out. Use the fallback margins without failing the spawn; preserve normal layer creation errors.
- Fixed side placement can overlap other floats. Leave manual movement to Rex rather than unexpectedly moving unrelated layers.

## Migration Plan

Existing configurations need no changes. Set councilLayout.layout to float and float.layout to either preset to opt in. Restore vertical or horizontal before downgrading.
