---
"@0xkahi/pi-arsenal": patch
---

Multiverse presets can now set `enabled: false` on subagents to hide them from Megamind and block new and continued spawns. Presets cannot enable agents disabled in `subagents`, and the reserved `megamind` entry ignores `enabled`.

Requires pi-arsenal 0.10.15 or later. Remove the new field before downgrading: older versions reject it and disable Multiverse.
