# Main/app portable CI

Risk: HIGH — a new automated CI gate, readonly job-token policy and externally maintained actions. Outcome: update existing PR #70 — “fix(deps): patch main app security dependencies (HIGH)” with actual exact-head portable CI PASS and a separate read-only rollout plan. No merge or production activation.

## Source and minimal scope

Root .github/workflows is absent at b0f5801a558e91d651f16cf5c3f3b2fa71307f1a; the old workflow is nested under app/.github and assumes root package paths. PR70 currently has no CI contexts. Package files are under app/, with Node22 and no test/verify npm script. A distinct read-only Plan returned VIABLE.

Is there any way we're overcomplicating this that we could restructure and keep it simple? Yes: one root workflow performs locked install, unchanged high audit and static syntax; reuse the separately proved local16-contract macOS gate rather than invent Linux isolation. CI must not claim compatibility/runtime/provider coverage from syntax or a skipped test.

Technical predecessor is reviewed PR head b0f5801a558e91d651f16cf5c3f3b2fa71307f1a/tree e6ed377c79a3ebed8e9d0e04c8faf78303a02844. Freeze its entire app tree df607ef3c9cb988438e5a469a1433e740aa36eb9 and all predecessor files. Only .github/workflows/main-app-ci.yml and this spec may change. Reuse the owned isolated branch/PR; no duplicate or stacked PR. This new explicit CI phase adds one push; old dependency budgets stay consumed. Refresh actual default master and main before edits/reviews; master is divergent, main remains5a875e11669793ed33239a8ab0d8c8a57eeaba50. Explicit main target and the patched-graph technical dependency justify this predecessor base; do not integrate master. Drift stops.

## Workflow contract

Name Main app CI; one job Portable Node 22 checks on ubuntu-latest, timeout10minutes. Trigger pull_request targeting main and push to main, without path filters, privileged target events, dispatch, schedule, deploy or reviewer actions. Only contents:read; no job secrets, environments, services, write token, credential persistence, cache or failure suppression.

Use official actions pinned to verified full commits:
- actions/checkout v7.0.1: 3d3c42e5aac5ba805825da76410c181273ba90b1
- actions/setup-node v7.2.0: 8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce

Their source action.yml inputs and node24 action runtime were verified; the application runtime remains exact22.23.5. Checkout github.event.pull_request.head.sha or github.sha on push, with persist-credentials:false. Before npm, require the expected40-hex SHA equals git rev-parse HEAD; log source, Node and npm versions. Never confuse synthetic merge identity with the reviewed source.

All run steps use app/ and bash with failure propagation. Set package-manager-cache:false. Commands:
1. npm ci --ignore-scripts --no-audit --no-fund
2. npm audit --audit-level=high --ignore-scripts
3. Enumerate tracked src/tests files into runner-temp storage; node --check each .js, require a positive checked count and propagate every failure. No imports/startup, npm run/start/test, Snyk, Docker, provider or DB call. Install must not run lifecycle hooks; it proves a script-disabled lock install, not production native-addon execution. No threshold weakening, ignore list, continue-on-error, retry or dependency change on a new advisory.

## Evidence and independent review

Before workflow implementation obtain exact local HIGH spec PASS. Local feasibility already proved YAML parse/contract checks (not actionlint/GitHub semantics), four bash parses, correct-source acceptance/wrong-source rejection,28file syntax success and bad/empty syntax rejection. Ten unsafe mutations were rejected, including wrong cwd/branch, privileged event, mutable pins, write/persisted credentials, lifecycle hooks, weak audit and startup. No local install/audit/app execution was performed.

Before the one final push: verify frozen app bytes, allowed manifest, actual workflow placement/YAML/shell/contract preflight and exact-head independent HIGH implementation PASS. The b0f5801 native PASS plus identical app hashes authenticate predecessor evidence only; they do not certify the new workflow. Preserve actual16-case local macOS compatibility evidence without rerunning unchanged bytes or representing Ubuntu syntax as equivalent.

After push bind one actual PR run/head and named job. Require completed/success source verification, Node22 setup, script-disabled install, high audit and syntax; source log must equal reviewed full SHA. Missing, skipped, cancelled, wrong-head or red is not PASS. Actions settings read returned403: capability remains unknown, not disabled/authorized by inference. Never change settings or dispatch/rerun to force success. Stop with a precise receipt if the job cannot be established.

## Bounds and release hold

CI-phase deadline 2026-12-07T08:21:36.699192+00:00, conservatively measured from predecessor terminal05:21:36Z; all earlier elapsed time retained. At most2spec and2implementation reviews, <=120seconds each, one correction per phase;3local preflight sets,2action metadata records(alreadyused),1additional push/PR metadata update and1actual PR CI run. Zero local dependency installs/audits, manual hosted reviews or application-provider spend. Record usage before dispatch; exhausted/unknown usage, drift, scope/integrity/isolation failure, terminal review or CI failure stops without an open loop.

Terminal: reviewed updated PR with actual portable CI PASS plus a concrete rollout packet, or an honest resumable blocker. No merge, production build/restart/deploy, DB/provider operation, credential/repo-setting/permission-mode change or alteration of predecessor reviews. Startup can initialize DB and shutdown can trigger mail; full running image/source parity and active-call effects require a separately approved owner-run rollout. Agent sudo remains prohibited. Rollback is a later reviewed CI revert if required; never delete evidence or bypass a gate.
