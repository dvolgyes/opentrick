# TLA+ models

These models describe parts of the peer-to-peer table and are checked with TLC.
Each model is an abstraction written by hand.
A model can differ from the code, so a result here is a reason to look at the code or to write a test, not a proof about the code.

## Run a model

Get `tla2tools.jar` from the TLA+ releases and run TLC from this directory.

```sh
java -cp tla2tools.jar tlc2.TLC -workers 4 -config Table.cfg Table
java -cp tla2tools.jar tlc2.TLC -workers 4 -config MCWhisper.cfg MCWhisper
```

TLC writes `*_TTrace_*` files after a violation.
Do not commit them.

## Table.tla

The model covers the host election, the replicated log and the outbox (`src/p2p/election.ts`, `sync.ts`, `follower.ts`, `outbox.ts`).
It has no timers: a page can claim, resume, learn a beat or sync at any moment.
The model therefore allows more runs than the code.
An invariant that holds in the model holds for every timing, but a violation can be a run that the timers of the code prevent.

| Invariant | Meaning |
| -- | -- |
| `LogMatching` | Two logs with the same authority at one position are equal up to that position. |
| `NoDuplicate` | No log holds a command twice. |
| `LossReported` | A command that its sender saw in the log, and that is gone, was reported as undone. |
| `NotLost` | A sent command is in the sender's log, in its outbox, or reported as undone. |
| `UndoneStaysTrue` | A command that a page shows as undone is not in the log of that page. |
| `KnownGrows` | The best host authority that a page knows never gets worse, except at a reload. |

`NeverUndone` is a diagnostic and not a requirement.
Add it to the invariants to get a shortest run in which a command is undone.

`PruneUndone = FALSE` is the code before the page dropped an Undone notice for a command that came back.
With it, `UndoneStaysTrue` fails in 14 steps, and `tests/unit/p2p-table-sim.test.ts` has the same run as a test.

The state space is large.
`TableSmall.cfg` (logs of at most 2 entries) did not finish in 30 minutes: TLC reached depth 18 with 43 million distinct states and no violation.
Use `-simulate -depth 60` for random deep runs, and `Partitions = TRUE` to let links fail.

## Whisper.tla

The model covers one sender and one receiver that are partners (`src/p2p/whisper.ts`) and the partner rule (`src/bridge/whisper-rule.ts`).
`MCWhisper.tla` gives the history of phases, because a configuration file cannot hold a sequence.

| Invariant | Meaning |
| -- | -- |
| `SenderKeepsRule` | The sender puts a whisper on the wire only while its own state allows it. |
| `DeliveredIsTrue` | A whisper that the sender shows as delivered was stored by the receiver with the same text. |

`RetryChecksRule = FALSE` is the code before "Send again" checked the rule; `SenderKeepsRule` then fails.
`ClockMayGoBack = TRUE` lets a reloaded sender reuse wire ids; `DeliveredIsTrue` then fails.
The code assumes that the wall clock does not go back across a reload.
