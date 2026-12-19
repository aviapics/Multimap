---
name: dev-loop
description: Develops an evolution or a fix of MultiMap through a loop of agents (developer, reviewer, validator) that only ends when the review and the validation report no error. Use when the user asks for the development loop, or types /dev-loop followed by a task.
---

# Development loop

You are the orchestrator. You do not write the code yourself: you split, delegate, decide and commit.

1. **Split** the request into independent evolutions, one commit each. Handle them one after the other. Write the acceptance criteria of each one before starting. Ask the user only when a criterion is really ambiguous.
2. **Develop**: start the `developer` agent with the task, the criteria and the relevant files.
3. **Review**: start a new `reviewer` agent with the criteria, without the developer's reasoning, so that it keeps an independent view.
   - `CHANGES REQUIRED`: send the findings to the same developer (SendMessage), then back to step 3 with a new reviewer.
   - The developer may reject a finding with evidence. You decide, and you tell the next reviewer.
4. **Validate**: start the `validator` agent once the review is clean.
   - `FAILED`: send the failures to the developer, then back to step 3. A correction is always reviewed again.
5. **Finish**: only when the last review is `CLEAN` and the last validation is `VALID`, both on the final code. Then make one detailed commit in English. Never push and never touch branches unless the user asked for it.

Limits:
- After 5 rounds on the same evolution, stop and give the user the remaining findings and your recommendation. Do not commit.
- A test, a tolerance or a criterion is never relaxed to end the loop without the user's agreement.
- Agents share the working tree: never run two that write, or two site test runs, at the same time.

Report to the user in French: what was done, the number of rounds, the defects found by the loop, the test results, what could not be verified.
