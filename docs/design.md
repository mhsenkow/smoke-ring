# The Smoke Ring — Design Document

A real-time voxel strategy sim inspired by Larry Niven's *The Integral Trees*.

This document is the canonical design brief. For engineering decisions, load-bearing risks, and implementation detail, see [technical.md](./technical.md). Build in the phase order given in §12.

Names, creatures, and events here are inspired by the setting's concepts (gas torus, tidally-locked trees, orbital folk wisdom). Use original names and content in shipped assets rather than reproducing the novel's text.

---

## 1. One-paragraph pitch

A real-time colony/strategy sim set inside a gas torus orbiting a neutron star: a sky with no ground, where hundred-kilometer trees, floating water spheres, and drifting jungles all obey orbital mechanics disguised as folk wisdom ("East takes you Out, Out takes you West, West takes you In, In takes you East"). The player leads a small tuft tribe on one integral tree and grows — through expansion, migration, diplomacy, and rediscovered ancient technology — toward one of two victories: unify the entire Ring into one managed civilization, or gather enough mass to birth a planet. An ancient ship AI named Kendy, powered by a real LLM, watches from outside the Ring and talks to the player — helpful, knowledgeable, and pursuing an agenda of his own.

---

## 2. Design pillars

1. **The physics is the strategy.** No pathfinding on a plane. Every object drifts on simplified orbital mechanics. Mastering the drift rhyme is the skill curve.
2. **Your base is a living creature.** The tree grows, sickens, drifts, and can die. Colony management and "map" management are the same system.
3. **Graspable scale.** Trees are big enough to landscape and terraform (multi-chunk voxel structures) but small enough to hold in your head — a landmark, not a continent.
4. **AI as character, not gimmick.** The LLM is diegetic: it is Kendy, the ship mind. It reads real game state, gives real advice, negotiates real diplomacy — and the game is fully playable offline with scripted fallbacks.
5. **Readable voxel charm.** Chunky, pixel-textured, palette-driven. Think Minecraft's legibility crossed with the soft floating dreaminess of small aquarium/fish games — everything gently bobbing in an infinite bright sky.

---

## 3. Aesthetic & rendering direction

- **Voxel world, pixel textures.** Blocky geometry, 16×16 px texture atlas, no smoothing. Warm painterly palette: endless pale-blue/gold sky gradient (no skybox horizon — the "ground" is more sky), deep green tuft foliage, bark browns, water spheres rendered as wobbling translucent voxel blobs.
- **No up.** Camera is a free 6-DOF orbit cam with soft auto-leveling to the tree's tidal axis when near a tree. Subtle ambient drift on everything — nothing is ever perfectly still. Particles: pollen, mist streamers, distant flocks of "birds" (fish-like swimmers in air).
- **Scale targets** (voxels; 1 voxel = 1 m nominal):
  - Integral tree: trunk ~600 voxels long, 12–20 voxels thick; each tuft a foliage blob ~80×80×60 voxels with buildable branch terraces. Big enough for landscaping, small enough to fully explore in minutes.
  - Ponds: 10–60 voxel diameter spheres.
  - Jungles: loose 120-voxel cluster-blobs.
  - CARM (ancient spacecraft): ~9×5×5 voxels, a precious relic-vehicle.
- **The integral shape matters.** Tufts bend opposite directions at each end (the ∫ silhouette). This is the game's icon; render distant trees as billboarded ∫ sprites for cheap LOD.

---

## 4. World model & the drift rhyme

### 4.1 Structure

The world is a gas torus (the Ring) around neutron star Voy. Represent it as a curved cylindrical band; the player only ever occupies a local neighborhood ("sector") streamed around them.

Two-layer world representation:

- **Strategic layer:** the whole Ring as ~360 sectors on a circle. Each sector has: gas density, water abundance, flora/fauna richness, faction ownership, drifting-object registry. Cheap to simulate every tick.
- **Tactical layer:** the loaded sector(s) as full voxel space with entities. Objects hand off between layers when they drift across sector borders.

### 4.2 Orbital drift (the whole point)

Use linearized relative orbital motion (Clohessy–Wiltshire / Hill's equations) around a reference circular orbit at the Ring median. This is cheap, stable, and produces exactly the counterintuitive drift the rhyme describes.

Local frame per sector:

- `x` = radially Out (away from Voy)
- `y` = East (direction of orbital motion)
- `z` = axial (along Voy's spin axis, "north/south")

Per physics tick, for every free-floating body:

```
ax = 3·n²·x + 2·n·vy + thrust_x + drag_x
ay = -2·n·vx        + thrust_y + drag_y
az = -n²·z          + thrust_z + drag_z
```

where `n` is the orbital angular rate (tunable constant; suggested `n = 0.02` rad/s game-scale so drift is felt in seconds, not hours). Add mild aerodynamic drag proportional to local gas density so things don't oscillate forever.

**Verify emergent behavior:** thrust East → object rises Out and falls behind (drifts West). That's the rhyme working; write a unit test for it.

### 4.3 Tidal "gravity" on trees

A tree is tidally locked, aligned along `x`. Anything within a tree's volume experiences apparent gravity `g(x) = 3·n²·(x − x_center)` pointing away from the tree's center of mass — i.e., ~1/5 g "down toward the sky" at each tuft, zero at the trunk midpoint.

- Colonists at the **in-tuft** feel down = toward Voy.
- Colonists at the **out-tuft** feel down = away from Voy.

This is free level design: two habitable "grounds" per tree, a zero-g industrial midtrunk, and a terrifying climb between them.

### 4.4 Wind

Constant sector wind blows East-to-West relative to trees (trees orbit at median rate; gas at their tuft radii doesn't). Wind delivers drifting food/objects into tufts (spawn drifting entities upstream), feeds fires, and powers sails. Wind strength scales with distance from Ring median.

---

## 5. The tree as a living base

Each integral tree is an entity with slow-moving vitals — the strategic clock under the colony sim:

| Vital | Range | Effect |
| --- | --- | --- |
| Health | 0–100 | Growth rate; at 0 the tree dies, dries, and becomes a hazard/lumber hulk |
| Hydration | 0–100 | Fed by ponds captured into the tuft "cistern" pockets; drought kills foliage blocks |
| Orbit offset | ± from Ring median | Trees slowly drift; too far In or Out = thinning air, crop failure, eventual tribe death |
| Structural integrity | 0–100 | Overbuilding, fire, and parasites weaken the trunk; at low integrity storms can snap the tree in half (this is the book's inciting disaster — make it a real, dramatic, survivable event: each half tumbles to a new orbit with whoever was on it) |
| Tuft biomass | per-tuft | The food economy's base rate; harvesting foliage voxels lowers it, cultivation raises it |

**Tree husbandry actions:** graft foliage, dig cistern pockets (voxel excavation that stores captured pond water), prune for wind flow, tether ponds, treat parasite infestations (fauna events), and — late game — steer the tree by controlled burns/sail rigs/CARM tugging to correct its orbit or migrate sectors. Migration is a slow, tense set-piece: the whole base is the vehicle.

---

## 6. Colony sim (real-time with pause & 1×/3×/10× speed)

- **Population:** individual colonists (target: 10 at start, ~80–200 per tree max, keep entity budget modest). Traits: long-limbed born-in-fall-line vs. stocky (affects climb speed vs. strength), prehensile-toes trait (tool use while climbing), plus standard sim traits (brave, glutton, dreamer...).
- **Roles** (from the book's tribal structure): Chairman (player avatar/leadership buffs), Scientist (research & cassette decoding — the AI interface role, see §8), Grads, Hunters, Climbers, Cooks, Warriors. Colonists auto-assign by job priorities, RimWorld-style priority grid.
- **Needs:** food, water, sleep, safety, and "weight comfort" — colonists raised in a tuft get anxious in prolonged zero-g and vice versa; creates natural specialization of who crews sky expeditions.
- **Building:** voxel placement on/in the tuft and trunk: huts woven from foliage blocks, rope bridges, wind-mills, smokeless hearths (**FIRE IS EXTREMELY DANGEROUS** — fire spreads through foliage voxels fast, and a burning tuft can doom a tree; make firefighting a core drama loop), lookout perches, harpoon ballistae, spin-gyms, cistern pockets.
- **The daily loop:** hunt drifting prey, tend crops in foliage, catch ponds, craft, raise kids, repair the tree, watch the sky.

---

## 7. Expeditions & the sky economy

Everything valuable moves. The mid-game is learning to intercept.

- **Vehicles:** climbing gear (trunk travel), gossamer wings & jet pods (short free-fall jaunts), rope-and-harpoon rigs (pond capture), flying logs & bark ships (multi-crew, sail+oar craft for sector travel), and ultimately the CARM — a recovered ancient craft with real thrusters, the only thing that can fight the drift equations directly.
- **Expedition gameplay:** select crew + craft, plot an intercept in a trajectory-preview UI that shows the CW-drift curve of your burn (teach the rhyme visually), then execute in real time with limited fuel/stamina. Misjudged burns strand crews — rescue missions are emergent content.
- **What's out there:** ponds (water + fish), drifting jungles (forage, giant hostile "jungle giants" tribe), prey flocks (moby-class megafauna as boss hunts), dead trees (lumber motherlodes), ancient debris (cassettes, tools, CARM parts — the tech tree's fuel), and other tribes' trees.
- **Threats:** predator swarms, storms (localized turbulence events that shove everything), fire, orbital decay, and hostile navies (London Tree analog: a slaver empire with the Ring's only other working CARM).

---

## 8. AI integration — "Kendy" and the Voice layer

**Principle:** the LLM is a diegetic character and a narrator, never the game's referee. All AI output is advisory or narrative; a deterministic rules layer validates anything that would mutate state. The game must run 100% offline with canned fallbacks (feature-flag `AI_ENABLED`).

### 8.1 Kendy, the Checker (flagship feature)

- **Lore:** Discipline, the seeder ship, still orbits outside the Ring. Its recorded mind, Kendy, can only speak when the player possesses ancient comm gear (early relic find → unlocks the Voice).
- **Implementation:** a chat panel styled as a crackling ancient terminal. Each player message is sent to the Anthropic API (`claude-sonnet-4-6`) with a system prompt containing (a) Kendy's persona & hidden agenda (restore "the State": push the player toward centralized control, technology recovery, and Ring unification — he dislikes the planet-forming path and will argue against it), and (b) a compact serialized game-state digest (tree vitals, population, known sectors, current crises, resource totals — keep under ~2k tokens, regenerated on demand).
- Kendy gives genuinely useful, state-aware strategy advice ("Your tree has drifted 40 klicks In; correct within two seasons or lose the grain terraces") — but colored by his agenda. Trusting him too much has consequences (events where his advice served him, not you). This makes "should I listen to the AI?" a core theme inside the game.
- **Structured actions:** Kendy may append a JSON block (`{"suggest": [...]}`) of concrete suggestions; the UI renders these as one-click pinned objectives. He can never execute anything.

### 8.2 The Scientist's cassettes (AI as degraded oracle)

Relic cassettes hold pre-fall knowledge. A Scientist colonist "reads" one via an LLM call whose system prompt enforces degradation: answers filtered through missing data and the tribe's limited vocabulary, occasionally wrong in period-appropriate ways. Decoding cassettes gates tech-tree nodes (better sails → jet pods → CARM repair → orbital mechanics literacy → tree steering).

### 8.3 Diplomacy in natural language

Envoy meetings with other tribes open a bounded negotiation chat. The LLM roleplays the rival chieftain from a faction sheet (temperament, grievances, wants) + a strict tool schema: it must end each exchange by emitting one of a fixed set of outcomes (`{offer_trade, demand_tribute, alliance, refuse, declare_war, ...}` with parameters) which the rules engine validates against what that faction can actually do. Scripted dialogue-tree fallback offline.

### 8.4 The Chronicle

At each in-game year's end, one LLM call turns the year's event log into a short oral-history entry in tribal voice ("In the year the pond burst, Gavving's daughter first flew..."). Stored in an in-game "Log of the Tribe" book. Pure flavor, zero authority, high charm-per-token.

### 8.5 Guardrails (implement as middleware)

Single `aiClient` module: request queue, 1 concurrent call, aggressive caching, token budget per session, JSON-schema validation on all structured outputs, profanity/agenda-drift filter, and canned fallback tables keyed by situation for offline/quota-exhausted play.

---

## 9. Factions & the strategic game

- **Player tribe** — one tuft of one tree.
- **Kin tufts** — the other tuft of your own tree: starts as a sister tribe (trade/rivalry over the same tree's health — a built-in tutorial in shared-resource politics).
- **Tree tribes** (6–12 per Ring, procedurally seeded) — pastoral, tradable, absorbable.
- **Jungle giants** — nomadic drifting-jungle raiders; can't hold territory, hit like storms.
- **The Navy** (London Tree analog) — the antagonist empire: copsiks (slaves), a working CARM, disciplined boarding parties. Expands sector by sector on the strategic layer.
- **Kendy/Discipline** — not a territorial faction; an influence system. Kendy-trust is a hidden meter with narrative payoffs.

**Strategic-layer tick** (per in-game day): factions gather, expand, raid, and drift on the 360-sector ring; the player sees it as a beautiful circular ring-map UI (the whole torus as a wheel, your tree a glowing ∫ on it).

---

## 10. Victory paths

Both are long-game "manage the whole system" fantasies.

1. **The Unified Ring** (political/logistic victory): every sector either yours, allied, or client. Requires a working logistics web — scheduled log-ship routes between trees (set up trade lanes on the ring-map; they run automatically), shared water reserves, a "Parliament of Trees" endgame institution. Kendy loves this path.
2. **Worldfall** (the planet victory): decode enough ancient science to attempt the mad project — herding mass (dead trees, captured ponds, rock debris from the Ring's edges) into a single accretion point at a stable spot until it self-gravitates into a planetoid, then surviving the process (the growing mass perturbs every orbit in the Ring — late-game escalating chaos) and landing a founding colony on the new world. Kendy calls it heresy; the Scientists call it going home.

**Soft fail states:** tree death without migration, population collapse, absorption by the Navy.

---

## 11. Tech stack & architecture

- **TypeScript + Vite + Three.js**, no engine. (Alternative: Godot 4 — acceptable, but the web stack iterates fastest in Cursor and embeds the AI chat UI trivially.)
- **Rendering:** chunked voxel meshes (16³ chunks, greedy meshing), one texture atlas, instanced billboards for distant objects, simple fog-to-sky-gradient. Target 60 fps with ~2M visible voxels.
- **Sim:** fixed-tick deterministic core (20 tps) decoupled from render; seeded RNG (`seedrandom`); ECS-lite (plain arrays of components; avoid heavy frameworks).
- **Modules:**
  - `sim/` — orbits, tree, colonists, factions, events
  - `world/` — voxel store, chunk meshing, sector streaming
  - `render/` — Three.js scene, camera, LOD
  - `ui/` — HTML/CSS overlay panels (job grid, ring-map, Kendy terminal)
  - `ai/` — aiClient, personas, digests, schemas, fallbacks
  - `save/` — JSON + RLE voxel diffs
- **Testing:** unit tests for CW-drift correctness (the rhyme test!), tree-snap conservation of momentum, save/load roundtrip, AI schema validation.

See [technical.md](./technical.md) for the expanded engineering plan.

---

## 12. Build phases

Implement strictly in order; each phase is shippable.

| Phase | Name | Scope |
| --- | --- | --- |
| 0 | Sky sandbox | Three.js scene, sky gradient, free camera, CW-physics on colored cubes, thrust-a-cube toy proving the rhyme. Unit test the drift. |
| 1 | One tree | Procedural ∫-tree voxel generation, chunk meshing, tidal gravity field, walkable colonist capsule on the tuft. |
| 2 | Tiny colony | 10 colonists, needs, jobs (forage/build/haul), foliage food, fire hazard, pause/speed controls, save/load. |
| 3 | The sky economy | Drifting ponds & prey spawning upwind, harpoon pond capture, first expedition vehicle (wing pod) with trajectory-preview UI. |
| 4 | Tree vitals | Hydration/health/orbit-offset/integrity, cisterns, drought & drift crises, the tree-snap event. |
| 5 | Kendy | Relic find → terminal UI → aiClient → state digest → advisory chat with structured suggestions + offline fallbacks. |
| 6 | Strategic ring | 360-sector layer, ring-map UI, 3 AI tribes + jungle giants, migration set-piece, trade lanes. |
| 7 | The Navy & diplomacy | Antagonist empire, natural-language envoy negotiations, combat (boarding skirmishes, simple auto-resolve + tactical harpoon duels). |
| 8 | Endgames | Cassette tech tree completion, CARM recovery, Unified Ring systems, Worldfall accretion project, Chronicle generation, polish. |

Hidden engineering work per phase is listed in [technical.md §11](./technical.md#11-phase-mapping).

---

## 13. Open tuning questions

Decide during playtests:

- `n` (orbital rate) vs. session pacing; how fast should the rhyme bite?
- Colonist cap per tree for performance & legibility.
- How punishing is fire? (Suggest: very — it's the setting's nuclear weapon.)
- Kendy call frequency & token budget per hour of play.
- Whether the kin-tuft starts friendly or cold (tutorial difficulty lever).
