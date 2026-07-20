# The Smoke Ring

![The Smoke Ring — integral trees and floating ponds in the gas torus](docs/screenshot.png)

A real-time voxel strategy sim set inside a gas torus orbiting a neutron star — a sky with no ground, where hundred-kilometer trees, floating water spheres, and drifting jungles obey orbital mechanics disguised as folk wisdom:

> *East takes you Out, Out takes you West, West takes you In, In takes you East.*

Lead a tuft tribe on one integral tree. Grow through expansion, migration, diplomacy, and rediscovered ancient technology toward one of two victories: unify the Ring, or gather enough mass to birth a planet. An ancient ship AI named **Kendy** watches from outside the Ring — helpful, knowledgeable, and pursuing an agenda of his own.

Inspired by Larry Niven's *The Integral Trees*. Shipped assets use original names and content.

---

## Docs

- [Design document](docs/design.md) — pitch, pillars, systems, phases
- [Technical addendum](docs/technical.md) — load-bearing risks, coordinates, physics, voxels, AI, save

---

## Stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript |
| Bundler | Vite |
| Renderer | Three.js (WebGL2) |
| Sim | Fixed 20 tps, ECS-lite, seeded RNG |
| Tests | Vitest |
| AI | Pluggable (`aiClient`) — offline fallbacks by default |

No game engine. Sim is DOM-free and testable headless.

---

## Phase status

| Phase | Name | Status |
| --- | --- | --- |
| 0 | Sky sandbox | Done |
| 1 | One tree | Done |
| 2 | Tiny colony | Done |
| 3 | The sky economy | **Playable** — ponds, prey, harpoon, wing pod, trajectory, firefight, save v3 |
| 4 | Tree vitals | **Done** — crises, cisterns, drought/drift bite, **tree-snap** (N to force) |
| 5 | Kendy | **Playable** — Voice relic, terminal (K), local/free LLM (Ollama/Groq) + canned fallback |
| 6 | Strategic ring | **Partial** — 360 sectors, day tick, ring-map UI (**M**) · migration/trade lanes next |
| 7 | The Navy & diplomacy | Planned |
| 8 | Endgames | Planned |

Beyond the phase plan: **pond ↔ trunk water physics** (tidal cling, bark splash, dripping film that soaks into cisterns) and **energy motes** (golden sky drift that lodges in foliage, feeds colony energy, boosts tree vigor and craft speed).

### Idle colony compounding

The tuft runs as a mild idle game: gardens grow food from planted beds; excess food mills into **seeds** that open new plots; mining banks **bark/wood** spent on paths and hut lofts; finished huts **upgrade** (levels 1–3) for more beds; population grows into that capacity; when every goal is met the colony **tiers up** and dreams bigger. Wing-pod fuel comes from colony energy at the dock (no free refill). Your ring sector’s gas/water/flora softens vitals and sky respawns.

**Just watch:** labor rebalances across mine / pave / plaza / garden / build so big queues don’t starve. Craft happens in batches, so the tip visibly peels and settles while you orbit. Every ~18s a “Tuft pulse” toast reports workers, beds, and food grown. Press `2` / `3` for 3× / 10× if you want the pad to accelerate.

---

## Dev

```bash
npm install
npm run dev      # Vite dev server
npm test         # Vitest (includes the CW rhyme test)
npm run build    # Production build
```

### Phase 3 — Sky economy

| Key | Action |
| --- | --- |
| V | Mount / land wing pod (dock near out-tuft) |
| WASD | Thrust East/West/North/South while mounted |
| Space / Shift+Space | Thrust Out / In while mounted |
| G | Hunt nearby prey |
| U | Siphon a golden energy mote |
| H | Harpoon a pond to the pad |
| C | Scoop water → cistern or bag |
| N | Force tree-snap (playtest / integrity collapse) |
| K | Toggle Kendy Voice terminal (after finding the green crystal) |
| M | Ring map (strategic wheel) |
| F5 / F9 | Save / load |
| 1–8 | Tools (8 = fire) |

Blue line while flying = CW coast preview after a burn.

### Water & energy (the living sky)

- **Ponds** drift on Coriolis winds. Near the trunk they feel tidal pull, damp against bark, and **splash a water film** onto the tree.
- The **film** drips along tidal down, creeps capillary-style across bark, soaks into **cisterns**, and slowly evaporates.
- **Energy motes** (golden octahedra) lodge in foliage and bleed into the colony energy pool. The tribe's **gather** job harvests them; energy feeds tree health/hydration and gives miners and pavers craft bursts.

### Kendy link (local / free)

Terminal → **Link settings**: defaults to **Ollama** at `http://127.0.0.1:11434/v1` (model `llama3.2`). If nothing is listening, Kendy uses recorded counsel.

Free cloud example: Groq base `https://api.groq.com/openai/v1`, model `llama-3.1-8b-instant`, paste a free API key. No Anthropic client.


### Phase 1 controls (still available in spirit)

| Key | Action |
| --- | --- |
| WASD | Move on tuft / climb trunk |
| Space | Jump / push off |
| Mouse drag | Look (orbit) |
| Scroll | Zoom |
| P | Pause |
| 1 / 2 / 3 | Time speed 1× / 3× / 10× |
| O | Teleport to out-tuft |
| T | Teleport to in-tuft |
| R | Reset to out-tuft |

Tidal gravity pulls **away** from the trunk midpoint: at the out-tuft, down is Out; at the in-tuft, down is In. Midtrunk is near zero-g.

Optional: `?seed=myseed` in the URL for reproducible trees.

### Phase 0 controls (sandbox preserved in `src/sim/sandbox.ts`)

| Key | Action |
| --- | --- |
| WASD | Thrust (relative to local frame) |
| Q / E | Thrust In / Out (radial) |
| Mouse drag | Look (6-DOF) |
| Scroll | Zoom |
| Space | Pause / unpause |
| 1 / 2 / 3 | Time speed 1× / 3× / 10× |
| R | Reset selected cube |

Thrust East and watch the cube rise Out and drift West — that's the rhyme.

---

## Module layout

```
src/
  sim/      # Orbits, tree, colonists, factions (authoritative)
  world/    # Voxel bodies, chunks, sector streaming
  render/   # Three.js scene, camera, LOD (interpolates only)
  ui/       # HTML overlays
  ai/       # aiClient, personas, digests, schemas, fallbacks
  save/     # Versioned JSON + RLE voxel diffs
tests/      # Vitest unit tests
docs/       # Design + technical
```
