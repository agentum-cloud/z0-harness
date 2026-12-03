# Defect patterns of AI-written Lean models

These recurred across several independent reviews of one body of proofs (contract and accounting models, about 600
theorems). None of them was a wrong proof. Each was a true theorem that said less than it seemed to.

## 1. The model lacks the thing the theorem is about

- A law about "who may do what" in a model with no actor: the actor was just an argument passed along. The honest
  fixes are to put the actor in the model or to rename the law to what it proves (every call passes a registered gate).
- A law about emitted events in a model where the event identifier is chosen by the program. Two real operations and
  one duplicate delivery look the same, so "exactly once" cannot tell them apart. The identifier must come from a
  counter inside the transaction, and the law must prove that.
- A law about a result or an event where the machine has no outputs, so a change of result is not excluded.

## 2. The definition already contains the theorem

A refinement theorem for an extension that is defined as the base machine conjoined with extra rules: the proof is
the first projection. Define the extension on the program syntax (the base body wrapped in a read and a guard), define
the accepted shape as a decidable syntactic predicate, and prove that the shape implies the semantic property. Then
the theorem has content, and "only" in "only extensions are accepted" means something.

## 3. The hypothesis is satisfied only by the identity

A substitution law with hypotheses (same tables, same invariant, same dependencies) so strong that the only instance
replaces a module with itself. Ask for one instance where the body changes. If none exists, weaken the hypotheses
until one does and see what breaks.

## 4. The control proves nothing

A negative control must fail for the stated reason. Typical weak controls:

- a conjunct that is also true after the correct operation (the "foreign party is refused" check, true after the owner
  has acted too);
- a state built by hand to be wrong, with no step relation that reaches it;
- a crash modelled as two hand-ordered steps. Fine for two writes, and the docstring should say it is hand-built and
  why two orders suffice.
- a control that refutes a weaker rival. The rejected alternative is modelled with a second, unrelated weakness (an
  optional tag instead of a mandatory derived one), so the control shows that weakness and not that the alternative
  fails. Build the strongest form of the rejected alternative and check that it also breaks. A control that fails by
  definition is the same defect: the reading it uses is defined through the very thing it claims to need.
- a control refused twice over. A step with several conjuncts is refused by an earlier one (the actor may not act at
  all, the date is out of range), so dropping the conjunct the control is named for changes nothing. For each conjunct,
  build an instance that meets every other conjunct and fails this one only, and drop the conjunct in a scratch copy to
  see the control break.

## 5. Fuel or depth that makes everything hold

A bounded evaluator where running out of fuel is a refusal makes every safety theorem true at fuel zero. Prove
adequacy: past the depth of the call graph the result stops changing, so a theorem about the bounded run is a theorem
about the unbounded one.

## 6. Parallel notions with no bridge

An interface-level ordering (what a version provides and requires) next to a contract-level ordering (what a proof
uses), with a lemma that gives two pointwise facts and no map between them. State plainly which one the main theorem
uses, or build the map.

## 7. Idealised arithmetic

A split proved over the rationals while the implementation computes `numerator * n / denominator` on integers. State
and prove it over naturals, and prove that the floor of the rational equals the integer division.

## 8. Assumptions that only the implementation can make true

Not defects, but they must be written where the implementer will read them. Typical list: the commit is atomic, a
callee's failure poisons the whole transaction, modules reach each other only through generated handles, foreign-key
actions and triggers count as writes, the clock and fresh ids enter as inputs, dedup rows outlive the last retry.
Each item becomes a conformance test on the implementation, ideally generated from the model's own cases.

## 9. The report of a deviation contradicts the code

The author says a hypothesis is "not needed", or that a control "cannot be built as stated", and the code still uses
the hypothesis, or the control builds. Read the deviation list first and check each claim against the statements by
line number. A deviation that is right is valuable (the author found a flaw in the plan); one that is wrong hides a gap.

## 10. Half of a law is modelled

Writes are confined to a module's own tables and reads are not, or the reverse. Ask of every "encapsulation" or
"isolation" law: which of read, write, call, emit and time does the model contain? The missing ones are not covered.

## 11. A safety claim sold as compatibility

An ordering on versions whose conformance relation always allows refusal: a new version that refuses more passes, and
callers that needed success are starved. The order is a safety claim, not liveness. Say so in the docstring, and name
what would have to be added to claim liveness.

## 12. A checker next to the model, not proved against it

A linter or evaluator that reports the same violations the theorems talk about, but is not proved sound against the
model. It is useful, and it is not a proof. Mark it as a test oracle, and prove soundness only for the part the
theorems actually rely on.

## 13. A mechanical check that fails open

A check script that swallows an error and reports success: an unknown base ref that lists no files, a failed `git diff`
piped into `grep ... || true`, a path with a space that is quoted by git and no longer matches, a listed path skipped
because it is not a regular file. Every mechanical check must fail on an unknown ref, a failed listing or an odd path,
and when it finds nothing to check it must say how many it checked.

## 14. The oracle does not exercise the fix

Test cases generated from a model hard-code the parameter that a fix introduced (an actor fixed at 0, ids chosen by
the program, a single hop). A fixed model then passes the old tests and an implementation that ignores the parameter
passes the new ones. For every theorem or fix, ask for a case that fails if the implementation drops it, and make the
case generator fail when a theorem label it cites no longer exists or when it ran zero cases.

The same gap opens when the executable model reads a subset of what the law quantifies over. The law holds for every
journal, but the executable query counts only one kind of entry: entries from a two-phase capture or from a reversal
are skipped or take free values, so the cases pass while the law fails in the executor. For every kind of entry the
machine can write, ask for a case whose reading includes it.

A third form: the cases cite an admission or a permission theorem, but the case format can only run the evaluator, so
each case reads a value after an append and never runs the check itself. An implementation with no check passes them
all. Give the check a computable mirror and a bridge theorem (`mirror = true ↔ the Prop`), and generate the cases from
the mirror. Then audit the cases as the controls are audited: re-implement the rule outside the prover, drop one clause
at a time, and confirm that each clause flips at least one case. A refusal case that another clause also refuses tests
nothing about its own clause.

## 15. An idealisation that contradicts a design rule

The model makes ids unique with a counter row, which under serializable isolation is a hot row every emitter
conflicts on, while the system's rule is that no global lock may stand in for isolation. State the law abstractly
(a source that never returns an id twice), so any mechanism that satisfies it, such as a sequence or a time-ordered
UUID, fits, and the model does not smuggle in the very thing the design forbids.

## 16. A free variable that should be bound

A permission check takes an arbitrary capability instead of the one that belongs to the command being run, so a grant
for any capability satisfies the law for any command. Look for universally quantified identifiers that the statement
needs to connect to something else.

## 17. A guard that re-implements the parser of the system it protects

A check that reads a statement, a path or a token with its own small parser and decides what the protected system
will do with it. Every difference between the two parsers is a bypass: a comment that ends at `\r` in one and at
`\n` in the other, an identifier character one of them does not know, a quote style one of them skips, an empty
statement one of them drops. Let the protected system decide what it can decide (send one statement at a time so
the database refuses a second one itself), shrink the guard to the least it must read, and make it refuse anything
it does not fully understand.

## 18. A carried-over law about a state component the new mode never moves

An extension wraps the base machine and routes one operation (a period close, say) to its own new state. The base
invariant about the old component (a global ceiling) still holds, because nothing in the extended mode raises that
ceiling, and the carried theorem is true and says nothing. The property that matters (balances as of a closed
per-scope ceiling never change) is not stated anywhere. In the extended mode, ask whether any step still changes what
the carried law is about. If none does, state the law about the new component and keep the old one only as a
corollary.

## 19. The name promises an algorithm the statement does not use

A theorem named for a policy (oldest-first allocation) quantifies over any allocation, and the policy appears only in
an example. The statement is true for the opposite policy too. Prove the same statement for the opposite policy: if it
goes through unchanged, the name is a claim the theorem does not make. State it on the policy's function, or rename it
to the general fact it proves.

## 20. An instance renamed as a new law

An old theorem applied with a substitution and given a name that claims a stronger property (a per-scope total) than
the instance shows. The new name is the whole of the difference. Ask what the new theorem proves that the old one
applied to the same arguments does not. If nothing, delete it or name it for what it is.

## 21. A constant in the model that the system versions

The model has one global mapping or parameter (a rate table, a rule set) while the system changes it per release, so
the law silently assumes that old records were written under today's parameter. Index the parameter by the version
carried on each record, or state the law per version segment, and list the version field among the assumptions the
implementation must keep.

## 22. An exemption set tested only by the shapes it exempts

A recognizer decides which rules a mode may waive, and the tests only show that the intended shapes are recognized.
Widen the recognizer to accept a rule that must never be waived and every theorem still compiles. Add a negative
control: a world where a rule outside the set applies and stays enforced in the waiving mode, so an over-broad
recognizer fails a proof.

## 23. A category defined by negation while the system has a third kind

The model says "a person" as "not an agent" (or any category as the complement of one other), while the system has a
third kind (a service principal, a module identity) that is neither. Laws about persons then count the third kind on
the wrong side. Model the kind directly, or add a world guarantee that excludes the third kind from the places the law
quantifies over, and add a case for it in the conformance replay.

## 24. A noninterference law whose agreement relation is narrower than the promise

A plan promises that several cases look the same to an observer (deleted, unreadable, nonexistent, missing a version),
and the law proves "equal output in any two worlds that agree". If the agreement relation still separates two of those
cases, the law is silent about them, and an implementation that marks one of them passes. For every pair of cases the
plan calls indistinguishable, build the two worlds and check that they agree; if not, widen the relation (define it on
what the observer actually sees) or narrow the promise. The same check applies to the negative controls: a control's
world pair must satisfy the relation, or it cannot break the law and tests nothing.

## 25. A negative law without its positive half

"Operation X restores nothing that ended" holds for an X that ends everything, and the same proof goes through,
because the law only says that a set never shrinks. When an operation is meant to give something back (a lift, a
resume, an unlock), ask for the complement as well: X restores exactly what was held back and nothing else. Use the
degenerate operation (one that destroys everything, or does nothing) as the control; the pair of laws must refuse it.

## 26. A chain grammar that misses a real base case

A bound is proved by induction over a grammar of chain shapes, and one real way a chain begins (a base that is itself a
delegated or derived node, with ancestors of its own) is not a base case of the grammar. The theorem is then silent
about such chains rather than false, so no counterexample shows up. List every way the system can start a chain and
check that each one is a base case, or state the bound with an offset for the depth of the base.

## 27. A witness with constant labels

A control is built from a chain in which every node has the same subject, owner or label. It can show a graph fact (the
walk is too short to reach the root) but not the consequence the law is about (a labelled node is missed and a
decision changes). Where the consequence depends on the labels, give the witness distinct labels and assert the
consequence itself.

## 28. A well-formedness predicate whose clauses nothing consumes

A recogniser (`Checked`, `WellFormed`, `Valid`) is a conjunction, and the headline laws assume it. Some of its clauses
are used by no theorem and refuted by no control, so the file says the system checks them while nothing depends on
the check. Replace each clause with `True` in a scratch copy, one at a time: if the file still compiles, that clause
has no consumer. Ask for one law that uses each clause and one control that breaks without it.

## 29. A sentinel whose "never collides" is only a docstring

A model writes a reserved value (no error, null, an engine's own code) and says in prose that it cannot equal a real
value. Mutate the sentinel to a value that does collide, such as a reserved code another path uses: if the file still
compiles, the property is unproved. Also check the case where one writer holds two roles on the same variable (an
output and an error key in one slot), where the sentinel and a real value can meet. Ask for an inequality lemma, one law
that consumes it, and a well-formedness clause that keeps the two roles apart.

## 30. An invariant whose witness is not tied to the start

"There exists an initial value such that the current value agrees with it on these coordinates" holds of every state:
take the current values as the witness. The weakening test can still look killed, because the proof happens to use the
clause while the statement does not need it. Instantiate the claim on the control's own bad state; if it still holds,
the statement is vacuous. Index the reachability relation by its start state and state the invariant against that
start, not against an existential.

## 31. Per-loop counters that nothing resets

A specification bounds each loop by its own count ("at most N passes, counted again each time the enclosing loop
re-enters"), and the model keeps one counter per loop for the whole run. The model's bound is then a sum, while the
specification's is a product, and a nested loop gets its count once per run instead of once per outer pass. Compare
the lifetime of each counter in the model with the lifetime the specification gives it, and probe a nested instance:
the inner loop must run its count on every outer pass.

## 32. Every clause consumed, none controlled

The weakening test of pattern 28 passes: each clause of a recogniser is used by some theorem, so replacing it with
`True` breaks the build. But no case shows a bad instance of any clause, so nothing in the files says what the clause
excludes, and a theorem that is true for a weaker reason would go unnoticed. For each clause, build an instance that
fails that clause only and show the conclusion the theorem forbids holding for it.

## 33. A certificate that cannot express the use it exists for

A well-formedness certificate (definedness, typing, initialisation) is sound and every clause is consumed, yet it
is too coarse to accept the programs it exists to allow: a path-insensitive analysis never sees a value defined after
the guard that tests it. Every program it accepts is safe because almost none is accepted. Test the recogniser with
one program that does the thing the system must allow (read a step's result under its success guard) and require it
to be accepted.

## 34. A relation that drops a component an earlier guarantee depended on

A replacement relation (compatible release, refinement, upgrade) compares some components of an entry and ignores
one that an earlier law's guarantee rests on, so a related replacement can break that guarantee while every new law
holds. For each guarantee the relation must preserve, prove the preservation, or add the missing component to the
relation and build a control that changes only that component.

## 35. A control whose "only this clause fails" conjunct is vacuous

A control meant to show that one clause alone blocks the conclusion is written `not A ∧ (A → P) ∧ not Goal`. Given
`not A`, the middle conjunct holds for every `P`, so it proves nothing; its proof is often just `absurd`. The world can
then fail a second clause as well, and the control would still pass with the clause under test deleted. State the
other clauses outright (each holds in the control's world) instead of an implication from the failing one, and check
with a mutant that removes the clause under test.

## 36. A disjunction exercised on one side only

A definition is a disjunction (a change of this component or of that one), and every control and example takes the
same side. Reducing the definition to that side builds green, so the other side is never shown to matter. Give each
disjunct its own control that takes only that side.

## Order of work that kept reviews short

1. Author states the plan's laws in plain words before proving.
2. Author proves, adds a negative control and a satisfiability example per law.
3. Mechanical checks (section 1 of the skill).
4. Independent review by commit. Author fixes by the root. Same reviewer re-checks.
5. Only then merge, and generate implementation test cases from the model.
