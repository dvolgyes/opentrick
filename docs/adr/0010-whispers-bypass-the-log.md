# ADR 0010: A whisper goes directly to its receiver and never enters the log

Status: accepted (2026-12-08).

## Context

A player can send a text message to one other player at the table (a whisper).
Every seated browser stores the whole host-ordered log of the table (ADR 0004).
A whisper in the log would therefore be readable in all four browsers, and in the storage of each.
Room messages already go through the log, and they keep doing so.

The owner set the whisper rule on 2026-12-07.
The default receiver is everyone.
A whisper is allowed between opponents, and between the dummy and any player.
A whisper is not allowed between two players of the same side who cannot see each other's cards.
Before a deal and after it, no cards are hidden, so every whisper is allowed.

The plan proposed a new control message behind a hello feature flag (`whisper-v1`), as `call-request-v1` does.
Three facts of the code made that plan unsafe:

- An unknown `ctl` kind makes an older page mark the sender as incompatible (src/p2p/wire.ts parser registry), so a whisper to an older page would break the table link.
- A page does not know the hello features of the other non-host pages, so it cannot offer only the players whose browser supports whispers.
- Trystero 0.26.0 keeps a message for an action that the receiving page has not registered as a bounded pending message, and it does not throw (read in the bundled code, not tested against an older page).

## Decision

A whisper travels on its own mesh action, `opentrick-whisper`, on the WebRTC data channel between the two pages, and nowhere else (src/p2p/whisper.ts, src/p2p/mesh.ts).
It never enters the log, never goes through the host, and no page stores it.
It lives in the memory of the two pages and is lost on reload, as call messages are.

- The action has its own parser (`parseWhisper`, src/p2p/wire.ts), and is registered after the existing actions, so their indices do not change.
  The 8 KiB frame limit applies.
- There is no feature flag.
  The receiver acknowledges each whisper; a whisper without an acknowledgement after `WHISPER_ACK_MS` (5 s) shows "Not delivered" with "Send again".
  A whisper to an older page therefore fails visibly and does not harm the table link.
- The frame names no sender.
  The receiver takes the sender seat from the roster binding of the sending peer, and drops a frame whose generations do not match the binding or its own seat.
- The receiver checks the text (`checkMessageText`), a rate per sender seat (`WHISPERS_PER_WINDOW` in `WHISPER_WINDOW_MS`), duplicate ids, and the whisper rule on its own game state (src/bridge/whisper-rule.ts `mayWhisper`).
  In the p2p layer the rule denies everything until the page sets it, so a page without game state accepts no whisper.
- The page keeps at most `MAX_WHISPERS` whispers and a bounded set of seen ids.
- No cryptographic choice is made: the WebRTC data channel provides the encryption.
- Bots have no binding, so nobody can whisper to a bot.
  Whispers also work at community tables, where the call does not.

## Consequences

- A third player, the host, and the stored replicas never hold a whisper (tests/unit/p2p-table-sim.test.ts, tests/e2e/table-chat.spec.ts).
- A whisper has no history after a reload, while room messages are replayed.
- The two pages of a whisper are trusted, as the whole game is ("not cheat-resistant", README).
  A modified page can whisper against the rule, but an unmodified receiver drops such a whisper.
  Partners who use another channel, such as a phone call, are outside the scope of the game.
- An older page that gets a whisper keeps a pending Trystero message, and the sender sees "Not delivered".

## Alternatives Considered

- **Whispers in the log, encrypted for the receiver.** Rejected: the other browsers would still store the ciphertext, the design would need key handling and specialist review, and the log would grow with private traffic.
- **A `ctl` message behind the `whisper-v1` feature flag.** Rejected for the three facts in Context.
- **Whispers through the host.** Rejected: the host would read every whisper, and the host is often a player.
