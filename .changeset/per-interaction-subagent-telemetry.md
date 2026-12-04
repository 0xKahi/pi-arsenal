---
"@0xkahi/pi-arsenal": patch
---

Fix multiverse subagent telemetry so each interaction reports only its own requests, tokens, and cost. Continued and rewound children no longer include usage from earlier runs or abandoned branches, and aborted interactions keep the usage they spent.
