# Help with a real packaging edge case

A small, reproducible example is the most useful contribution.

1. Record the public release URL, target OS, processor and whether you wanted an installer, portable build or CLI. For private software, invent equivalent filenames.
2. Include the choice you expected and the label you actually saw. Keep ambiguous matches ambiguous unless there is evidence of a safe default.
3. Add a small regression case in `tests/picker.test.cjs` or a non-executable synthetic header in `tests/core.test.cjs`.
4. Run `npm test` and `npm run build`. If the UI changed, run the optional browser suite described in the README.

Avoid uploading private binaries, tokens, signing material, real credentials or full local paths. Do not publish an unreviewed JSON report. Do not execute incoming sample programs. The archive reader must never extract files to disk.
