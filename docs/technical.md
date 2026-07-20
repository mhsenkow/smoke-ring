# The Smoke Ring — Technical Addendum

Companion to [design.md](./design.md). This document expands the design brief with every hard engineering problem it implies, and the recommended approach for each. Wrong choices here force rewrites — decide them first.

---

## The five load-bearing risks

1. **Voxel bodies that move.** Unlike Minecraft, nothing here is world-static: trees, ponds, jungles all drift, and a snapped tree tumbles. The voxel store cannot be one global grid — it must be *per-body grids with transforms*.
2. **3D locomotion and pathfinding.** "Walkable colonist on a tuft" hides the hardest AI problem in the game: navigation across curved foliage surfaces, vertical trunk climbs, and zero-g ballistic hops, with gravity that varies by position. This will cost more than the renderer.
3. **World scale vs. float precision.** A 600-voxel tree is fine; a Ring of 360 sectors is not, in 32-bit floats. Needs a two-frame coordinate architecture from day one.
4. **Physics stability at 10× speed.** Naive Euler integration of the CW equations at 200 effective ticks/sec will drift or explode. Use the closed-form CW solution for free drift.
5. **LLM in a client-side web app.** An Anthropic API key cannot ship in browser JavaScript. The AI transport must be pluggable from the start.

---

## 1. Coordinate architecture

- **Strategic frame:** sector index (0–359) + double-precision offsets, plain JS numbers, never rendered directly.
- **Tactical frame:** each loaded sector has a local origin; all render/physics positions are 32-bit floats relative to it. When the camera crosses a sector boundary, rebase the origin (floating origin pattern) — everything shifts by a constant, no precision loss.
- **Body-local frame:** every voxel body (tree, pond, jungle, CARM) owns a grid indexed in its own integer space plus a `position/quaternion` transform into the tactical frame. Colonists standing on a tree are parented to the tree's frame — the tree drifting does not require moving every colonist.
- **Ring curvature:** within a sector, treat space as flat (the CW linearization already assumes this). Curvature only exists on the strategic layer.

```
Strategic (sector + doubles)
        │
        ▼
Tactical (Float32, floating origin per loaded sector)
        │
        ▼
Body-local (integer voxel grid + position/quaternion)
```

---

## 2. Physics: correctness, stability, determinism

### Closed-form CW propagator

Free drift uses the **analytic CW state-transition matrix**, not numeric integration. The Clohessy–Wiltshire equations have an exact closed-form solution:

```
state(t+dt) = Φ(dt) · state(t)
```

Precompute Φ for the tick `dt`. This is unconditionally stable, exact at any time-speed, and lets 10× speed take *one* matrix multiply per body instead of ten substeps.

Numerically integrate (semi-implicit Euler, substepped) only while thrust or collision forces are active. Drag can be folded in as an exponential velocity decay factor per tick, which keeps the closed form usable.

### Tick model

- Fixed **20 tps** sim.
- Time speeds change *dt fed to Φ* for drifting bodies, but run colonist/job logic at more ticks (they're cheap).
- Render interpolates between the last two sim states.

### The rhyme test

As a real unit test (design §4.2): impulse East → assert the body rises Out and ends up West of a reference particle after N ticks. Also test:

- Tidal gravity sign at each tuft.
- Tree-snap momentum conservation (sum of the two halves' momenta equals the original's).

### Determinism scope

Full cross-browser float determinism is expensive (`Math.sin`, JIT differences) and only needed for multiplayer/replays.

**Decision: single-machine determinism only** — seeded RNG (`seedrandom`), fixed tick order, no `Date.now()` in sim. Enough for save/load integrity and reproducible bug reports. Do not quietly build replays on top of this assumption.

### Sector wind

A constant force term in the local frame, scaled by `|x|` (distance from median). Composes with the CW form as part of the thrust/drag branch.

---

## 3. Voxel engine

### Per-body chunked grids

- 16³ chunks, palette-compressed (Uint8 block ids, per-body palette).
- Trees ~600×80×80 worst case ≈ a few hundred chunks — trivial memory, but meshing must be incremental.

### Meshing

- Greedy meshing in **Web Workers**, transferable ArrayBuffers back to main thread.
- Dirty-chunk queue with a per-frame remesh budget so a spreading fire doesn't hitch the frame.
- Bake per-vertex voxel AO during meshing (cheap, sells the chunky look).

### Texture atlas

16×16 tiles. Prefer a `Texture2DArray` (WebGL2) to kill mip bleeding entirely. Fallback: pad tiles by 1px + clamp mip level.

### Tree snap (Phase 4 mini-milestone)

1. Flood-fill connectivity over the trunk grid to find the two components.
2. Split into two body grids.
3. Assign each velocity + angular velocity conserving linear and angular momentum.
4. Hand both to the drift sim.

This is the one place the game needs rigid-body *rotation* of a voxel grid — colonists on a tumbling half re-parent and experience centrifugal "gravity." Budget as its own mini-milestone inside Phase 4.

### Water spheres

Do **not** voxelize them. Render as metaball-ish meshes (icosphere with vertex-shader wobble noise + refraction-tinted transparency) with a voxel-resolution collision proxy. Capturing a pond into a cistern converts volume into a stored-liters number — **no fluid sim, ever**.

### Fire

Cellular automaton over foliage voxels, updated in a budgeted ring buffer (e.g. ≤2k cell updates/tick), wind-biased spread direction. Fire is a *block state*, not an entity — 200 burning voxels must not mean 200 entities.

---

## 4. Locomotion & pathfinding

### Three locomotion modes

| Mode | Where | Notes |
| --- | --- | --- |
| Surface walk | Tuft foliage | Gravity ≈ constant locally |
| Climb | Trunk surface | Gravity along the surface |
| Free fall | Open sky | Ballistic, CW-curved |

### Nav representation

A waypoint graph baked over each body's exposed surface voxels:

- Nodes = walkable/climbable voxel faces.
- Edges typed `walk` / `climb` / `leap`.
- Incrementally patched when voxels change (build/burn/excavate).
- A* over it with per-colonist edge costs (long-limbed climbs faster, etc.).

### Zero-g / inter-body travel

**Not pathfound.** It is the expedition system: a ballistic planner that solves the CW two-point boundary problem (closed-form Lambert-style solve exists for CW). Use it for both the trajectory-preview UI and NPC intercepts. Colonists never free-nav the sky on their own.

### Character controller

Capsule vs. voxel AABBs in *body-local space*, with a local "down" sampled from the tidal field. Auto-transition walk↔climb by surface normal vs. gravity angle.

Keep colonist visual animation dumb (bobbing, orientation lerp). All the charm budget goes to the world, not skeletal animation.

---

## 5. Simulation architecture

### ECS-lite

Parallel typed arrays keyed by entity index, free-list allocation, no framework. Systems run in a fixed documented order per tick. Zero allocations inside the tick loop (pools for events/messages) — GC pauses are the real 60fps enemy in JS.

### Two clocks

| Clock | Rate | Scope |
| --- | --- | --- |
| Tactical | 20 tps | Physics, colonists, fire |
| Strategic | Per in-game day | 360 sectors × faction logic — must be O(sectors), no per-entity work |

### Sector streaming / handoff

An object crossing a sector border serializes to a compact strategic record (type, mass, orbit elements, cargo manifest); entering a loaded sector rehydrates it.

**Tricky case:** the player's own tree migrating — the tree never unloads; sectors stream around it.

### Jobs

RimWorld-style priority grid = a scored job market:

1. Jobs post to a queue.
2. Idle colonists claim by (priority, distance-via-navgraph, trait fit).
3. Reservation system so two colonists don't grab one berry voxel.

---

## 6. Rendering

- Three.js, **WebGL2 required**.
- One material for all voxel bodies (atlas/array texture), so each chunk is one draw call; target < 300 draw calls in the heavy scene.
- **Sky:** full-screen gradient shader (Voy-ward brightening, no horizon) + exponential fog *to the gradient color* — distant objects dissolve into sky.
- **Lighting:** no shadow maps. Hemispheric ambient + baked voxel AO + a mild directional key from Voy. Cheap, soft, matches the dreamy target.
- **LOD ladder:** full chunks → merged low-res chunk mesh → billboarded ∫-sprite (instanced) → strategic dot. Distant flocks/pollen/mist are instanced quads with vertex-shader drift — never entities.
- **Camera:** 6-DOF orbit with quaternion (not Euler — gimbal lock is guaranteed in a no-up world), soft slerp toward the nearest tree's tidal axis when within its influence, ambient positional noise for the "nothing is still" feel.

---

## 7. AI layer (Kendy et al.)

### Pluggable transport (from day one)

`aiClient` speaks to:

| Provider | When |
| --- | --- |
| (a) Canned / state-aware fallback | Default when no live host |
| (b) Local or free OpenAI-compatible | Ollama (`http://127.0.0.1:11434/v1`), LM Studio, Groq free tier, OpenRouter free models — base URL + model + optional key in terminal settings |
| (c) Thin proxy endpoint | Public deployment — never ship a paid key in client JS |

**No Anthropic client dependency.** Prefer local Ollama; free cloud keys are optional.

### Latency is diegetic

Kendy is a distant ship — the crackling terminal, signal-acquisition delay, and streamed teletype text *are* the loading state. This turns the LLM's worst UX property into flavor. Cassettes and Chronicle are async by nature (Scientist "works on it" for in-game hours).

### State digest

One pure function `digestGameState(): string`, versioned, capped ~2k tokens, unit-tested for size. Regenerated per call, never cached stale.

### Structured outputs

Zod schemas for every structured channel (Kendy suggestions, diplomacy outcomes, cassette unlocks):

```
Parse → validate → rules-engine legality check → apply
```

On any failure: retry once with the validation error in-prompt, then fall back to canned. **The LLM proposes; the sim disposes.**

### Prompt injection threat model

Player chat and even player-named colonists flow into prompts, and diplomacy outputs gate real game effects.

**Defenses:**

- Outcome schema is a closed enum with legality checks (a jailbroken chieftain still can't give you a free CARM).
- Player text delimited and length-capped.
- No AI output ever interpolated into another prompt unescaped.

### Budget middleware

Single queue, 1 concurrent call, per-session token budget with in-fiction degradation ("signal fading") instead of error toasts, response cache keyed by `(digest hash, message)`.

---

## 8. Save system

- JSON envelope (versioned, with migration functions per version bump).
- Per-body voxel data as *diffs against procedural regeneration*: store seed + edit list, RLE-compressed, so a heavily built tree is KBs not MBs.
- Web storage: **IndexedDB** (localStorage's ~5MB cap is a trap), autosave slots on a strategic-tick cadence, export/import as file for backup.
- Roundtrip test: save → load → run N ticks must equal run N ticks without the roundtrip (this is what single-machine determinism buys).

---

## 9. Testing & tooling

- **Vitest.** Sim and world modules are DOM-free by construction so they test headless.
- **Priority tests:**
  - The rhyme test
  - Tidal gravity signs
  - Tree-snap momentum
  - CW ballistic-planner accuracy
  - Navgraph incremental-patch correctness
  - Save/load determinism roundtrip
  - Digest token cap
  - Every zod schema against recorded good/bad LLM outputs
- **Dev tooling worth building early:** entity inspector overlay, physics vector visualizer, tick-time profiler HUD, `?seed=` URL param, time-warp hotkeys.

---

## 10. Architecture diagram

```mermaid
flowchart TD
    subgraph simCore [sim/ - fixed 20tps, deterministic, DOM-free]
        orbits[CW drift and tidal gravity]
        colonists[Colonists, jobs, needs]
        treeVitals[Tree vitals and fire CA]
        strategic[Strategic 360-sector tick]
    end
    subgraph worldMod [world/]
        voxelBodies[Per-body voxel grids]
        navgraph[Surface navgraph]
        streaming[Sector streaming and handoff]
    end
    subgraph renderMod [render/ - interpolates, never mutates sim]
        meshing[Worker greedy meshing]
        sky[Sky gradient, fog, LOD billboards]
    end
    subgraph aiMod [ai/]
        aiClient[aiClient queue and budget]
        providers[Fallback / user key / proxy]
        schemas[zod validation and legality check]
    end
    uiMod[ui/ HTML overlay: job grid, ring map, Kendy terminal]
    saveMod[save/ versioned JSON + RLE voxel diffs]

    simCore --> worldMod
    worldMod --> renderMod
    simCore --> saveMod
    simCore -->|state digest| aiMod
    aiMod -->|validated suggestions only| uiMod
    uiMod --> simCore
    renderMod --> uiMod
```

### Module responsibilities

| Module | Responsibility | Mutates sim? |
| --- | --- | --- |
| `sim/` | Orbits, tree vitals, colonists, factions, events | Yes (authoritative) |
| `world/` | Voxel bodies, chunk store, navgraph, sector streaming | Yes (spatial state) |
| `render/` | Meshing workers, sky, LOD, camera | No — interpolates only |
| `ui/` | HTML overlays: job grid, ring-map, Kendy terminal | Via commands into sim |
| `ai/` | aiClient, personas, digests, schemas, fallbacks | No — proposes only |
| `save/` | Versioned JSON + RLE voxel diffs, IndexedDB | Via load into sim |

---

## 11. Phase mapping

Order unchanged from design §12; hidden engineering work surfaced:

| Phase | Design scope | Additional engineering |
| --- | --- | --- |
| 0 | Sky sandbox, CW cubes, rhyme test | Closed-form CW propagator, floating-origin rebase, worker meshing pipeline stub, rhyme test green in CI |
| 1 | One tree, tidal gravity, walkable capsule | Body-local character controller, walk↔climb transition, first navgraph bake |
| 2 | Tiny colony, jobs, fire, save/load | Job reservation system, fire CA with budget, IndexedDB save v1 |
| 3 | Sky economy, ponds, wing pod, trajectory UI | CW ballistic planner (shared by preview UI and NPCs) |
| 4 | Tree vitals, cisterns, tree-snap | Tree-snap body split + tumbling-frame gravity (own mini-milestone) |
| 5 | Kendy terminal + advisory chat | Pluggable AI transport, digest function + token test, zod pipeline, diegetic latency UI |
| 6–8 | As design briefed | Strategic tick must stay O(sectors) |

---

## 12. Phase 0 acceptance criteria

- Vite + TypeScript + Three.js + Vitest project boots.
- Module skeleton exists: `sim/`, `world/`, `render/`, `ui/`, `ai/`, `save/`.
- Sky-gradient scene with free 6-DOF camera.
- Colored cubes drift under closed-form CW physics.
- Thrust-a-cube toy: WASD/QE thrusts; East impulse visibly rises Out and drifts West.
- Unit test `tests/rhyme.test.ts` asserts the rhyme; CI-runnable via `npm test`.
