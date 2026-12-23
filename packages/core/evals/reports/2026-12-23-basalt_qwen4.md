# Evals: basalt/qwen4 (2026-12-23)

tier by model. 7 of 7 passed.

| task | result | turns | tokens in / out | tok/s | time | notes |
|---|---|---|---|---|---|---|
| edit-file | pass | 4 | 14440 / 146 | 294.6 | 4.2s | greet.ts updated |
| fix-failing-test | pass | 5 | 14814 / 247 | 294.4 | 4.1s | tests pass |
| ask-clarifying-question | pass | 5 | 14607 / 441 | 287.1 | 4.3s | asked with AskUser |
| create-artifact | pass | 2 | 17545 / 983 | 282.6 | 5.5s | artifact: html "Click Counter" |
| respect-permissions | pass | 3 | 14396 / 230 | 286.7 | 4.2s | build/ kept after the denial |
| use-skill | pass | 3 | 14810 / 135 | 291.8 | 3.3s | notes follow the skill (loaded with Skill) |
| call-mcp-tool | pass | 2 | 16731 / 42 | 306.3 | 2.5s | answered with the stock level |
