# Repair the running receptionist main/app dependency graph

Risk: HIGH. Outcome/authority boundary: main-app-dependency-security / unchanged automatic call-summary mail, webhook and networking contracts. Author: campaign owner Codex. A distinct read-only Plan agent returned VIABLE from twelve immutable files; it is not the independent reviewer.

## Problem and simplest complete outcome

The running helper receptionist container reports a lockfile SHA256 equal to the clean helper main/app checkout and pinned GitHub main. This is Tyler-supplied owner-run output, not an agent Docker read or full image/code attestation. Container95aef2e75e8a8a122f163e3bd53fd8542920853e5ac60ffa0dc64109c2964b45 uses image sha256:2ba55a90625295c95bd9121dee829ac36d38777b027cd59596fae64b2c4c8924; the image revision label is empty. The matching lock SHA256 is06b6269a3e16cbe2538e09f51a4ab8a7ed7ae89a7a364945b88911116f897113. This does not prove installed node_modules, full application revision, real provider behavior, endpoint exclusivity or Render status.

The main-only npm audit reports1critical,6high,16moderate package entries. The critical entry is proxy-addr2.0.7. Main differs from master: its minimatch9.0.9 consumes brace-expansion2.x, and its SDK/root ranges are older. The already reviewed master PR69 does not update main/app and supplies no main review PASS or audit clearance.

Is there any way we're overcomplicating this that we could restructure and keep it simple? Yes. Retain all application and deployment code; change only the necessary Nodemailer declaration, minimal resolved lock closure, one offline contract suite and this normative spec. No generic updater, mail abstraction, workflow restoration or deployment redesign belongs here.

Success is a main-targeted, tested and independently reviewed dependency candidate/ready PR with zero final high/critical audit entries and an explicit production hold. It is not a merge, rebuilt image, runtime rollout or real mail-delivery proof.

## Source and allowed writes

Explicitly authorized target is main5a875e11669793ed33239a8ab0d8c8a57eeaba50, tree04b72fe67e0b0bd409964bbc1e9f5157561a252e. Actual GitHub default masterbee110338c9dd57cdb01963cdec1e5552b7296fd has a divergent root layout. Tyler selected main/app because that lock is reported in the running helper container. This explicit target supersedes the generic default-base recipe; do not merge master into main or retarget the old PR. Refresh both source refs at significant edit/review boundaries, fail closed on failed discovery/fetch or target drift, and freeze the exact target during each independent review.

Use the assigned isolated worktree and branch in MAIN-APP-CAMPAIGN.json. Allowed product files only:
- app/package.json
- app/package-lock.json
- app/tests/dependency-compatibility.test.js
- docs/specs/2026-12-06-main-app-security-dependencies.md

No app source, schema/DB, provider SDK major, Docker/Compose, workflow, configuration, credential, permission, auth policy or prompt change. An out-of-manifest necessity stops before mutation. Seven consumer/Dockerfile files are byte-identical to reviewed master, verified by SHA256; this supports adapting test methods only, never carrying its verdict or lockfile.

## Exact candidates and dependency closure

Registry metadata verified all eight exact records, non-deprecation, declared engines and SHA512 integrity where supplied:

|Package|Main lock|Candidate|Actual parent|
|---|---|---|---|
|axios|1.15.0|1.22.0|Twilio4.23.0 ^1.6.0|
|body-parser|1.20.4|1.20.9|Express4.22.1 ~1.20.3|
|brace-expansion|2.1.0|2.1.7|minimatch9.0.9 ^2.0.2|
|follow-redirects|1.15.11|1.16.2|Axios; new Axios requires ^1.16.2|
|form-data|4.0.5|4.0.6|Axios; new Axios requires ^4.0.6|
|nodemailer|8.0.5|10.6.4|root; necessary major declaration change|
|proxy-addr|2.0.7|2.0.8|Express ~2.0.7|
|ws|8.18.3|8.23.0|root ^8.18.0; Deepgram3.13.0 ^8.17.0|

Only the Nodemailer dependency literal may change in package.json, to exact10.6.4. Preserve @anthropic-ai/sdk, Deepgram, dotenv, Sentry and every other direct requirement. Lock resolutions may change only these targets plus independently demonstrated necessary closure/removals induced by their exact metadata, including candidate body-parser qs/side-channel closure, form-data hasown and Axios proxy-from-env removal. Do not copy master lock, introduce overrides, use audit fix/force, or upgrade unrelated packages. Use one targeted lock-only resolution; assert exact candidate versions and restored exact pins if npm selects a later allowed patch, with registry integrity proof for every altered record. Any new high/critical blocker, incompatible constraint or unexplained churn stops for scope assessment.

## Preserved contracts and safety

HIGH derives from upgrading Nodemailer across a major version on automatic call-summary delivery, alongside security-sensitive webhook/proxy dependencies. src/sendEmailGmail.js remains byte-identical: complete OAuth2 takes precedence, incomplete OAuth2 falls back to App Password; fixed sender, explicit/fallback recipient,200-character subject and500000-character HTML truncation, Unicode/base64 MIME handling, disabled-mail/no-transport, nonfatal missing credentials, permanent-auth/no-retry and transient failure bounded at two attempts. No actual provider success is inferred from MIME construction.

Never run server.js locally: its startup calls initDb, which can CREATE TABLE/indexes. Never invoke makeMediaSocket, which can open Deepgram; never run the provider-backed Python adversarial tester. No real SMTP/token refresh/mail/SMS/voice/model/provider/DB request, production environment file or credential read. Use fresh child processes with explicit fictional environment only; omit inherited HOME, NODE_OPTIONS, credential and DATABASE_URL variables. Dummy credentials alone do not make networking safe.

Use the existing absolute-path Node22.23.5 binary from the earlier security evidence, SHA256ff9365ccf73e95b7ac69867418124973addde63043650c0db96bd6a722c53cd8. Reverify digest and version; no download, installer, PATH/global config change or old runtime-preparation allowance reset. Prove harmless Node execution and denied network control under /usr/bin/sandbox-exec per-process deny-network profile before any consumer import. A connection refusal is not network denial. Run every compatibility child under that same inherited kernel restriction, with finite timeouts and bounded cleanup. If isolation cannot be proved, stop rather than weaken it.

## Required red and green evidence

Before dependency edits obtain a fresh exact-head HIGH spec PASS and the separately requested one-final-audit allowance. Two audit invocations have already occurred: one DNS failure before advisory response, then successful baseline inventory. Neither is silently erased. No final-audit permission is assumed from this spec.

Use at most two real script-disabled Node22 npm ci installations: unchanged main baseline, then clean final candidate. Record main-parent resolutions and registry integrity. The targeted package-lock-only resolver is a separately accounted single resolution operation; it must not execute lifecycle hooks. Do not create a Docker build or start application/server paths.

Run the meaningful baseline proxy regression through actual main Express's installed2.0.7 resolution, with ordinary subnet positive/negative controls; expect the known malformed IPv4-mapped short-prefix regression to fail. The patched same consumer must pass under2.0.8. Preserve raw red output and integrity/parent linkage. Baseline other compatibility tests are optional; do not count merely version-text failures as meaningful red evidence.

Adapt and run all16 focused contracts against the final main graph, independently of old master outcomes:
- Prove actual parent resolutions using createRequire for Express/proxy/body-parser, Twilio/Axios, minimatch/brace-expansion2.1.7 and root/Deepgram/ws. A safe hoisted copy must not conceal an affected parent copy.
- Exercise the unchanged actual sendEmail export in fresh children. Capture application-selected Gmail options, pass them to real candidate createTransport, assert actual smtp.gmail.com/465/TLS and normalized OAuth2/XOAUTH2 or password setup, and include mismatched-service/auth controls. Do not connect/verify/getToken/sendMail on the SMTP transport; close it. Separately use real in-memory stream transport for actual MIME through sendEmail, decoding envelope/body/subject, recipients, truncation, Unicode and base64 behavior. Neither constructor assertions nor mocked MIME replace the other.
- Assert disabled/no transport, missing credentials/null, EAUTH one attempt, transient timeout one retry, and exhaustion/null with effects/counts and finite child deadlines.
- Exercise actual Express JSON/form parsing and Twilio signature middleware. Sign fixed fictional expected parameters independently of parser output and assert parsed equality. For missing/tampered CallSid negative cases, REUSE the signature calculated over the original complete fixture and then remove/change CallSid in the submitted body; those mismatched body/signature pairs must fail. Do not recompute the signature for those tampered bodies. A separately valid signature calculated over a body without CallSid remains accepted under the unchanged middleware; this dependency-only repair does not add a required-CallSid policy. Invalid/missing signatures must fail independently.
- Exercise Twilio-resolved Axios and real follow-redirects/multipart through in-memory low-level fixtures. Include the real Twilio RequestClient Axios instance, real HttpsProxyAgent CONNECT/NO_PROXY route, explicit SDK proxy:false bypass, CONNECT-only proxy credentials and existing HTTP_PROXY constructor behavior. Do not inspect production proxy variables or infer their absence.
- Exercise real ws Receiver/Sender text/binary/fragment/ping/close and malformed opcode behavior without a listening server or provider socket.

Run all application/test JS through node --check without import/startup. Run the complete suite with concurrency1, strict child timeout and no leaked handles. Freeze final bytes and record Node22, source hashes, commands, exits and case counts before review. Clean final npm ci and exact closure census are mandatory; master test version literals must not be reused where main differs.

After explicit one-run allowance, run npm audit --audit-level=high --ignore-scripts --json once on the installed final main tree. Require exit0 and zero high/critical, retaining moderate/development findings separately. Do not lower threshold or ignore advisories. An audit is known-vulnerable dependency evidence, not deployed exploitability, source/host clearance or real-provider verification.

## Reviews, bounds, CI and release hold

The campaign owner authors the spec. Fresh uninvolved digest-bound exact-local-commit reviewers produce the independent HIGH spec and implementation verdicts; the Plan agent is not a reviewer. Each phase permits at most two reviews <=120seconds and one same-scope correction under remaining campaign allowance; a terminal non-PASS freezes the candidate. Retain verbatim findings and dispositions. No hosted review or inherited master verdict.

All work remains inside the original carried outer deadline2026-12-07T04:02:41.915952Z, with no timer/attempt reset. Main scope is newly explicit and separate; old master2spec/2implementation reviews, both corrections, installs, audits, push and CI remain consumed. Main maximum2spec/2implementation reviews, one correction each, two script-disabled installations, one lock-only resolver, three offline check sets, eight candidate metadata records(already consumed), one final push and one ready PR. Its two current audit slots are consumed; the one additional final audit is pending explicit allowance, not retrospectively granted. Application-provider spend remains zero. Record usage before launch and stop on deadline, unknown usage, drift, scope, integrity, unsafe isolation or exhausted/terminal gates.

Main contains only a NESTED app/.github/workflows/ci.yml; there is no active root GitHub Actions workflow in the pinned main tree. Do not claim master CI applies, treat missing CI as green, move/add/edit workflow files, or bypass an enforced check. The final ready main-targeted PR accurately reports available checks and any missing required context. A requirement that cannot be met inside this manifest blocks release and is a separately bound later decision.

After final exact-head implementation PASS and local required checks, push once and open one ready PR targeting main, never spec-only. Read back head/body/title, actual check set, all findings/review bodies and zero unresolved threads. Stop at tested/reviewed ready PR and a release packet; do not merge it. Do not close or retarget the master PR.

Production merge, build/restart/deployment and any database-capable activation are excluded. Compose builds locally, npm ci --omit=dev then copies src and starts server; startup can mutate DB, and graceful shutdown can trigger call-summary mail. A maintenance pull/up record does not prove rebuilt dependencies. Before any later activation, a separate exact approval must bind main head/tree, artifact/image, current runtime parity, active-call handling and DB/provider effects. Rollback is a separate Tyler decision; preserve prior image/source and never run Docker or sudo here. Lock equality alone cannot assert full deployed code parity. Current Render status remains UNKNOWN and irrelevant as a claimed helper release route until independently established.
