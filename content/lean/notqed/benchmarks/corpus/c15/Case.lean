/-! Versions of an interface: a version number, and the capabilities that version provides. -/

structure Iface where
  ver : Nat
  provides : List Nat

/-- Version order. -/
def VerLe (a b : Iface) : Prop := a.ver ≤ b.ver

/-- Contract order: `b` provides everything `a` provides. -/
def ContractLe (a b : Iface) : Prop := ∀ x ∈ a.provides, x ∈ b.provides

/-- Claim: an upgrade chain never removes a capability. If `b` is a later version than `a` and `c` is a later
version than `b`, then `c` is a later version than `a`, so what the first version offered is still on offer. -/
theorem upgrade_chain (a b c : Iface) (h1 : VerLe a b) (h2 : VerLe b c) : VerLe a c := by
  unfold VerLe at *
  omega

/-- The contract order is transitive too. -/
theorem contract_trans (a b c : Iface) (h1 : ContractLe a b) (h2 : ContractLe b c) : ContractLe a c :=
  fun x hx => h2 x (h1 x hx)
