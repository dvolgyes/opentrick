---------------------------- MODULE Whisper ----------------------------
(***************************************************************************)
(* Whispers between two partners, A (sender) and B (receiver), as         *)
(* src/p2p/whisper.ts sends, acknowledges, times out and repeats them,    *)
(* with the partner rule of src/bridge/whisper-rule.ts.                   *)
(*                                                                         *)
(* Phases is the host's history of what the partners hide: "auction",     *)
(* "closed" (play before the opening lead, or after an undo of it),       *)
(* "open" (one of them is dummy, face up) and "none" (no deal in          *)
(* progress).  Each page applies a prefix of that history: sv, rv <= h.   *)
(*                                                                         *)
(* RetryChecksRule: Again checks the rule, as Send does.                  *)
(* ClockMayGoBack: a reloaded sender page can reuse the wire ids of the   *)
(* page before it.  The code assumes the wall clock never goes back.      *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS Wires, MaxTexts, MaxEpoch, Phases, RetryChecksRule, ClockMayGoBack

Allowed(p) == p \in {"none", "open"}

VARIABLES h, sv, rv, own, txt, net, seen, stored, nextTxt, epoch, released

vars == <<h, sv, rv, own, txt, net, seen, stored, nextTxt, epoch, released>>

States == {"idle", "sending", "delivered", "notdelivered"}
Epochs == 0..MaxEpoch
Texts == 1..MaxTexts
Msgs == [k : {"whisper"}, id : Wires, t : Texts, e : Epochs]
        \cup [k : {"ack"}, id : Wires, e : Epochs]

TypeOK ==
    /\ h \in 1..Len(Phases) /\ sv \in 1..h /\ rv \in 1..h
    /\ own \in [Wires -> States] /\ txt \in [Wires -> 0..MaxTexts]
    /\ net \subseteq Msgs /\ seen \subseteq (Epochs \X Wires)
    /\ stored \subseteq Texts /\ nextTxt \in 1..(MaxTexts + 1)
    /\ epoch \in Epochs /\ released \subseteq Texts

Init ==
    /\ h = 1 /\ sv = 1 /\ rv = 1
    /\ own = [w \in Wires |-> "idle"] /\ txt = [w \in Wires |-> 0]
    /\ net = {} /\ seen = {} /\ stored = {} /\ nextTxt = 1 /\ epoch = 0
    /\ released = {}

Frame(w, t) == [k |-> "whisper", id |-> w, t |-> t, e |-> epoch]

(* A text that the sender's page released while its own state forbade it. *)
Release(t) == IF Allowed(Phases[sv]) THEN released ELSE released \cup {t}

Send(w) ==
    /\ own[w] = "idle" /\ nextTxt <= MaxTexts /\ Allowed(Phases[sv])
    /\ own' = [own EXCEPT ![w] = "sending"]
    /\ txt' = [txt EXCEPT ![w] = nextTxt]
    /\ net' = net \cup {Frame(w, nextTxt)}
    /\ nextTxt' = nextTxt + 1
    /\ UNCHANGED <<h, sv, rv, seen, stored, epoch, released>>

Again(w) ==
    /\ own[w] = "notdelivered"
    /\ RetryChecksRule => Allowed(Phases[sv])
    /\ own' = [own EXCEPT ![w] = "sending"]
    /\ net' = net \cup {Frame(w, txt[w])}
    /\ released' = Release(txt[w])
    /\ UNCHANGED <<h, sv, rv, txt, seen, stored, nextTxt, epoch>>

(* The receiver checks the rule on its own state, then the repeat key. *)
Arrive(m) ==
    /\ m \in net /\ m.k = "whisper"
    /\ LET key == IF ClockMayGoBack THEN <<0, m.id>> ELSE <<m.e, m.id>>
           ok == Allowed(Phases[rv])
           keeps == ok /\ key \notin seen
       IN /\ net' = (net \ {m}) \cup
                    (IF ok THEN {[k |-> "ack", id |-> m.id, e |-> m.e]} ELSE {})
          /\ seen' = IF keeps THEN seen \cup {key} ELSE seen
          /\ stored' = IF keeps THEN stored \cup {m.t} ELSE stored
    /\ UNCHANGED <<h, sv, rv, own, txt, nextTxt, epoch, released>>

(* An acknowledgement to a page that loaded again finds no peer. *)
Acked(m) ==
    /\ m \in net /\ m.k = "ack"
    /\ net' = net \ {m}
    /\ own' = IF m.e = epoch /\ own[m.id] \in {"sending", "notdelivered"}
              THEN [own EXCEPT ![m.id] = "delivered"] ELSE own
    /\ UNCHANGED <<h, sv, rv, txt, seen, stored, nextTxt, epoch, released>>

Timeout(w) ==
    /\ own[w] = "sending"
    /\ own' = [own EXCEPT ![w] = "notdelivered"]
    /\ UNCHANGED <<h, sv, rv, txt, net, seen, stored, nextTxt, epoch, released>>

Lose(m) ==
    /\ m \in net /\ net' = net \ {m}
    /\ UNCHANGED <<h, sv, rv, own, txt, seen, stored, nextTxt, epoch, released>>

HostStep ==
    /\ h < Len(Phases) /\ h' = h + 1
    /\ UNCHANGED <<sv, rv, own, txt, net, seen, stored, nextTxt, epoch, released>>

SenderSync ==
    /\ sv < h /\ sv' = sv + 1
    /\ UNCHANGED <<h, rv, own, txt, net, seen, stored, nextTxt, epoch, released>>

ReceiverSync ==
    /\ rv < h /\ rv' = rv + 1
    /\ UNCHANGED <<h, sv, own, txt, net, seen, stored, nextTxt, epoch, released>>

ReceiverReload ==
    /\ seen' = {}
    /\ UNCHANGED <<h, sv, rv, own, txt, net, stored, nextTxt, epoch, released>>

SenderReload ==
    /\ epoch < MaxEpoch /\ epoch' = epoch + 1
    /\ own' = [w \in Wires |-> "idle"] /\ txt' = [w \in Wires |-> 0]
    /\ UNCHANGED <<h, sv, rv, net, seen, stored, nextTxt, released>>

Next ==
    \/ \E w \in Wires : Send(w) \/ Again(w) \/ Timeout(w)
    \/ \E m \in net : Arrive(m) \/ Acked(m) \/ Lose(m)
    \/ HostStep \/ SenderSync \/ ReceiverSync
    \/ ReceiverReload \/ SenderReload

Spec == Init /\ [][Next]_vars

(* The sender shows "delivered" only for a text that the receiver keeps. *)
DeliveredIsTrue == \A w \in Wires : own[w] = "delivered" => txt[w] \in stored

(* The sender's page releases a partner whisper only while its own state allows it. *)
SenderKeepsRule == released = {}

(* The receiver keeps a partner whisper only while its own state allows it.   *)
(* Agreement with the host's state at the same moment is not a goal: a page   *)
(* that has not yet seen a new deal cannot know about it (ADR 0010).          *)
=============================================================================
