# Trusted Progress and Assessment Architecture

**Status:** Proposed implementation contract  
**Branch:** `security/server-authoritative-progress`  
**Parent baseline:** `4b87acfb42519199ecbfa9f22d0b621f97817bbe`  
**Release status:** Not production-approved

## 1. Problem and scope

The current browser client can write learning-point totals, levels, streaks, badges, completed modules, exam scores, capstones and CTF flags. It also copies those values into classroom-member and parent-link documents. Firestore type and range checks do not prove that the underlying learning activity occurred.

This work establishes a trusted server boundary without removing the existing lessons, simulations, offline learning or learner experience.

## 2. Trust invariants

1. A browser may submit an activity attempt; it may never submit an authoritative score, reward amount, level, badge, completion flag or certificate status.
2. The server identifies the learner exclusively from a verified Firebase ID token. It never trusts a UID supplied in the request body.
3. The server loads canonical assessment content and calculates the result. A client-supplied answer key, percentage, total, LP reward or certificate ID is ignored/rejected.
4. Every attempt and reward operation is idempotent. Replaying the same attempt cannot award twice.
5. Authoritative records are append-only to clients. Corrections are represented by new server-side events with an audit reason.
6. Teacher and parent reports are projections of trusted records, not snapshots supplied by a student browser.
7. Local/offline progress remains available but is explicitly provisional until validated online.
8. Historical client-originated progress is not silently promoted to verified status.

## 3. Proposed Firestore model

Use server-only writes for these collections:

- `assessmentAttempts/{attemptId}`: `uid`, `moduleId`, `assessmentVersion`, normalized answer selections, `submittedAt`, server-computed `score`, `total`, `percentage`, `status`, and a stable request/idempotency key.
- `achievementEvents/{eventId}`: `uid`, `type`, `sourceAttemptId`, `pointsDelta`, `createdAt`, and minimal event metadata. Enforce uniqueness by deterministic event ID or transactionally check the source attempt.
- `learnerProgress/{uid}`: server-maintained aggregate `lp`, `level`, `streak`, verified module/capstone/CTF identifiers, badge identifiers, and `updatedAt`.
- `certificateRecords/{certificateId}`: server-generated identifier, learner UID, capstone/assessment reference, issue time, verification status, and a non-guessable verification token hash. Public verification returns minimal data only.
- `classrooms/{classId}/members/{uid}` and `parentLinks/{linkCode}`: read projections updated only by trusted server code for achievement fields. Student-editable display name/preferences must be separated from those fields.

Do not copy private learner data into a public certificate verification response. Define retention and deletion behavior before storing answer-level history.

## 4. API contract

### Submit assessment

`POST /api/assessment/submit`

Request:
- `attemptId`: client-generated UUID used only for idempotency.
- `moduleId`: known curriculum module identifier.
- `assessmentVersion`: expected published assessment version.
- `answers`: bounded map of question IDs to selected option IDs.

The endpoint must:
1. Require a valid, email-verified Firebase ID token.
2. Derive `uid` from the verified token; reject unknown modules, versions, question IDs, duplicate/oversized answer sets and malformed payloads.
3. Load the canonical assessment from trusted server-side curriculum data.
4. Enforce module/grade eligibility, assignment/retake rules where applicable, attempt limits and deadline policy.
5. Calculate score and outcome server-side.
6. In a Firestore transaction, create the immutable attempt, create the corresponding reward event once, update the learner aggregate, and refresh authorized report projections.
7. Return the computed result and whether it was newly accepted or an idempotent replay.

Never return correct answers before an attempt is accepted if the assessment design intends to prevent answer harvesting.

### Capstone / CTF completion

Use separate server-validated activity contracts. Do not accept a client boolean such as `completed: true`, arbitrary `lpReward`, or a browser-generated certificate. Define rubric/validation requirements per capstone before issuing completion. CTF flags must be validated against server-side challenge definitions and rate-limited.

### Certificate verification

Only issue a certificate after a trusted capstone assessment/event. Verification tokens must be high entropy, stored as hashes, rate-limited, revocable, and return only the learner display name (subject to consent), capstone title, issue date and current validity.

## 5. Server credentials and deployment prerequisites

The current API verifies Firebase ID tokens but the repository does not yet declare `firebase-admin` or an equivalent privileged Firestore service. Before implementing trusted writes:

- Add and pin the supported Firebase Admin SDK using the repository's Bun lockfile workflow.
- Initialize it only in server modules; never import it from browser entry points.
- The confirmed hosting target is Vercel, with Firebase Authentication and Firestore. Keep the Admin SDK in the server-only Vercel function bundle; never import it from Vite/browser code.
- Prefer workload identity / platform-managed credentials where available. If Vercel requires a static credential, configure a dedicated least-privilege service-account JSON as a Vercel server environment variable (for example `FIREBASE_SERVICE_ACCOUNT_JSON`) and parse it only inside the server-only initializer. Do not use `VITE_` prefixes, expose it to preview/client bundles, or paste the secret into GitHub issues, PR comments or chat.
- Use separate Firebase projects/service accounts for preview and production where possible. Grant only the Firestore permissions required by the trusted progress service; do not use a personal owner credential.
- Never commit service-account JSON, private keys, access tokens or production credentials.
- Restrict the service account to the exact Firestore database and operations required.
- Add a startup/configuration test proving the API fails closed when privileged credentials are absent.
- Keep the Vercel serverless bundle in sync after server changes and test both local Node and serverless execution.

The existing browser Firebase configuration is public client configuration; it is not a privileged credential.

## 6. Firestore rules cutover

Do not tighten current profile and snapshot rules until the trusted write path and client migration are ready, because the current client still depends on direct writes.

At cutover:
- Keep owner writes only for non-authoritative profile preferences (name, preferred grade, audio and avatar presentation).
- Deny client writes to LP, level, streak, badges, completed modules, exam scores, capstones and CTF flags.
- Deny student writes to authoritative achievement fields in classroom-member and parent-link projections.
- Permit parent-link claim only through a narrowly validated claim operation; preserve one-parent ownership and prevent reassignment by unrelated accounts.
- Keep classroom administration teacher-owned and separate from learner achievement records.
- Keep Admin SDK writes server-only; Admin SDK bypasses Firestore rules, so endpoint authorization and tests become critical.

Rules tests must include both negative student-client cases and positive allowed preference, teacher, parent-claim and server transaction cases. Use emulator fixtures with full valid documents; minimal partial fixtures can make rules tests pass/fail for the wrong reason.

## 7. Client transition

- Preserve local-first lesson and practice use.
- Label locally generated progress and historic unverified records as **provisional**, not verified.
- Stop syncing client-supplied rewards/scores into authoritative cloud fields.
- Submit assessment answers through the API and render the server response as verified.
- Keep a clear pending/offline queue for attempts; retry using the same attempt ID.
- Do not grant authoritative LP or certificates while offline. Local feedback may still be shown as provisional.
- Update teacher and parent views to consume trusted projections while preserving existing navigation and classroom workflows.

## 8. Required verification

- Unit tests for answer validation, scoring, eligibility, retakes, idempotency and reward calculation.
- Firestore emulator tests for denied client writes and transactionally correct server writes.
- Cross-account tests proving a caller cannot submit or read another learner's attempts.
- Tests for parent claims, classroom membership and report projection permissions.
- Browser end-to-end tests for learner, teacher and guardian journeys, including offline-to-online reconciliation.
- API tests for missing credentials, invalid/expired/unverified tokens, oversized payloads, replay, throttling and unavailable Firestore.
- Build and smoke-test both Node and Vercel serverless bundles.
- Test migrations against a disposable Firebase project before production.

## 9. Delivery phases

1. **Foundation:** add Admin SDK, trusted data access layer, schemas and pure scoring functions; do not change existing client rules yet.
2. **Trusted assessment:** implement assessment submission and idempotent transaction writes.
3. **Projection:** generate learner, teacher and parent progress projections from trusted events.
4. **Client migration:** use API responses for verified progress; mark historical/local progress provisional.
5. **Rules cutover:** deny direct client achievement writes and prove all intended flows in emulator tests.
6. **Certificates and advanced activities:** add validated capstone/CTF paths and minimal public verification.
7. **Pilot:** test Firebase project, consent/privacy review, operational monitoring, backups and school pilot.

## 10. Non-goals for this milestone

- No visual redesign.
- No removal of offline learning, lessons, simulations or existing classroom features.
- No production deployment or data migration until emulator, integration and end-to-end checks pass.
- No claim that a passing build or emulator suite alone proves child-safety, privacy or production readiness.
