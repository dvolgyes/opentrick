----------------------------- MODULE Table -----------------------------
(***************************************************************************)
(* The host election, the replicated log and the outbox of ADR 0004, as   *)
(* src/p2p/election.ts, sync.ts, follower.ts and outbox.ts implement them. *)
(*                                                                         *)
(* Every timer is left out: a page can claim, resume, learn a beat or     *)
(* sync at any moment.  The model therefore allows more runs than the     *)
(* code, so a safety invariant that holds here holds for every timing.    *)
(*                                                                         *)
(* An authority is a record [t |-> term, g |-> tag, i |-> incarnation];  *)
(* Null (term 0) loses to every authority, as in authority.ts.           *)
(* An entry is [a |-> authority, id |-> command]; command 0 is an entry   *)
(* that the host writes itself (a deal, a bot's move), and command p is   *)
(* the one command that the player of page p sends.                       *)
(*                                                                         *)
(* Partitions: a pair of pages can lose and get back its link.            *)
(* PruneUndone: a page drops an Undone notice when the command is back in  *)
(* its log (table.ts); FALSE is the code before that fix.                  *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Pages, MaxTerm, MaxInc, MaxLen, Partitions, PruneUndone

Null == [t |-> 0, g |-> 0, i |-> 0]
Auths == [t : 0..MaxTerm, g : {0} \cup Pages, i : 0..MaxInc]
Entries == [a : Auths, id : {0} \cup Pages]
Pairs == {{p, q} : p, q \in Pages} \ {{p} : p \in Pages}

(* a beats b: the higher term, then the lower tag, then the higher incarnation. *)
Beats(a, b) ==
    \/ a.t > b.t
    \/ a.t = b.t /\ a.g < b.g
    \/ a.t = b.t /\ a.g = b.g /\ a.i > b.i

Best(a, b) == IF Beats(b, a) THEN b ELSE a

LastAuth(l) == IF l = <<>> THEN Null ELSE l[Len(l)].a
Pos(l) == [rev |-> Len(l), last |-> LastAuth(l)]
PosBeats(x, y) == Beats(x.last, y.last) \/ (x.last = y.last /\ x.rev > y.rev)
Ids(l) == {l[k].id : k \in DOMAIN l} \ {0}

VARIABLES
    log,        \* the replica of each page
    mode,       \* "idle" (following), "claiming" or "host"
    auth,       \* the authority of a claiming or hosting page
    known,      \* the best authority that each page knows
    stored,     \* the host authority stored in each replica
    inc,        \* the stored incarnation counter
    base,       \* the log position of a claim when it started; its pull must find it unchanged
    conn,       \* the connected pairs
    outbox,     \* own commands not yet in the own log
    submitted,  \* the pages whose player sent the command
    seen,       \* history: own commands that were once in the own log
    undone      \* own commands that the page reported as "Undone after a host change"

vars == <<log, mode, auth, known, stored, inc, base, conn, outbox, submitted,
          seen, undone>>

TypeOK ==
    /\ \A p \in Pages : log[p] \in Seq(Entries) /\ Len(log[p]) <= MaxLen
    /\ mode \in [Pages -> {"idle", "claiming", "host"}]
    /\ auth \in [Pages -> Auths] /\ known \in [Pages -> Auths]
    /\ stored \in [Pages -> Auths] /\ inc \in [Pages -> 0..MaxInc]
    /\ conn \subseteq Pairs
    /\ outbox \in [Pages -> SUBSET Pages] /\ submitted \subseteq Pages
    /\ seen \in [Pages -> SUBSET Pages] /\ undone \in [Pages -> SUBSET Pages]

Init ==
    /\ log = [p \in Pages |-> <<>>]
    /\ mode = [p \in Pages |-> "idle"]
    /\ auth = [p \in Pages |-> Null]
    /\ known = [p \in Pages |-> Null]
    /\ stored = [p \in Pages |-> Null]
    /\ inc = [p \in Pages |-> 0]
    /\ base = [p \in Pages |-> Pos(<<>>)]
    /\ conn = Pairs
    /\ outbox = [p \in Pages |-> {}]
    /\ submitted = {}
    /\ seen = [p \in Pages |-> {}]
    /\ undone = [p \in Pages |-> {}]

(* A commit of `new` as the log of page p, with its effects on the outbox, *)
(* the known authority and the undone notices (follower.ts undoneEntries). *)
Commit(p, new, host) ==
    /\ log' = [log EXCEPT ![p] = new]
    /\ outbox' = [outbox EXCEPT ![p] = @ \ Ids(new)]
    /\ seen' = [seen EXCEPT ![p] = @ \cup (Ids(new) \cap {p})]
    /\ undone' = [undone EXCEPT ![p] =
           IF PruneUndone
           THEN (@ \cup (Ids(log[p]) \cap {p})) \ Ids(new)
           ELSE @ \cup ((Ids(log[p]) \cap {p}) \ Ids(new))]
    /\ known' = [known EXCEPT ![p] = Best(@, LastAuth(new))]
    /\ stored' = [stored EXCEPT ![p] = host]

Submit(p) ==
    /\ p \notin submitted
    /\ submitted' = submitted \cup {p}
    /\ outbox' = [outbox EXCEPT ![p] = @ \cup {p}]
    /\ UNCHANGED <<log, mode, auth, known, stored, inc, base, conn, seen, undone>>

(* A beat from q: p learns q's best authority and q's last entry; a host or a claimer that learns a better one steps down. *)
Learn(p, q) ==
    /\ {p, q} \in conn
    /\ LET k == Best(Best(known[p], known[q]), LastAuth(log[q]))
       IN /\ known' = [known EXCEPT ![p] = k]
          /\ IF mode[p] # "idle" /\ Beats(k, auth[p])
             THEN /\ mode' = [mode EXCEPT ![p] = "idle"]
                  /\ auth' = [auth EXCEPT ![p] = Null]
             ELSE UNCHANGED <<mode, auth>>
    /\ UNCHANGED <<log, stored, inc, base, conn, outbox, submitted, seen, undone>>

(* Rule 9: one term above every known authority, with a witness. *)
Claim(p) ==
    /\ mode[p] = "idle"
    /\ \E q \in Pages : {p, q} \in conn
    /\ known[p].t < MaxTerm /\ inc[p] < MaxInc
    /\ LET a == [t |-> known[p].t + 1, g |-> p, i |-> inc[p] + 1]
       IN /\ mode' = [mode EXCEPT ![p] = "claiming"]
          /\ auth' = [auth EXCEPT ![p] = a]
          /\ known' = [known EXCEPT ![p] = a]
          /\ inc' = [inc EXCEPT ![p] = a.i]
          /\ base' = [base EXCEPT ![p] = Pos(log[p])]
    /\ UNCHANGED <<log, stored, conn, outbox, submitted, seen, undone>>

(* Rule 10: a page whose replica names it as host resumes that term, without a witness. *)
Resume(p) ==
    /\ mode[p] = "idle"
    /\ stored[p].g = p /\ known[p] = stored[p] /\ inc[p] < MaxInc
    /\ LET a == [t |-> stored[p].t, g |-> p, i |-> inc[p] + 1]
       IN /\ mode' = [mode EXCEPT ![p] = "claiming"]
          /\ auth' = [auth EXCEPT ![p] = a]
          /\ known' = [known EXCEPT ![p] = a]
          /\ inc' = [inc EXCEPT ![p] = a.i]
          /\ base' = [base EXCEPT ![p] = Pos(log[p])]
    /\ UNCHANGED <<log, stored, conn, outbox, submitted, seen, undone>>

(* The claim's pull adopts a strictly better log, also after the claim was stored, while the own log has not moved. *)
Pull(p, q) ==
    /\ mode[p] \in {"claiming", "host"} /\ {p, q} \in conn
    /\ Pos(log[p]) = base[p]
    /\ PosBeats(Pos(log[q]), Pos(log[p]))
    /\ Commit(p, log[q], stored[q])
    /\ UNCHANGED <<mode, auth, inc, base, conn, submitted>>

Store(p) ==
    /\ mode[p] = "claiming"
    /\ mode' = [mode EXCEPT ![p] = "host"]
    /\ stored' = [stored EXCEPT ![p] = auth[p]]
    /\ UNCHANGED <<log, auth, known, inc, base, conn, outbox, submitted, seen, undone>>

(* The host writes an entry of its own, or the outbox command of a page that follows it. *)
Write(h, c) ==
    /\ mode[h] = "host" /\ Len(log[h]) < MaxLen
    /\ \/ c = 0
       \/ /\ c # 0 /\ c \in outbox[c] /\ c \notin Ids(log[h])
          /\ c = h \/ ({c, h} \in conn /\ mode[c] = "idle" /\ known[c] = auth[h])
    /\ Commit(h, Append(log[h], [a |-> auth[h], id |-> c]), auth[h])
    /\ UNCHANGED <<mode, auth, inc, base, conn, submitted>>

(* answerSync: the rest of a log that contains the follower's, nothing when the host is behind, else a snapshot. *)
Sync(f, h) ==
    /\ mode[f] = "idle" /\ mode[h] = "host" /\ {f, h} \in conn
    /\ auth[h] = known[f]
    /\ LET n == Len(log[f])
           contained == n > 0 /\ n <= Len(log[h]) /\ log[h][n].a = LastAuth(log[f])
           behind == ~PosBeats(Pos(log[h]), Pos(log[f]))
                     /\ ~Beats(auth[h], LastAuth(log[f]))
       IN /\ contained \/ ~behind
          /\ Commit(f, log[h], auth[h])
    /\ UNCHANGED <<mode, auth, inc, base, conn, submitted>>

(* A reload keeps the replica and the outbox, and forgets every beat. *)
Reload(p) ==
    /\ mode' = [mode EXCEPT ![p] = "idle"]
    /\ auth' = [auth EXCEPT ![p] = Null]
    /\ known' = [known EXCEPT ![p] = Best(stored[p], LastAuth(log[p]))]
    /\ UNCHANGED <<log, stored, inc, base, conn, outbox, submitted, seen, undone>>

Cut(pair) ==
    /\ Partitions /\ pair \in conn
    /\ conn' = conn \ {pair}
    /\ UNCHANGED <<log, mode, auth, known, stored, inc, base, outbox, submitted, seen, undone>>

Heal(pair) ==
    /\ pair \notin conn
    /\ conn' = conn \cup {pair}
    /\ UNCHANGED <<log, mode, auth, known, stored, inc, base, outbox, submitted, seen, undone>>

Next ==
    \/ \E p \in Pages : Submit(p) \/ Claim(p) \/ Resume(p) \/ Store(p) \/ Reload(p)
    \/ \E p, q \in Pages : p # q /\ (Learn(p, q) \/ Pull(p, q) \/ Sync(p, q))
    \/ \E h \in Pages, c \in {0} \cup Pages : Write(h, c)
    \/ \E pair \in Pairs : Cut(pair) \/ Heal(pair)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Log matching (authority.ts): two logs with the same authority at one position are equal up to it. *)
LogMatching ==
    \A p, q \in Pages : \A k \in 1..Len(log[p]) :
        k <= Len(log[q]) /\ log[p][k].a = log[q][k].a
            => SubSeq(log[p], 1, k) = SubSeq(log[q], 1, k)

(* The host deduplicates by command id: no log holds a command twice. *)
NoDuplicate ==
    \A p \in Pages : \A j, k \in DOMAIN log[p] :
        j # k /\ log[p][j].id # 0 => log[p][j].id # log[p][k].id

(* A command that its sender saw in the log and that is gone was reported as undone. *)
LossReported == \A p \in Pages : seen[p] \subseteq Ids(log[p]) \cup undone[p]

(* A sent command is in the own log, still in the outbox, or reported as undone. *)
NotLost == \A p \in submitted : p \in Ids(log[p]) \cup outbox[p] \cup undone[p]

(* An "Undone" notice stays true: the command does not come back into the sender's log. *)
UndoneStaysTrue == \A p \in Pages : undone[p] \cap Ids(log[p]) = {}

(* A diagnostic, not a requirement: no command is ever undone. *)
NeverUndone == \A p \in Pages : undone[p] = {}

(* The host authorities a page knows never get worse (election.ts header). *)
KnownGrows == [][\A p \in Pages : ~Beats(known[p], known'[p]) \/ Reload(p)]_vars
=============================================================================
