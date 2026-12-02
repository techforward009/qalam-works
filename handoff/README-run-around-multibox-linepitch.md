# Run Around multi-box Sandbox handoff

This handoff carries the exact Sandbox work as a gzip-compressed Git patch.

- Apply on top of base commit: `6a7ed8f091f63484b7eb59474493ccac985f2cf1` (current head of draft PR #202).
- Original local Sandbox commit: `dcb6d0a9385a8fa07c5f33ac0209a2575165b6d1`.
- Patch SHA-256: `17f0dba0a31eec450d9e89fe8efcd929d97a17bb4a39760c1d5cc37f71311240`.

## Apply

```bash
git checkout -b codex/run-around-multibox-linepitch-work 6a7ed8f091f63484b7eb59474493ccac985f2cf1
gzip -dc handoff/run-around-multibox-linepitch.patch.gz | git apply --index
git status --short
```

The patch changes five files: RunAroundLayout, runAroundFlow, flow regression tests, Browser Print tests, and a new multi-box line-pitch test.

## Prior Sandbox verification

This focused command exited 0, including TypeScript and diff checks:

```bash
npx vitest run tests/runAroundMultiBoxLinePitch.test.ts tests/runAroundFlow.test.ts tests/runAroundFontLifecycle.test.ts tests/runAroundPersistence.test.ts tests/runAroundPrintScript.test.ts
npx tsc --noEmit
git diff --check
```

## Remaining work

- Re-run the focused tests and TypeScript on the applied branch.
- Diagnose Chromium closing/crashing while opening Document Studio/importing the QPG fixture. Browser visual inspection, Browser Print, and PDF parity remain unverified.
- Recheck the owner QPG layout through editor and print/PDF paths.
- Do not merge or deploy without owner approval.

The original owner QPG is intentionally not stored in this repository. Its verified SHA-256 is `a0afb649c97500734d5dd05ae6f5cee98517884f839b03647c35ec52546c6b3f`. Ask the owner for the file separately if needed.
