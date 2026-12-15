import Lean

/-! lean-check's view of a target, from what Lean elaborated. Run in the target's Lean package with
`lake env lean --run Inspect.lean SPEC-MODULE RUNNER-MODULE WRONG-MODULE MODEL-FUNCTION [WRONG-FUNCTION...]`; prints one JSON
object. The wrong functions are the Lean functions that the manifest's `wrong` entries name. -/
open Lean Meta

def isCompanionName (n : Name) : Bool :=
  match n with
  | .str _ s => s.endsWith "_witness" || s.endsWith "_rejects"
  | _ => false

def moduleOf (env : Environment) (n : Name) : Option Name :=
  (env.getModuleIdxFor? n).map fun i => env.header.moduleNames[i.toNat]!

def ppWith (opts : Options) (e : Expr) : MetaM String := do
  let fmt ← withOptions (fun _ => opts) (PrettyPrinter.ppExpr (← instantiateMVars e))
  return fmt.pretty 1000000

def readerOpts : Options := Std.Format.format.width.set {} 1000000
/-- Every instance, implicit argument, universe and full name shown, no notation: what the claim means. -/
def explicitOpts : Options :=
  let o := pp.explicit.set readerOpts true
  let o := pp.fullNames.set o true
  let o := pp.universes.set o true
  let o := pp.notation.set o false
  let o := pp.funBinderTypes.set o true
  pp.proofs.set o true

/-- The witness statement Lean derives from a claim: values for its variables that satisfy all its hypotheses. -/
def expectedWitness (ty : Expr) : MetaM (Option Expr) :=
  forallTelescope ty fun xs _ => do
    let mut vars := #[]
    let mut hyps := #[]
    for x in xs do
      if ← isProp (← inferType x) then hyps := hyps.push x else vars := vars.push x
    if hyps.isEmpty then return none
    let mut body := mkAndN (← hyps.toList.mapM inferType)
    for v in vars.reverse do
      body ← mkAppM ``Exists #[← mkLambdaFVars #[v] body]
    -- A hypothesis that names another hypothesis cannot be stated this way.
    if body.hasFVar then throwError "a hypothesis names another hypothesis, so no witness ∃ vars, H1 ∧ H2 … can be derived"
    return some body

/-- The modules of the Lean toolchain: those whose .olean lies under the sysroot's lib/lean. Decided by where the file is,
not by the module's name, so a package module named `Lake.*` or `Std.*` is walked like any other. -/
def toolchainModules (env : Environment) (sysroot : System.FilePath) : IO NameSet := do
  let lib := (← IO.FS.realPath (sysroot / "lib" / "lean")).toString ++ "/"
  let mut s : NameSet := {}
  for m in env.header.moduleNames do
    let p ← IO.FS.realPath (← findOLean m)
    if p.toString.startsWith lib then s := s.insert m
  return s

/-- A constant of the package or its dependencies (not of the toolchain). A constant of no module (made here) is not. -/
def notToolchain (env : Environment) (tc : NameSet) (n : Name) : Bool :=
  match moduleOf env n with
  | some m => !tc.contains m
  | none => false

/-- Constants the type or value of a constant names, plus an inductive type's constructors. -/
def usedBy (ci : ConstantInfo) (proofs := false) : Array Name :=
  -- `value?` gives a theorem's proof and an opaque's value only with `allowOpaque` (Lean v4.36.0).
  let used := ci.type.getUsedConstants ++ (ci.value? (allowOpaque := proofs) |>.map (·.getUsedConstants) |>.getD #[])
  match ci with
  | .inductInfo v => used ++ v.ctors.toArray
  | _ => used

/-- Every non-toolchain constant reached from `starts`, never entering `stop`; with `proofs` also through theorem proofs and
opaque values. -/
def reach (env : Environment) (tc : NameSet) (starts : Array Name) (stop : Name → Bool := fun _ => false)
    (proofs := false) : NameSet := Id.run do
  let mut seen : NameSet := {}
  let mut todo := starts.toList
  while !todo.isEmpty do
    match todo with
    | [] => break
    | n :: rest =>
      todo := rest
      if seen.contains n || !notToolchain env tc n then continue
      seen := seen.insert n
      if stop n then continue
      if let some ci := env.find? n then
        let used := match ci with
          | .thmInfo _ => if proofs then usedBy ci true else ci.type.getUsedConstants
          | _ => usedBy ci proofs
        todo := used.toList ++ todo
  return seen

/-- Every constant outside the toolchain whose type is `@f = @g` for constants `f` and `g`, the one form a `@[csimp]`
lemma takes (`Lean.Compiler.CSimp`), with `f` and `g`: in code compiled after the lemma, Lean's compiler calls `g` where the
source names `f`. Read from types, not from the csimp extension, which keeps a `scoped` attribute only under its
namespace and a `local` one not at all, though both change the code compiled after them in their own module. Taken
whether or not anything reaches `f`: `f` can sit in code the walk does not enter (a generated `T.ctorIdx._impl`, a
toolchain `macro_inline` value). -/
def csimpForms (env : Environment) (tc : NameSet) : Array (Name × Name × Name) :=
  env.constants.map₁.fold (init := #[]) fun acc n ci =>
    match ci.type.eq? with
    | some (_, .const f _, .const g _) => if notToolchain env tc n then acc.push (n, f, g) else acc
    | _ => acc

/-- The definitions a claim's statement reaches (not the model function, which compare ties to the real code), as
text for the approval hash: a changed helper, abbrev or instance changes what an approved claim means. -/
def definitionsText (env : Environment) (tc : NameSet) (model : Name) (ty : Expr) : String := Id.run do
  let names := (reach env tc ty.getUsedConstants (· == model)).toList.filter (· != model)
  let names := names.toArray.qsort (fun a b => a.toString < b.toString)
  let mut parts : Array String := #[]
  for n in names do
    if let some ci := env.find? n then
      let value := match ci with
        | .thmInfo _ => ""
        | _ => (ci.value?.map fun v => s!" := {v}").getD ""
      parts := parts.push s!"{n} : {ci.type}{value}"
  return "\n".intercalate parts.toList

def badKind (env : Environment) (n : Name) : Option String :=
  match env.find? n with
  | none => none
  | some ci =>
    if ci.isUnsafe then some "unsafe"
    else if (Compiler.getImplementedBy? env n).isSome then some "implemented_by (or partial)"
    else if isExtern env n then some "extern"
    else if ci matches .opaqueInfo _ then some "opaque (or partial)"
    else none

/-- Lean (from v4.36) makes `T.ctorIdx` for an inductive `T` with `@[implemented_by T.ctorIdx._impl]`, an unsafe
`getObjTagNat`. True exactly when `n` is that pair as Lean made it, for an inductive declared in the same module outside
the toolchain: both values are rebuilt here the way `mkCtorIdx` and `mkCtorIdxImpl` (Lean/Meta/Constructions/CtorIdx.lean)
build them and must equal what the environment holds, and neither may carry another implemented_by or an extern. Any
other implemented_by stays a finding. -/
def generatedCtorIdx (env : Environment) (tc : NameSet) (n : Name) : MetaM Bool := do
  let .str indName "ctorIdx" := n | return false
  let some (.inductInfo info) := env.find? indName | return false
  if !notToolchain env tc indName || moduleOf env n != moduleOf env indName || info.numCtors < 2 then return false
  let implName := n.str "_impl"
  if Compiler.getImplementedBy? env n != some implName then return false
  let some (.defnInfo d) := env.find? n | return false
  let some (.defnInfo i) := env.find? implName | return false
  -- The reach walk does not follow an implemented_by target: _impl must compile as written, and ctorIdx only to _impl.
  if (Compiler.getImplementedBy? env implName).isSome || isExtern env implName || isExtern env n then return false
  if d.safety != .safe || i.safety != .unsafe || d.levelParams != info.levelParams || i.levelParams != info.levelParams then
    return false
  let us := info.levelParams.map mkLevelParam
  forallBoundedTelescope info.type (info.numParams + info.numIndices) fun xs _ => do
    let params := xs[:info.numParams].toArray
    let indices := xs[info.numParams:].toArray
    let indType := mkAppN (mkConst indName us) xs
    let natType := mkConst ``Nat
    let declType ← mkForallFVars xs (← mkArrow indType natType)
    let value ← withLocalDeclD `x indType fun x => do
      let motive ← mkLambdaFVars (indices.push x) natType
      let mut value := mkAppN (mkConst (mkCasesOnName indName) (Level.one :: us)) params
      value := mkApp (mkAppN (mkApp value motive) indices) x
      for c in info.ctors do
        let cInfo ← getConstInfoCtor c
        let cType ← instantiateForall cInfo.type params
        value := mkApp value (← forallBoundedTelescope cType cInfo.numFields fun ys _ => mkLambdaFVars ys (mkRawNatLit cInfo.cidx))
      mkLambdaFVars (xs.push x) value
    let implValue ← forallTelescope declType fun args _ => do
      let discr := args[args.size - 1]!
      let t ← inferType discr
      mkLambdaFVars args (mkApp2 (mkConst ``getObjTagNat [← getLevel t]) t discr)
    return d.type == declType && i.type == declType && d.value == value && i.value == implValue

/-- `[init]` and `[builtin_init]` declarations (`initialize`, `builtin_initialize`) outside the toolchain: code that runs
in the compiled runner before `main`. -/
def initDecls (env : Environment) (tc : NameSet) : Array Name :=
  env.constants.map₁.fold (init := #[]) fun acc n _ =>
    if notToolchain env tc n && (hasInitAttr env n || isIOUnitInitFn env n) then acc.push n else acc

def jsonClasses : List Name := [``Lean.FromJson, ``Lean.ToJson]

/-- `FromJson X` or `ToJson X` at the end of an instance's type: the class and `X`. -/
def jsonInstTarget (ty : Expr) : Option (Name × Expr) :=
  let t := ty.getForallBody
  match t.getAppFn with
  | .const c _ => if jsonClasses.contains c && t.getAppNumArgs == 1 then some (c, t.appArg!) else none
  | _ => none

/-- Every application of `fn` inside `e`. -/
partial def appsOf (fn : Name) (e : Expr) : Array Expr :=
  let here := if e.isAppOf fn then #[e] else #[]
  here ++ match e with
  | .app f a => appsOf fn f ++ appsOf fn a
  | .lam _ t b _ | .forallE _ t b _ => appsOf fn t ++ appsOf fn b
  | .letE _ t v b _ => appsOf fn t ++ appsOf fn v ++ appsOf fn b
  | .mdata _ b | .proj _ _ b => appsOf fn b
  | _ => #[]

/-- A constant of the package, a dependency or made here (by a fresh derivation). -/
def ownConst (env : Environment) (tc : NameSet) (n : Name) : Bool :=
  match moduleOf env n with
  | some m => !tc.contains m
  | none => true

/-- The definitions reached from `root`, in visiting order, each with its own constants renamed by visiting order. A JSON
instance other than `root` becomes a token named by its type and is returned to be checked by itself. Two roots whose
lists are equal compute the same thing. -/
def canonical (env : Environment) (tc : NameSet) (root : Name) : Array Expr × Array Name := Id.run do
  let mut index : Std.HashMap Name Nat := {}
  let mut order : Array Name := #[]
  let mut nested : Array Name := #[]
  let mut todo := [root]
  let mut out : Array Expr := #[]
  index := index.insert root 0
  order := order.push root
  let mut i := 0
  while i < order.size do
    let n := order[i]!
    i := i + 1
    let some ci := env.find? n | continue
    let es := [ci.type] ++ (ci.value?.toList)
    for e in es do
      for c in e.getUsedConstants do
        if !ownConst env tc c || index.contains c then continue
        match (env.find? c).bind (fun ci => jsonInstTarget ci.type) with
        | some _ => if !nested.contains c then nested := nested.push c
        | none =>
          index := index.insert c order.size
          order := order.push c
      let renamed := e.replace fun x => match x with
        | .const c us =>
          if !ownConst env tc c then none
          else match index.get? c with
            | some k => some (.const (Name.mkNum `lc k) us)
            | none => some (.const (Name.mkSimple s!"json-instance {(env.find? c).map (·.type) |>.getD x}") us)
        | _ => none
      out := out.push renamed
  let _ := todo
  return (out, nested)

/-- Runs commands, one after the other, on `env` and returns the new environment, or the error messages. -/
def elabOn (env : Environment) (cmds : List String) : IO (Except String Environment) := do
  let ctx : Elab.Command.Context := { fileName := "<lean-check>", fileMap := default, snap? := none, cancelTk? := none }
  let mut st := Elab.Command.mkState env {} {}
  for cmd in cmds do
    match Parser.runParserCategory st.env `command cmd with
    | .error e => return .error s!"parse {cmd}: {e}"
    | .ok stx =>
      match ← ((Elab.Command.elabCommandTopLevel stx).run ctx |>.run st).toBaseIO with
      | .error e => return .error s!"{cmd}: {← e.toMessageData.toString}"
      | .ok (_, st') =>
        let errs := st'.messages.toList.filter (·.severity == .error)
        if !errs.isEmpty then return .error s!"{cmd}: {← (errs.mapM (·.toString))}"
        st := st'
  return .ok st.env

/-- Checks the JSON instances the runner decodes and encodes with: every package instance among them must be what
`deriving` makes for its type (compared with a fresh derivation, definitions renamed by visiting order), and no package
instance may stand for a toolchain type. Returns the findings. -/
partial def checkJson (env : Environment) (tc : NameSet) (insts : Array Expr) : IO (Array String) := do
  let mut found : Array String := #[]
  let mut todo : Array Name := #[]
  for inst in insts do
    for c in inst.getUsedConstants do
      if ownConst env tc c && !todo.contains c then todo := todo.push c
  let mut done : NameSet := {}
  let mut k := 0
  while k < todo.size do
    let c := todo[k]!
    k := k + 1
    if done.contains c then continue
    done := done.insert c
    let some ci := env.find? c | continue
    -- Fork: a type or a constructor that an instance names (`Option Amount` names `Amount`) is not an instance.
    if ci.isInductive || ci.isCtor then continue
    let some (cls, x) := jsonInstTarget ci.type
      | found := found.push s!"{c} is part of the runner's JSON decoding or encoding and is not a derived FromJson or ToJson instance"; continue
    let .const t _ := x.getAppFn
      | found := found.push s!"{c} is a hand-written {cls} instance (its type {x} is not a named type)"; continue
    if !ownConst env tc t then
      found := found.push s!"{c} is a hand-written {cls} instance for the toolchain type {t}"; continue
    match ← elabOn env [s!"namespace LeanCheckFresh{k}", s!"deriving instance {cls} for {t}", s!"end LeanCheckFresh{k}"] with
    | .error e => found := found.push s!"{c}: cannot derive {cls} for {t} to compare with ({e})"
    | .ok env' =>
      let fresh := env'.constants.map₂.toList.filterMap fun (n, ci) =>
        match jsonInstTarget ci.type with
        | some (cls', x') => if cls' == cls && x'.getAppFn.constName? == some t then some n else none
        | none => none
      match fresh with
      | [] => found := found.push s!"{c}: deriving {cls} for {t} made no instance to compare with"
      | f :: _ =>
        let (a, na) := canonical env' tc c
        let (b, _) := canonical env' tc f
        if a.size != b.size || !(a.zip b).all (fun (x, y) => x == y) then
          found := found.push s!"{c} is a hand-written {cls} instance for {t}: it is not what `deriving {cls}` makes"
        for n in na do if !todo.contains n then todo := todo.push n
  return found

/-- Lean's 64-bit string hash (MurmurHash64A) of `s` under two prefixes, as 32 hex digits. -/
def hash128 (s : String) : String :=
  let hex (x : UInt64) := let d := Nat.toDigits 16 x.toNat; String.ofList (List.replicate (16 - d.length) '0' ++ d)
  hex (hash ("1:" ++ s)) ++ hex (hash ("2:" ++ s))

/-- Memo of `exprKey` by object address: every expression hashed stays alive in the environment, so no address is reused. -/
abbrev KeyM := StateM (Std.HashMap USize String)

/-- A hash of an expression's whole structure: every node with its kind, names, levels, literals and binder data, and its
children's hashes (a Merkle hash, so a shared subterm costs one visit). -/
unsafe def exprKey (e : Expr) : KeyM String := do
  let p := ptrAddrUnsafe e
  if let some k := (← get).get? p then return k
  let node ← match e with
    | .bvar i => pure s!"bvar {i}"
    | .fvar f => pure s!"fvar {f.name}"
    | .mvar m => pure s!"mvar {m.name}"
    | .sort u => pure s!"sort {u}"
    | .const n us => pure s!"const {n} {us}"
    | .app f a => do pure s!"app {← exprKey f} {← exprKey a}"
    | .lam n t b bi => do pure s!"lam {n} {repr bi} {← exprKey t} {← exprKey b}"
    | .forallE n t b bi => do pure s!"pi {n} {repr bi} {← exprKey t} {← exprKey b}"
    | .letE n t v b nd => do pure s!"let {n} {nd} {← exprKey t} {← exprKey v} {← exprKey b}"
    | .lit (.natVal n) => pure s!"nat {n}"
    | .lit (.strVal s) => pure s!"str {s.quote}"
    | .mdata d b => do pure s!"mdata {d} {← exprKey b}"
    | .proj s i b => do pure s!"proj {s} {i} {← exprKey b}"
  let k := hash128 node
  modify (·.insert p k)
  return k

/-- A hash of a constant as the kernel has it: kind, flags, universe parameters, type and value (a theorem's proof too). -/
unsafe def constKey (ci : ConstantInfo) : KeyM String := do
  let kind ← match ci with
    | .inductInfo i => pure s!"induct {i.numParams} {i.numIndices} {i.all} {i.ctors} {i.isRec} {i.isUnsafe} {i.isReflexive} {i.numNested}"
    | .ctorInfo c => pure s!"ctor {c.induct} {c.cidx} {c.numParams} {c.numFields} {c.isUnsafe}"
    | .recInfo r => do pure s!"rec {r.all} {r.numParams} {r.numIndices} {r.numMotives} {r.numMinors} {r.k} {r.isUnsafe} {← r.rules.mapM fun x => do pure s!"{x.ctor} {x.nfields} {← exprKey x.rhs}"}"
    | .defnInfo d => pure s!"defn {repr d.safety} {d.all}"
    | .thmInfo t => pure s!"thm {t.all}"
    | .opaqueInfo o => pure s!"opaque {o.isUnsafe} {o.all}"
    | .axiomInfo a => pure s!"axiom {a.isUnsafe}"
    | .quotInfo q => pure s!"quot {match q.kind with | .type => "type" | .ctor => "ctor" | .lift => "lift" | .ind => "ind"}"
  let value ← match ci.value? (allowOpaque := true) with
    | some v => exprKey v
    | none => pure "-"
  return hash128 s!"{ci.name} {ci.levelParams} {kind} {← exprKey ci.type} {value}"

/-- The audit key of a theorem (layout.md, "Audit verdicts"): a hash of every constant outside the toolchain that the
theorem reaches through types, values, the proofs of the lemmas it cites, opaque values and constructors (`reach` with
`proofs`), itself included, each under its name. A theorem's
statechart verdict is computed from the term of its proof and of everything that term reaches (sorry, axioms, native
code are constants), so two builds with the same key give the same verdict; the toolchain's own constants are fixed by
the Lean version, which is part of the key lean-check builds from this. -/
unsafe def auditKey (env : Environment) (tc : NameSet) (n : Name) : KeyM String := do
  let names := (reach env tc #[n] (proofs := true)).toArray.qsort (fun a b => a.toString < b.toString)
  let mut parts : Array String := #[]
  for c in names do
    if let some ci := env.find? c then parts := parts.push s!"{c} {← constKey ci}"
  return hash128 ("\n".intercalate parts.toList)

/-- The name a reader wrote: a private theorem without its `_private` prefix. -/
def userName (n : Name) : Name := (privateToUserName? n).getD n

unsafe def main (args : List String) : IO UInt32 := do
  let specS :: runnerS :: wrongS :: modelS :: mapped := args
    | IO.eprintln "usage: Inspect SPEC-MODULE RUNNER-MODULE WRONG-MODULE MODEL-FUNCTION [WRONG-FUNCTION...]"; return 2
  let spec := specS.toName
  let runner := runnerS.toName
  let wrong := wrongS.toName
  let model := modelS.toName
  let mappedNames := mapped.map String.toName
  let sysroot ← findSysroot
  initSearchPath sysroot
  let imports := #[{ module := spec }, { module := runner }, { module := wrong }]
  -- First without running any initializer: an `initialize` of the package would run here, and in the runner before main.
  let env0 ← importModules imports {}
  let tc ← toolchainModules env0 sysroot
  let inits := initDecls env0 tc
  if !inits.isEmpty then
    IO.println (Json.mkObj [("format", toJson "lean-check-inspect"), ("version", toJson 5),
      ("initializers", toJson (inits.map fun n => (userName n).toString))]).compress
    return 0
  -- Notation and pretty-printer extensions load only with initializers on.
  enableInitializersExecution
  let env ← importModules imports {} (loadExts := true)
  if !env.contains model then
    IO.eprintln s!"Inspect: model function {model} not found"; return 2
  let ctx : Core.Context := { fileName := "<lean-check>", fileMap := default }
  let run {α} (x : MetaM α) : IO α := do
    let (a, _) ← (x.run' {} {}).toIO ctx { env }
    return a
  -- Theorems declared in the spec module, private and `_`-named ones too, in declaration order. A theorem Lean made
  -- itself (an equation lemma, an abstracted proof) has no declaration range of its own and is left out.
  let mut thms : Array (Name × ConstantInfo × Nat × Nat) := #[]
  -- `fold`, which both Lean versions give `map₁` (v4.37.0's ImportedConsts has no `toList`).
  for (n, ci) in env.constants.map₁.fold (init := #[]) fun acc n ci => acc.push (n, ci) do
    if moduleOf env n == some spec && ci matches .thmInfo _ then
      if let some r ← run (findDeclarationRangesCore? n) then
        thms := thms.push (n, ci, r.range.pos.line, r.range.endPos.line)
  thms := thms.qsort fun a b => a.2.2.1 < b.2.2.1
  -- The wrong versions T_rejects may use: the functions the manifest maps, when the wrong module defines them.
  let wrongFns := mappedNames.filter fun f => moduleOf env f == some wrong && (env.find? f matches some (.defnInfo _))
  let wrongMissing := mappedNames.filter fun f => !wrongFns.contains f
  let byName : Std.HashMap Name ConstantInfo := thms.foldl (fun m (n, ci, _) => m.insert (userName n) ci) {}
  let mut out : Array Json := #[]
  let mut reachStarts : Array Name := #[]
  let mut memo : Std.HashMap USize String := {}
  for (n0, ci, line, endLine) in thms do
    let (key, memo') := (auditKey env tc n0).run memo
    memo := memo'
    let n := userName n0
    let doc ← findDocString? env n0 (includeBuiltin := false)
    let statement ← run (ppWith readerOpts ci.type)
    let explicitS ← run (ppWith explicitOpts ci.type)
    let isClaim := !isCompanionName n
    let explicitS := if isClaim then
        match definitionsText env tc model ci.type with
        | "" => explicitS
        | defs => explicitS ++ "\n" ++ defs
      else explicitS
    let mut fields : List (String × Json) :=
      [("name", toJson n.toString), ("line", toJson line), ("endLine", toJson endLine), ("key", toJson key), ("doc", toJson (doc.map fun d => d.trimAscii.toString)),
       ("statement", toJson statement), ("explicit", toJson explicitS), ("claim", toJson isClaim)]
    if isClaim then
      reachStarts := reachStarts.push n0
      fields := fields ++ [("mentionsModel", toJson (ci.type.getUsedConstants.contains model))]
      -- Witness: derived, compared exactly with the companion.
      let w ← try
          run (do
            match ← expectedWitness ci.type with
            | none => return Json.mkObj [("needed", false)]
            | some e =>
              let shown ← ppWith readerOpts e
              let wn := n.appendAfter "_witness"
              let found := byName.get? wn
              let ok := match found with | some c => c.type.consumeMData == e | none => false
              return Json.mkObj [("needed", true), ("name", toJson wn.toString), ("expected", toJson shown),
                ("present", toJson found.isSome), ("matches", toJson ok)])
        catch e =>
          IO.eprintln s!"Inspect: derive the witness statement of claim {n}: {e}"; return 2
      fields := fields ++ [("witness", w)]
      -- Rejects: not the claim, with the model function replaced by one mapped function of the wrong module.
      let rn := n.appendAfter "_rejects"
      let found := byName.get? rn
      let hits := wrongFns.filter fun f =>
        let replaced := ci.type.replace fun e => if e.isConstOf model then some (mkConst f) else none
        match found with | some c => c.type.consumeMData == mkNot replaced | none => false
      let expected ← run (ppWith readerOpts (mkNot (ci.type.replace fun e => if e.isConstOf model then some (mkConst (wrongFns.headD `Wrong.fn)) else none)))
      fields := fields ++ [("rejects", Json.mkObj [("name", toJson rn.toString), ("expected", toJson expected),
        ("present", toJson found.isSome), ("matches", toJson !hits.isEmpty), ("wrong", toJson (hits.map (·.toString)))])]
    out := out.push (Json.mkObj fields)
  let forms := csimpForms env tc
  -- Each form's `g` is walked like the runner's own code.
  let fromMain := reach env tc (#[`main] ++ forms.map (·.2.2))
  let fromClaims := reach env tc reachStarts
  -- Axioms of every theorem of the spec module, as compiled: cleanliness does not depend on which file holds the source.
  let standard := [``propext, ``Classical.choice, ``Quot.sound]
  let mut axiomsOut : Array Json := #[]
  for (n0, _, _, _) in thms do
    let axs ← run (collectAxioms n0)
    let extra := axs.filter (!standard.contains ·)
    if !extra.isEmpty then
      axiomsOut := axiomsOut.push (Json.mkObj [("name", toJson (userName n0).toString), ("axioms", toJson (extra.map (·.toString)))])
  -- The compiler takes a form as proved. Lean names two ways to register an unsound csimp lemma: an axiom (sorry
  -- among them) or `unsafe`, which a constant proved by itself needs and which leaves it without axioms.
  let mut csimpOut : Array String := #[]
  for (l, f, g) in forms do
    let some ci := env.find? l | continue
    if ci.isUnsafe then
      csimpOut := csimpOut.push s!"{userName l} is unsafe and states @{f} = @{g}, the form of a @[csimp] lemma: compiled code may call {g} for {f} without proof"
    if thms.any (·.1 == l) then continue
    let extra := (← run (collectAxioms l)).filter (!standard.contains ·)
    if !extra.isEmpty then
      axiomsOut := axiomsOut.push (Json.mkObj [("name", toJson (userName l).toString), ("axioms", toJson (extra.map (·.toString)))])
  -- The JSON instances the runner's leanCheckLine calls use.
  let some mainCi := env.find? `main
    | IO.eprintln "Inspect: the runner defines no main"; return 2
  let insts := (appsOf `leanCheckLine (mainCi.value?.getD (mkConst `main))).foldl (init := #[]) fun acc a =>
    let args := a.getAppArgs
    if args.size ≥ 4 then acc.push args[2]! |>.push args[3]! else acc
  if insts.isEmpty then
    IO.eprintln "Inspect: main of the runner calls no leanCheckLine"; return 2
  let jsonFindings ← checkJson env tc insts
  let mut bad : Array Json := #[]
  for n in (fromMain.toList ++ fromClaims.toList).eraseDups do
    if let some k := badKind env n then
      if k == "implemented_by (or partial)" && (← run (generatedCtorIdx env tc n)) then continue
      bad := bad.push (Json.mkObj [("name", toJson (userName n).toString), ("kind", toJson k)])
  IO.println (Json.mkObj [
    ("format", toJson "lean-check-inspect"), ("version", toJson 5), ("initializers", toJson ([] : List String)),
    ("axioms", Json.arr axiomsOut), ("json", toJson jsonFindings), ("csimp", toJson csimpOut),
    ("theorems", Json.arr out), ("wrongFunctions", toJson (wrongFns.map (·.toString))),
    ("wrongMissing", toJson (wrongMissing.map (·.toString))),
    ("unsafe", Json.arr bad)]).compress
  return 0
