# PR #95: atomic diagram parity and deleted-folder recovery (#100–101)

Follow-up to 78b3b521, previously green in all 14 hosted jobs.

## Baseline reproduction

A disposable browser rehearsal on 78b3b521 saved a Mapify plan, aborted
its creation request, let a separately authenticated editor delete the
empty target folder, then retried at board root. The pending command and
one model call survived, but the client made no second creation request:
the old folder check failed locally. The board remained empty. This
reproduced #101 before the implementation was changed.

## #100 shared operation and grants

The external MCP and native agent expose create_answer_diagram, using
the same input bounds, stable caller IDs and existing transaction as
Mapify/Schemify. Native HTTP and MCP compute an identical receipt
fingerprint. MCP uses a reserved grant write lease and checks current
admission before submission; current Jazz edit access is checked inside
the transaction. Exact repeats replay the committed receipt, changed
input conflicts, and other boards are denied. A terminated lease can
be reconciled with a matching committed or canceled receipt; no-receipt
evidence alone cannot release a lease.

## #101 authoritative resolution

The authenticated resolve-answer-diagram endpoint accepts the full
original command to check its fingerprint. It does not create canvas
entities or invoke a model. A committed receipt is returned first, even
if the user navigated away. An existing target returns
pending_original_folder, without claiming the prior write cannot commit.

When the target row is absent, resolution inserts an
answer_diagram_canceled terminal record at the exact same deterministic
receipt ID in a serializable transaction. A late creation and the fence
cannot both commit. Terminal outcomes require authoritative receipt
readback; uncertain writes do not authorize a new request. Foreign or
invalid folders and denied access do not qualify as deleted targets.
An exact old request is rejected after cancellation, including after
restart. No new table, migration, scope or automatic retarget is used.

The native client presents a localized explicit Create in current folder
choice only after the terminal receipt is acknowledged. It rechecks the
same command, authenticated scope and target at confirmation, then
reuses frozen plan content/topology with fresh IDs and persists the new
command before submitting it. Canceling the choice retains the plan.
If the new response is lost, the replacement request is replayed. A
matching committed receipt from another folder consumes the pending
action without changing the current folder or issuing another write.
Pending browser state is same-tab/sessionStorage scoped, not synchronized
across devices. No live model inference is required for acceptance.

## Acceptance

The existing 12 UI cases and 501-ID parity fixture remain. A separate
fresh-board browser proof checks three entities created by external
MCP, identical native-agent receipt replay, exact readback, changed
payload conflict and foreign-board denial. For both Mapify and Schemify,
a separate board verifies deletion by an editor, existing-folder status,
unknown status retry, explicit choice after reload, replacement response
loss/replay, old fenced-request denial and committed receipt resolution
from another folder. The server regression tests cover atomic abort,
pre-submit admission denial, restart, exact receipt lease recovery
and a real concurrent staged transaction fenced by folder deletion and
terminal receipt. Provider transport is scripted; the domain writes,
roles, storage and MCP/HTTP adapters are real. Hosted acceptance must
be checked on the actual PR head.

Local headless acceptance: external/native parity passed with exactly
two nodes and one link, and both Mapify and Schemify passed every
recovery case above. The existing twelve UI scenarios passed on the
updated product code; the initial expanded harness had fixture errors
(stale locale and about:blank after snapshot), corrected by independent
English accounts and explicit styled navigation. The focused rerun
passed all three follow-up scenarios. Focused frontend: 24/24.
Server canvas/hierarchy/grant ordering: 19/19, including the concurrent
cancellation test. No production data was accessed.

The combined local headless run on ae7722ba passed all 12 original
cases, both recovery scenarios, external/native exact replay and the
501-ID pagination proof. The final harness also parks the two additional
diagram-test pages before the deliberate offline pagination snapshot;
this removes their reconnect requests while Jazz is stopped.
