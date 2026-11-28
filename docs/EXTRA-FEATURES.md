# CodeTogether — Proposed Extra Features

Based on CodeTogether's core purpose—real-time collaborative coding for learning, mentoring, and teamwork—below are 9 prioritized feature proposals.

---

## Feature Proposals

| # | Feature | Value Statement | Effort | Risk | Status |
|---|---|---|---|---|---|
| 1 | **Language Starter Templates** | Pre-populates new rooms with idiomatic starter code for the chosen language so learners can run and experiment immediately. | **S** | Low | Implemented (Phase F) |
| 2 | **Live Room Activity Toasts** | Surfaces non-blocking notifications for peer joins/leaves and completed code runs when the console or chat panel is collapsed. | **S** | Low | Implemented (Phase F) |
| 3 | **Public Read-Only Snippet Links** | Lets snippet owners opt in to generate a shareable read-only link for classmates while keeping private snippets strictly isolated. | **S** | Low | Implemented (Phase F) |
| 4 | **Presence "Follow User" Mode** | Allows learners or reviewers to lock their viewport onto a peer's live cursor as they scroll and navigate code during walkthroughs. | **M** | Low | Implemented (Phase F) |
| 5 | **Versioned Room Snapshots & Restore** | Lets editors save named document checkpoints and restore any prior version safely across all connected Yjs clients. | **M** | Medium | Implemented (Phase F) |
| 6 | **Chat Emoji Reactions** | Adds lightweight, real-time emoji reactions (`👍`, `❤️`, `🎉`, `🚀`, `💡`) to chat messages for quick feedback without cluttering chat. | **M** | Low | Implemented (Phase F) |
| 7 | **Multi-File Project Tree** | Supports multiple files and folders per room with per-file Yjs documents and multi-file sandbox builds. | **L** | High | Proposed (Deferred — requires approval) |
| 8 | **WebRTC Peer Audio & Screen Share** | Upgrades the Classroom Audio Lounge preview into live WebRTC voice channels and screen sharing over Socket.IO signaling. | **L** | High | Proposed (Deferred — requires approval) |
| 9 | **Interactive Classroom Auto-Grader** | Allows instructors to attach hidden stdin/expected-stdout test suites to rooms and grade student runs automatically. | **L** | High | Proposed (Deferred — requires approval) |

---

## Implementation Scope (Phase F)
- Implemented **all 3 S-effort** features (#1, #2, #3) and the **best 3 M-effort** features (#4, #5, #6).
- **L-effort** features (#7, #8, #9) are intentionally left unstarted pending user approval.
