# Receptionist security dependencies: preserve contracts and unblock CI

Risk: HIGH. Outcome and authority key: `receptionist-high-audit-clearance / unchanged automatic mail and provider contracts`.

## Problem and smallest outcome

PR #69 — fix(deps): patch proxy-addr trust subnet handling (LOW) changes only the lock resolution of proxy-addr2.0.7 to2.0.8. CI on470fa29cf5a679c0d2050a0d7ab1f01e868d9219 fails at the unchanged `npm audit --audit-level=high` step before syntax/startup checks. A current coordinator audit confirms7high,15moderate,0critical package entries. They are known vulnerable dependency versions; this is not evidence of exploitation.

The complete outcome is a compatible dependency tree with no high/critical audit result, retaining the existing proxy fix, all app behavior and the audit threshold. These dependencies are technically independent; the global audit gate is their release coupling. We will not bypass it to release a partial batch.

Is there any way we're overcomplicating this that we could restructure and keep it simple? Yes: change one direct dependency range, the necessary lock closure, one focused native Node test file and this spec. Preserve all application and workflow code. Do not build a mail abstraction, scanner, general update bot or new testing platform.

## Coordinates and custody

Fresh default is master at bee110338c9dd57cdb01963cdec1e5552b7296fd. Start HEAD470fa29cf5a679c0d2050a0d7ab1f01e868d9219 contains it and the independently reviewed proxy-only patch. Reuse the same owned isolated checkout and branch; no second writer. The old LOW PASS covers only that old patch, not this batch. Refresh the actual default before significant edits and reviews; integrate only under current policy, not merely because master moved. Freeze the exact commit throughout each review.

Allowed files are package.json, package-lock.json, tests/dependency-compatibility.test.js and this spec. No app source, workflow, Docker, schema/database, auth policy, prompt, configuration, permission or provider-model change is allowed. A necessary out-of-manifest change stops for rescope.

## Version selection and consumers

Verified exact candidate package records exist, are not deprecated and declare engines compatible with Node22 where engines are declared:

| Package | Locked current | Candidate | Consumer |
|---|---|---|---|
| axios |1.15.0|1.22.0|Twilio4.23.0, within ^1.6.0|
| body-parser |1.20.4|1.20.9|Express4.22.1, within ~1.20.3|
| brace-expansion |5.0.5|5.0.12|minimatch10.2.5, within ^5.0.5|
| follow-redirects |1.16.0|1.16.2|Axios; candidate Axios requires ^1.16.2|
| form-data |4.0.5|4.0.6|Axios; candidate Axios requires ^4.0.6|
| nodemailer |8.0.5|10.6.4|root, requires a range change|
| ws |8.18.3|8.23.0|root and Deepgram3.13.0 existing ranges|

Nodemailer10 requires Node>=20; upstream describes its TypeScript/ESM/CommonJS transition. Engine metadata is not a behavioral PASS. The major mail upgrade reaches automatic call-summary delivery and is the HIGH boundary. Keep the declared Node22 engine and all SDK major versions unchanged.

Only the Nodemailer direct dependency range may change in package.json. package-lock changes are limited to these targets and dependencies/removals necessarily induced by them, including patched body-parser's required raw-body/qs closure. Preserve root declarations, all unrelated resolutions and proxy-addr2.0.8. No fresh override mechanism or broad npm audit fix/force is allowed. Any new high blocker or incompatible dependency constraint is a stop and a concrete scope assessment, not permission for an unbounded refresh.

## Behavior contract and boundaries

Unchanged src/sendEmailGmail.js chooses complete OAuth2 before App Password, constructs sender from GMAIL_USER, chooses explicit to before EMAIL_TO, truncates subject to200 and HTML to500000, uses base64 text encoding, and returns null on disabled mail or final error. DISABLE_EMAIL=true must not construct a transport. Missing credentials must remain nonfatal. Existing retryConfigs.email permits at most2attempts, with one2000ms delay, and retries only ECONNREFUSED/ETIMEDOUT; EAUTH is permanent. Preserve those semantics, credentials, recipients, contents and retry policy.

Unchanged Express JSON/urlencoded parsing and Twilio signature validation must continue to accept ordinary valid synthetic forms and reject missing/invalid signatures. The ws and Axios consumers must resolve patched packages at their actual parent, not merely at root. Do not invoke makeMediaSocket: it can start live Deepgram transcription. Do not execute src/server.js locally: startup calls initDb, and DATABASE_URL can cause CREATE TABLE/index statements. A dummy credential is not a network or database safety boundary.

No real SMTP/Gmail, SMS, voice, model, customer data or application/provider/database operation is authorized. Never read .env or production credentials for these tests. Use an explicit child-process synthetic environment without inherited credential or database variables. Tests must establish network denial with a known-negative control and preserve positive in-memory package behavior; if that cannot be established, stop before executing app paths. No permission/settings/config change may be used to create test isolation.

## Testing strategy

Before dependency edits, obtain one independent exact-head HIGH spec PASS. Use a clean lifecycle-disabled installation of only the bound package tree; record registry integrity and exact consumer resolutions. Do not run install hooks, external scanner actions locally or fetched project configuration.

One focused native Node suite must cover real in-memory package behavior:

- Preserve the prior real-package proxy regression, with safe ordinary subnet positive/negative controls; tie resolution to Express's actual proxy dependency.
- Resolve Axios through Twilio, ws through root/Deepgram, body-parser through Express and remaining targets through their real parents. Assert the patched versions at those consumers so a vulnerable nested copy cannot be hidden by a safe root version.
- Use the actual exported sendEmail in fresh child cases. Verify an injectable in-memory transport seam before relying on it: capture the unchanged Gmail transport options while real candidate Nodemailer constructs the message through stream/in-memory transport, with no delivery. Constructor-option assertions alone are insufficient.
- Separately pass those exact application-selected OAuth2 and App Password options to the REAL candidate Nodemailer createTransport, without replacing its SMTP transport. Under the proved network-denial boundary, assert that Gmail service resolution yields smtp.gmail.com/port465/secureTLS, and the real normalized auth setup represents the expected user and OAuth2/XOAUTH2 client/refresh-token fields versus login/password credentials. Do not call connect, verify, getToken or sendMail on that SMTP transport; close any owned transport after constructor assertions. Include ordinary positive controls plus mismatched-service/auth-option controls so a constant assertion or ignored configuration cannot pass. If candidate internals differ, prove the equivalent real constructor interpretation without changing application source or weakening the assertions. The separate stream-composition cases remain mandatory; neither test substitutes for the other, and neither proves real Gmail delivery.
- Cover OAuth2 precedence, incomplete-OAuth2 fallback, explicit/fallback recipient, fixed sender, representative Unicode/content and existing truncation. Cover disabled-mail/no transport, missing credentials/null, permanent EAUTH/no retry and transient timeout behavior capped at2attempts. Assert effects and counts, not just a success return.
- Cover ordinary JSON and Twilio-style form parsing and valid/invalid/missing signature controls using fictional data. Exercise Axios response/redirect/multipart and ws text/binary/ping/close compatibility against in-memory fixtures, never live providers. Any loopback fixture requires separately established egress denial and bounded cleanup; prefer no listening server.
- Run node --check on application JavaScript without importing/executing the server. Run the entire focused suite with finite child/overall timeouts, no leaked handles, and network/credential isolation controls. Do not add tests that merely match version text without validating the relevant consumers.

The entire focused suite MUST pass locally on Node22 before implementation review or final push; Node24 results and unchanged CI startup are not substitutes. Use only the isolated official v22.23.5 Darwin-arm64 runtime described here, then require the normal Node22 CI as a separate gate. No machine-wide absence claim is made: Node22 was not found only in the checked Homebrew/PATH/mise inventory.

The bounded runtime route uses the existing official archive node-v22.23.5-darwin-arm64.tar.xz under the owned evidence runtime directory. Its25,919,840compressed bytes match SHA256 d0c68c321161bb2c6483efea9a343010dea8e5e7f60d73c6a7eba140016d662f from official nodejs.org HTTPS SHASUMS256.txt. Only the regular bin/node member may be extracted; it is113,024,160bytes, SHA256 ff9365ccf73e95b7ac69867418124973addde63043650c0db96bd6a722c53cd8. The initial100MiB guard stopped before extraction; the exact128MiB artifact-cap exception needs Tyler's listed go-ahead before continuing. Preserve that original stop and both completed HTTP GETs; do not redownload or reset an attempt. No pkg/installer, global runtime/PATH/settings/permission change, npm runtime installation or other archive member is allowed. This establishes official HTTPS/checksum custody, not a GPG-signature claim.

After that exact consent, verify the cached archive and member again, create only the owned runtime/node file, verify its digest and require absolute-path --version to return v22.23.5. Then run a <=60second isolated-process readiness check: Node executes a harmless positive control under a per-process network-denying sandbox and a separate loopback network-negative control receives permission denial, not mere connection refusal. No global permission configuration changes and no application/SMTP/token/provider execution occur in runtime readiness. A failure is a stop, never permission to drop network denial or install another runtime. The existing runtime preparation remains one attempt with a single specifically approved continuation, not a new recovery loop. Every later compatibility child runs that exact Node22 path with the same proved egress-denial boundary, a synthetic credential-free environment and finite child/overall deadlines.

Run the unchanged npm audit high predicate on the installed final tree and preserve the full report/exit: advancement requires no high/critical finding. Record remaining moderate entries separately. Do not change the threshold, ignore advisories, delete a CI step or count Snyk's continue-on-error as Snyk PASS.

## Review, budgets and release

The parent owns authorship; a distinct read-only Plan agent found this shape viable. Reviewers must be fresh, uninvolved, digest-bound and exact-head. One HIGH spec review before implementation, then one HIGH implementation review after required local checks; each phase permits one same-scope correction and second review under the campaign bounds. Do not reset the old proxy review or other security campaigns.

Campaign window is180minutes from the original diagnostic start, recorded in CAMPAIGN.json outside the repo. Maximum2spec and2implementation reviews, <=120seconds each, one correction per phase;2install runs,2additional audits,3complete offline check sets, one final push and one current-head CI run. Application-provider spend is zero. Record actual usage before dispatch; stop on expired/unknown usage, unsafe/unproved isolation, drift, integrity failure, new scope or terminal review. A process/readiness failure is not a PASS or a product verdict.

After final exact-head implementation PASS and local checks, update the existing ready PR once and run its normal CI. Do not open a duplicate PR, request hosted review or push a spec-only state. Keep zero unresolved threads and triage all findings. Current master/Render linkage is not established by README text: inspect actual release configuration read-only before proposing merge.

The completed product is a tested, independently reviewed, green ready PR and exact release packet. HIGH merge and any automatic Render production deployment remain reserved for Tyler's head-named go-ahead after their effects are confirmed. No merge, deployment, config/permission change or real provider verification is included here. Rollback remains manual: preserve prior lockfile and exact commits; any release revert/deployment is a separate explicit decision. No synthetic test establishes real mail delivery or a production deployment.
