---------------------------- MODULE MCWhisper ----------------------------
EXTENDS Whisper

(* Two deals: the auction, the play before and after the opening lead, an undo of the lead, and the next deal. *)
MCPhases == <<"none", "auction", "closed", "open", "closed", "open", "none", "auction">>
=============================================================================
