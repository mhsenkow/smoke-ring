/**
 * Phase 3–6 — Sky economy, tree-snap, Kendy (local/free), strategic ring map.
 */

import * as THREE from 'three';
import { SimClock, type TimeSpeed } from './sim/clock';
import {
  createColonist,
  sampleDown,
  snapToGround,
  stepColonist,
  type ColonistState,
} from './sim/colonist';
import { createRng } from './sim/rng';
import {
  bootstrapColonyPlan,
  createColonyState,
  tickColonyIdle,
  totalWorkLeft,
} from './sim/colonyPlan';
import { FireField } from './sim/fire';
import {
  addToInventory,
  createInventory,
  inventorySummary,
  takeFromInventory,
} from './sim/inventory';
import {
  respawnMotes,
  spawnMoteField,
  tickMotes,
  tryCollectMote,
} from './sim/motes';
import {
  createPondPhysics,
  tickPondTreePhysics,
  tickTreeWaterFilm,
} from './sim/pondPhysics';
import {
  dripPondsIntoCisterns,
  pondWaterLeft,
  respawnPonds,
  scoopWaterToInventory,
  spawnPonds,
  tickPonds,
  tryCapturePond,
  tryHarpoonPond,
} from './sim/ponds';
import {
  respawnPrey,
  scarePrey,
  spawnPreyField,
  tickPrey,
  tryHuntPrey,
} from './sim/prey';
import { createTreeVitals, tickTreeVitals, type VitalsEffects } from './sim/treeVitals';
import {
  createTreeSnapRuntime,
  executeTreeSnap,
  rescueTowardHome,
  shouldTreeSnap,
  tickTreeSnap,
  tumbleCentrifugal,
} from './sim/treeSnap';
import {
  createWingPod,
  dismountWingPod,
  mountWingPod,
  previewWingCoast,
  refuelWingFromEnergy,
  tickWingPod,
} from './sim/wingPod';
import { aiClient } from './ai/aiClient';
import { digestGameState, type DigestInput } from './ai/digest';
import { parseKendyStructured, type KendySuggestion } from './ai/kendy';
import { createKendyTerminal } from './ui/kendyTerminal';
import { createRingMap } from './ui/ringMap';
import {
  createStrategicRing,
  tickStrategicRing,
} from './sim/strategicRing';
import {
  createTribe,
  createTribespersonAt,
  kickstartTribeJobs,
  stepTribesperson,
  tribeCapacity,
  tribeStats,
  tryGrowTribe,
} from './sim/tribe';
import { FreeOrbitCamera } from './render/camera';
import { createSky, SKY_FOG_COLOR } from './render/sky';
import {
  MoteRenderer,
  PreyRenderer,
  TrajectoryLine,
  WingPodRenderer,
} from './render/skyCraft';
import { VoxelPondField, VoxelSkyTreeField } from './render/skyObjects';
import { bodyToThree, threeToBody, VoxelBodyRenderer } from './render/voxelMesh';
import { renderVitalsBars, setCrisis, setStatus } from './ui/hud';
import {
  createEmptySave,
  loadFromLocalStorage,
  saveToLocalStorage,
  type GameSnapshot,
} from './save/save';
import {
  digBlock,
  placeBlock,
  harvestFoliage,
  type BuildTool,
  TOOL_BLOCKS,
} from './world/build';
import { Block } from './world/voxels';
import { spawnSkyTrees } from './world/skyTrees';
import { generateIntegralTree, PHASE1_TREE } from './world/treeGen';
import { pickAcrossBodies, type PickableBody } from './world/pick';

const TRIBE_SIZE = 12;

function main(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  if (!canvas) throw new Error('Missing #game-canvas');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(SKY_FOG_COLOR, 0.0012);
  scene.add(createSky());
  scene.add(new THREE.HemisphereLight(0xf0e0c0, 0x406080, 0.9));
  const key = new THREE.DirectionalLight(0xfff0d0, 0.65);
  key.position.set(80, 40, 20);
  scene.add(key);

  setStatus('Growing the tree & waking the tribe…');
  const seed = seedFromUrl() ?? PHASE1_TREE.seed;
  const tree = generateIntegralTree({ ...PHASE1_TREE, seed });

  const voxelRenderer = new VoxelBodyRenderer();
  voxelRenderer.sync(tree.body, true);
  scene.add(voxelRenderer.group);

  const treeBob = { phase: 0 };

  // Colony blackboard — stockpile, hut plans, paths, cisterns (water hook)
  const colony = createColonyState(tree.outTuftSpawn, 12);
  bootstrapColonyPlan(colony, tree.body, tree.xCenter);
  const stockpile = colony.stockpile;

  // Player (Chairman)
  let player = createColonist(
    tree.outTuftSpawn.x,
    tree.outTuftSpawn.y,
    tree.outTuftSpawn.z,
  );
  snapToGround(player, tree.body, tree.xCenter, 4);
  let playerHunger = 80;
  let playerFood = 0;
  const inventory = createInventory();
  const vitals = createTreeVitals();
  const treeSnap = createTreeSnapRuntime();
  const fireField = new FireField();
  let vitalsFx: VitalsEffects = {
    hungerMul: 1,
    forageMul: 1,
    moveMul: 1,
    droughtKills: 0,
  };

  const playerMesh = makeFigureMesh(0xffb040, true);
  voxelRenderer.group.add(playerMesh);

  // Departing half after tree-snap (CW + tumble)
  const snapHalfRenderer = new VoxelBodyRenderer();
  snapHalfRenderer.group.visible = false;
  scene.add(snapHalfRenderer.group);

  // Phase 5 — Voice relic + Kendy terminal
  const relicPos = {
    x: tree.outTuftSpawn.x + 2.5,
    y: tree.outTuftSpawn.y + 4,
    z: tree.outTuftSpawn.z - 3,
  };
  let voiceUnlocked = false;
  const relicMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.7, 0.7, 0.7),
    new THREE.MeshStandardMaterial({
      color: 0x66ffaa,
      emissive: 0x228855,
      emissiveIntensity: 0.85,
      roughness: 0.35,
    }),
  );
  relicMesh.position.copy(bodyToThree(relicPos.x, relicPos.y, relicPos.z));
  voxelRenderer.group.add(relicMesh);

  const kendyTerm = createKendyTerminal({
    onSubmit: (text) => {
      void askKendy(text);
    },
    onPickSuggestion: (s) => {
      flash(`Counsel pinned: ${s.label}`);
    },
    onSaveSettings: async (s) => {
      aiClient.configure(s);
      kendyTerm.setLinkStatus('link: probing…');
      const ok = await aiClient.refreshProbe();
      kendyTerm.setLinkStatus(
        ok ? `link: live (${s.model})` : 'link: canned fallback (no live host)',
      );
      kendyTerm.appendSystem(
        ok
          ? `Live Voice acquired — ${s.model} @ ${s.baseUrl}`
          : 'No live host — using recorded counsel. Start Ollama or set a free endpoint.',
      );
    },
  });
  void aiClient.refreshProbe().then((ok) => {
    const s = aiClient.getSettings();
    kendyTerm.setLinkStatus(
      ok ? `link: live (${s.model})` : 'link: canned fallback',
    );
  });

  const ring = createStrategicRing(seed, 0);
  const ringMap = createRingMap();
  ringMap.render(ring);

  function buildDigest(): DigestInput {
    const stats = tribeStats(tribe);
    return {
      seed,
      tick: clock.tick,
      tree: {
        health: vitals.health,
        hydration: vitals.hydration,
        integrity: vitals.integrity,
        orbitOffset: vitals.orbitOffset,
        snapped: vitals.snapped || treeSnap.snapped,
        crisis: vitals.crisis,
      },
      colony: {
        food: stockpile.food,
        water: colony.waterTotal,
        cisterns: colony.cisterns.length,
        hutsDone: colony.huts.filter((h) => h.done).length,
        hutsTotal: colony.huts.length,
        mineQueue: colony.mineQueue.length,
        pathQueue: colony.pathQueue.length,
        plazaQueue: colony.plazaQueue.length,
        gardenQueue: colony.gardenQueue.length,
        energy: colony.energy,
      },
      tribe: {
        count: stats.count,
        avgHunger: stats.avgHunger,
        mining: stats.mining,
        gathering: stats.gathering,
        building: stats.building,
        gardening: stats.gardening,
      },
      sky: {
        pondsAlive: ponds.filter((p) => p.alive).length,
        tethered: ponds.filter((p) => p.tethered && p.alive).length,
        preyAlive: prey.filter((p) => p.alive).length,
        fire: fireField.size,
      },
      player: {
        hunger: playerHunger,
        food: playerFood,
        mode: wing.mounted ? 'wing-pod' : player.mode,
      },
    };
  }

  async function askKendy(userText: string): Promise<void> {
    if (!voiceUnlocked) {
      kendyTerm.appendSystem('No Voice link — find the green crystal on the out-tuft.');
      return;
    }
    const capped = userText.slice(0, 280);
    kendyTerm.appendUser(capped);
    kendyTerm.setBusy(true);
    kendyTerm.appendSystem('…acquiring Discipline signal…');
    const digest = buildDigest();
    aiClient.setKendyDigest(digest);
    try {
      const res = await aiClient.request({
        channel: 'kendy',
        messages: [
          { role: 'system', content: digestGameState(digest) },
          { role: 'user', content: capped },
        ],
      });
      let suggestions: KendySuggestion[] = [];
      if (res.structured && typeof res.structured === 'object') {
        const s = (res.structured as { suggest?: KendySuggestion[] }).suggest;
        if (Array.isArray(s)) suggestions = s;
      } else {
        suggestions = parseKendyStructured(res.text).suggestions;
      }
      kendyTerm.appendKendy(res.text, suggestions);
      if (res.fromFallback) {
        kendyTerm.appendSystem('(recorded counsel — no live local/free model)');
      } else {
        kendyTerm.appendSystem('(live local/free model)');
      }
    } catch {
      kendyTerm.appendSystem('Signal lost.');
    } finally {
      kendyTerm.setBusy(false);
    }
  }

  // Tribe
  const tribe = createTribe(tree.outTuftSpawn, TRIBE_SIZE, seed);
  for (const p of tribe) {
    snapToGround(p.body, tree.body, tree.xCenter, 4);
  }
  kickstartTribeJobs(tribe, tree.body, colony, tree.xCenter);
  const tribeMeshes = new Map<number, THREE.Group>();
  for (const p of tribe) {
    const m = makeFigureMesh(p.color, false);
    voxelRenderer.group.add(m);
    tribeMeshes.set(p.id, m);
  }
  let growthAccum = 0;
  let lastDoneHuts = 0;
  let lastHutLevels = 0;
  let watchPulseAccum = 0;
  let watchFoodGrown = 0;

  const gravArrow = new THREE.ArrowHelper(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(),
    2.2,
    0xff8866,
    0.35,
    0.25,
  );
  voxelRenderer.group.add(gravArrow);

  // Phase 3 sky: voxel water ponds + full voxel ∫-trees on the Ring
  const ponds = spawnPonds(5, seed, PHASE1_TREE.trunkLength);
  const pondPhysics = createPondPhysics();
  const pondField = new VoxelPondField();
  scene.add(pondField.group);
  pondField.sync(ponds, true);

  const skyTrees = spawnSkyTrees(seed);
  const skyTreeField = new VoxelSkyTreeField(skyTrees);
  scene.add(skyTreeField.group);

  const prey = spawnPreyField(14, seed, PHASE1_TREE.trunkLength);
  const preyRenderer = new PreyRenderer();
  scene.add(preyRenderer.group);
  preyRenderer.sync(prey);

  const motes = spawnMoteField(22, seed, PHASE1_TREE.trunkLength);
  const moteRenderer = new MoteRenderer();
  scene.add(moteRenderer.group);
  moteRenderer.sync(motes);

  const wing = createWingPod({
    x: tree.outTuftSpawn.x,
    y: tree.outTuftSpawn.y + 3,
    z: tree.outTuftSpawn.z + 2,
  });
  const wingRenderer = new WingPodRenderer();
  scene.add(wingRenderer.group);
  wingRenderer.sync(wing);

  const trajLine = new TrajectoryLine();
  scene.add(trajLine.object);

  // Ghost block for build preview
  const ghost = new THREE.Mesh(
    new THREE.BoxGeometry(1.02, 1.02, 1.02),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    }),
  );
  ghost.visible = false;
  voxelRenderer.group.add(ghost);

  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.1,
    4000,
  );
  const orbit = new FreeOrbitCamera({ canvas, camera, distance: 16 });
  const spawn3 = bodyToThree(player.x, player.y, player.z);
  orbit.snapTarget(spawn3.x, spawn3.y, spawn3.z);

  const clock = new SimClock();
  const rng = createRng(seed + '-sim');
  const keys = new Set<string>();
  let jumpBuffered = false;
  let tool: BuildTool = 'walk';
  let toast = '';
  let toastT = 0;

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  window.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return;
    keys.add(e.code);
    if (e.code === 'Space') {
      e.preventDefault();
      jumpBuffered = true;
    }
    if (e.code === 'Digit1') {
      if (e.shiftKey) clock.setSpeed(1);
      else setTool('walk');
    }
    if (e.code === 'Digit2') {
      if (e.shiftKey) clock.setSpeed(3);
      else setTool('dig');
    }
    if (e.code === 'Digit3') {
      if (e.shiftKey) clock.setSpeed(10 as TimeSpeed);
      else setTool('bark');
    }
    if (e.code === 'Digit4') setTool('wood');
    if (e.code === 'Digit5') setTool('hut');
    if (e.code === 'Digit6' || e.code === 'KeyF') setTool('harvest');
    if (e.code === 'Digit7') setTool('water');
    if (e.code === 'Digit8') setTool('fire');
    if (e.code === 'KeyP') clock.togglePause();
    if (e.code === 'KeyH') {
      const r = tryHarpoonPond(ponds, colony, player.x, player.y, player.z);
      if (r.ok) flash(`Harpooned pond #${r.pondId} — hauling to the pad`);
      else flash(r.reason ?? 'Harpoon missed');
    }
    if (e.code === 'KeyV') {
      if (wing.mounted) {
        const near =
          Math.hypot(
            wing.state.x - tree.outTuftSpawn.x,
            wing.state.y - tree.outTuftSpawn.y,
            wing.state.z - tree.outTuftSpawn.z,
          ) < 28 ||
          Math.hypot(
            wing.state.x - tree.inTuftSpawn.x,
            wing.state.y - tree.inTuftSpawn.y,
            wing.state.z - tree.inTuftSpawn.z,
          ) < 28;
        const land = dismountWingPod(wing, near);
        if (land) {
          player = createColonist(land.x, land.y, land.z);
          snapToGround(player, tree.body, tree.xCenter, 5);
          flash('Dismounted wing pod');
          trajLine.object.visible = false;
        } else flash('Too far from a tuft to land — fly closer');
      } else if (mountWingPod(wing, player.x, player.y, player.z)) {
        flash('Wing pod mounted — WASD thrust · Space Out · Shift+Space In · V land');
      } else flash('Approach the docked wing pod (near out-tuft) and press V');
    }
    if (e.code === 'KeyU') {
      const pos = wing.mounted ? wing.state : player;
      const got = tryCollectMote(motes, pos.x, pos.y, pos.z, wing.mounted ? 14 : 9);
      if (got.energy > 0) {
        colony.energy += got.energy;
        flash(`Siphoned sky-mote · +${got.energy.toFixed(1)} branch energy`);
        moteRenderer.sync(motes);
      } else flash('No golden motes in reach — chase the drift or wait for lodge');
    }
    if (e.code === 'KeyG') {
      const pos = wing.mounted ? wing.state : player;
      const hunt = tryHuntPrey(prey, pos.x, pos.y, pos.z, wing.mounted ? 12 : 9);
      if (hunt.food > 0) {
        playerFood += hunt.food;
        flash(`Bagged ${hunt.kind} · +${hunt.food} food`);
        scarePrey(prey, pos.x, pos.y, pos.z);
        preyRenderer.sync(prey);
      } else flash('No prey in reach');
    }
    if (e.code === 'KeyN') {
      if (treeSnap.snapped) flash('Tree already snapped');
      else {
        vitals.integrity = 8;
        const ok = tryPerformSnap();
        if (!ok) flash('Snap failed — trunk still connected');
      }
    }
    if (e.code === 'KeyK') {
      if (!voiceUnlocked) {
        kendyTerm.open();
        flash('Find the green Voice crystal on the out-tuft, then press K');
      } else {
        kendyTerm.toggle();
      }
    }
    if (e.code === 'KeyM') {
      ringMap.toggle();
      if (ringMap.isOpen()) {
        ringMap.render(ring);
        flash('Ring map — click a sector');
      }
    }
    if (e.code === 'F5') {
      e.preventDefault();
      persistSave();
      flash('Saved (F5)');
    }
    if (e.code === 'F9') {
      e.preventDefault();
      if (applySave()) flash('Loaded (F9)');
      else flash('No save found');
    }
    if (e.code === 'KeyR' || e.code === 'KeyO') {
      player = createColonist(
        tree.outTuftSpawn.x,
        tree.outTuftSpawn.y,
        tree.outTuftSpawn.z,
      );
      snapToGround(player, tree.body, tree.xCenter, 4);
      const p = bodyToThree(player.x, player.y, player.z);
      orbit.snapTarget(p.x, p.y, p.z);
    }
    if (e.code === 'KeyT') {
      player = createColonist(
        tree.inTuftSpawn.x,
        tree.inTuftSpawn.y,
        tree.inTuftSpawn.z,
      );
      snapToGround(player, tree.body, tree.xCenter, 4);
      const p = bodyToThree(player.x, player.y, player.z);
      orbit.snapTarget(p.x, p.y, p.z);
    }
    if (e.code === 'KeyE') {
      // Eat from inventory or stockpile
      if (playerFood > 0) {
        playerFood--;
        playerHunger = Math.min(100, playerHunger + 30);
        flash('Ate carried food');
      } else if (
        Math.hypot(player.x - stockpile.x, player.y - stockpile.y, player.z - stockpile.z) < 3 &&
        stockpile.food > 0
      ) {
        stockpile.food--;
        playerHunger = Math.min(100, playerHunger + 30);
        flash('Ate from stockpile');
      } else {
        flash('No food in reach');
      }
    }
    if (e.code === 'KeyC') {
      // Prefer cistern pour; else fill personal water voxels
      const poured = tryCapturePond(ponds, colony, player.x, player.y, player.z);
      if (poured.liters > 0) {
        flash(`Scooped ${poured.liters} water → cistern`);
        pondField.sync(ponds);
      } else {
        const bag = scoopWaterToInventory(
          ponds,
          player.x,
          player.y,
          player.z,
          8,
        );
        if (bag.taken > 0) {
          addToInventory(inventory, Block.Water, bag.taken);
          flash(`Bagged ${bag.taken} water voxels`);
          pondField.sync(ponds);
        } else if (colony.cisterns.length === 0) {
          flash('Swim into a pond · C bags water (or dig with cisterns for pour)');
        } else {
          flash('No water voxels in reach');
        }
      }
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || tool === 'walk') return;
    // Don't steal orbit drag — only act on short clicks
    const startX = e.clientX;
    const startY = e.clientY;
    const onUp = (up: PointerEvent) => {
      canvas.removeEventListener('pointerup', onUp);
      if (Math.hypot(up.clientX - startX, up.clientY - startY) > 6) return;
      applyToolAtPointer(up.clientX, up.clientY);
    };
    canvas.addEventListener('pointerup', onUp);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (tool === 'walk') {
      ghost.visible = false;
      return;
    }
    updateGhost(e.clientX, e.clientY);
  });

  function setTool(t: BuildTool): void {
    tool = t;
    flash(`Tool: ${toolLabel(t)}`);
    if (t === 'walk') ghost.visible = false;
  }

  function flash(msg: string): void {
    toast = msg;
    toastT = 2.2;
  }

  function tryPerformSnap(): boolean {
    const result = executeTreeSnap({
      body: tree.body,
      vitals,
      xCenter: tree.xCenter,
      outSeed: tree.outTuftSpawn,
      inSeed: tree.inTuftSpawn,
      playerX: player.x,
      snapRuntime: treeSnap,
    });
    if (!result.ok || !treeSnap.departing) return false;

    voxelRenderer.sync(tree.body, true);
    snapHalfRenderer.sync(treeSnap.departing.body, true);
    snapHalfRenderer.group.visible = true;

    const homeTarget =
      treeSnap.homeSide === 'out' ? tree.outTuftSpawn : tree.inTuftSpawn;
    rescueTowardHome(player, treeSnap.homeSide, tree.xCenter, homeTarget);
    snapToGround(player, tree.body, tree.xCenter, 6);
    for (const p of tribe) {
      rescueTowardHome(p.body, treeSnap.homeSide, tree.xCenter, homeTarget);
      snapToGround(p.body, tree.body, tree.xCenter, 5);
      p.job = 'idle';
      p.intent = 'clinging after the snap';
      p.target = null;
    }
    // Drop fire cells that rode the departing half
    fireField.fromArray(
      fireField.toArray().filter((k) => {
        const [x, y, z] = k.split(',').map(Number);
        return tree.body.get(x!, y!, z!) === Block.Fire;
      }),
    );
    flash(
      `TREE SNAPPED — kept ${treeSnap.homeSide}-tuft (${result.homeCells} voxels); other half drifts`,
    );
    return true;
  }

  function persistSave(): void {
    const snap: GameSnapshot = {
      player: {
        x: player.x,
        y: player.y,
        z: player.z,
        hunger: playerHunger,
        food: playerFood,
      },
      inventory: { ...inventory },
      stockpileFood: stockpile.food,
      colonyEnergy: colony.energy,
      colonyTier: colony.tier,
      bedsPlanted: colony.bedsPlanted,
      stockpileBark: stockpile.bark,
      stockpileWood: stockpile.wood,
      stockpileSeeds: stockpile.seeds,
      cisternWater: colony.cisterns.map((c) => c.water),
      vitals: {
        health: vitals.health,
        hydration: vitals.hydration,
        integrity: vitals.integrity,
        orbitOffset: vitals.orbitOffset,
      },
      wing: {
        fuel: wing.fuel,
        dockX: wing.dockX,
        dockY: wing.dockY,
        dockZ: wing.dockZ,
        mounted: wing.mounted,
        state: wing.mounted ? { ...wing.state } : undefined,
      },
      fireCells: fireField.toArray(),
      tribe: tribe.map((t) => ({
        id: t.id,
        x: t.body.x,
        y: t.body.y,
        z: t.body.z,
        hunger: t.hunger,
        food: t.carryingFood,
      })),
      ponds: ponds.map((p) => ({
        id: p.id,
        x: p.state.x,
        y: p.state.y,
        z: p.state.z,
        vx: p.state.vx,
        vy: p.state.vy,
        vz: p.state.vz,
        tethered: p.tethered,
        alive: p.alive,
      })),
      timeSpeed: typeof clock.timeSpeed === 'number' ? clock.timeSpeed : 1,
    };
    const save = createEmptySave(seed, clock.tick);
    save.data = snap;
    saveToLocalStorage(save);
  }

  function applySave(): boolean {
    const save = loadFromLocalStorage();
    if (!save) return false;
    const d = save.data;
    player = createColonist(d.player.x, d.player.y, d.player.z);
    snapToGround(player, tree.body, tree.xCenter, 4);
    playerHunger = d.player.hunger;
    playerFood = d.player.food;
    Object.assign(inventory, d.inventory);
    stockpile.food = d.stockpileFood;
    if (typeof d.colonyEnergy === 'number') colony.energy = d.colonyEnergy;
    if (typeof d.colonyTier === 'number') colony.tier = d.colonyTier;
    if (typeof d.bedsPlanted === 'number') colony.bedsPlanted = d.bedsPlanted;
    if (typeof d.stockpileBark === 'number') stockpile.bark = d.stockpileBark;
    if (typeof d.stockpileWood === 'number') stockpile.wood = d.stockpileWood;
    if (typeof d.stockpileSeeds === 'number') stockpile.seeds = d.stockpileSeeds;
    d.cisternWater.forEach((w, i) => {
      if (colony.cisterns[i]) colony.cisterns[i]!.water = w;
    });
    Object.assign(vitals, d.vitals);
    vitals.crisis = null;
    if (vitals.snapped === undefined) vitals.snapped = false;
    wing.fuel = d.wing.fuel;
    wing.dockX = d.wing.dockX;
    wing.dockY = d.wing.dockY;
    wing.dockZ = d.wing.dockZ;
    wing.mounted = false;
    if (d.wing.mounted && d.wing.state) {
      wing.mounted = true;
      Object.assign(wing.state, d.wing.state);
      player.x = wing.state.x;
      player.y = wing.state.y;
      player.z = wing.state.z;
    }
    fireField.fromArray(d.fireCells ?? []);
    for (const cell of fireField.toArray()) {
      const [x, y, z] = cell.split(',').map(Number);
      if (tree.body.get(x!, y!, z!) !== Block.Fire) {
        tree.body.set(x!, y!, z!, Block.Fire);
      }
    }
    for (const td of d.tribe ?? []) {
      let person = tribe.find((t) => t.id === td.id);
      if (!person) {
        // A newcomer who joined after game start — recreate them
        person = createTribespersonAt(td.id, td.x, td.y, td.z);
        tribe.push(person);
        const m = makeFigureMesh(person.color, false);
        voxelRenderer.group.add(m);
        tribeMeshes.set(person.id, m);
      }
      person.body.x = td.x;
      person.body.y = td.y;
      person.body.z = td.z;
      person.hunger = td.hunger;
      person.carryingFood = td.food;
      snapToGround(person.body, tree.body, tree.xCenter, 3);
    }
    for (const pd of d.ponds ?? []) {
      const pond = ponds.find((p) => p.id === pd.id);
      if (!pond) continue;
      pond.state.x = pd.x;
      pond.state.y = pd.y;
      pond.state.z = pd.z;
      pond.state.vx = pd.vx;
      pond.state.vy = pd.vy;
      pond.state.vz = pd.vz;
      pond.tethered = pd.tethered;
      pond.alive = pd.alive;
    }
    if (d.timeSpeed === 1 || d.timeSpeed === 3 || d.timeSpeed === 10) {
      clock.setSpeed(d.timeSpeed);
    }
    clock.setTick(save.tick);
    voxelRenderer.sync(tree.body, true);
    pondField.sync(ponds, true);
    return true;
  }

  function hitFromClient(clientX: number, clientY: number) {
    pointer.x = (clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const targets = collectPickTargets();
    return pickAcrossBodies(
      targets,
      raycaster.ray.origin,
      raycaster.ray.direction,
      90,
    );
  }

  function collectPickTargets(): PickableBody[] {
    const targets: PickableBody[] = [
      {
        id: 1,
        body: tree.body,
        originThree: new THREE.Vector3().setFromMatrixPosition(
          voxelRenderer.group.matrixWorld,
        ),
      },
    ];
    for (const p of ponds) {
      if (!p.alive) continue;
      const d = Math.hypot(
        p.state.x - player.x,
        p.state.y - player.y,
        p.state.z - player.z,
      );
      if (d > 90) continue;
      targets.push({
        id: 1000 + p.id,
        body: p.body,
        originThree: bodyToThree(p.state.x, p.state.y, p.state.z),
      });
    }
    for (const st of skyTrees) {
      const d = Math.hypot(st.x - player.x, st.y - player.y, st.z - player.z);
      if (d > 120) continue;
      targets.push({
        id: st.id,
        body: st.tree.body,
        originThree: bodyToThree(st.x, st.y, st.z),
      });
    }
    return targets;
  }

  function worldPosForHit(
    hit: { x: number; y: number; z: number; bodyId: number },
  ): { x: number; y: number; z: number } {
    if (hit.bodyId === 1) return { x: hit.x, y: hit.y, z: hit.z };
    for (const p of ponds) {
      if (1000 + p.id === hit.bodyId) {
        return {
          x: hit.x + p.state.x,
          y: hit.y + p.state.y,
          z: hit.z + p.state.z,
        };
      }
    }
    for (const st of skyTrees) {
      if (st.id === hit.bodyId) {
        return { x: hit.x + st.x, y: hit.y + st.y, z: hit.z + st.z };
      }
    }
    return { x: hit.x, y: hit.y, z: hit.z };
  }

  function remeshHitBody(bodyId: number): void {
    if (bodyId === 1) {
      voxelRenderer.sync(tree.body);
      return;
    }
    pondField.sync(ponds);
  }

  function updateGhost(clientX: number, clientY: number): void {
    const hit = hitFromClient(clientX, clientY);
    if (!hit) {
      ghost.visible = false;
      return;
    }
    const digish = tool === 'dig' || tool === 'harvest';
    const lx = digish ? hit.x : hit.placeX;
    const ly = digish ? hit.y : hit.placeY;
    const lz = digish ? hit.z : hit.placeZ;
    const w = worldPosForHit({ x: lx, y: ly, z: lz, bodyId: hit.bodyId });
    // Ghost lives under home tree group — only preview home-tree edits accurately
    if (hit.bodyId === 1) {
      const t = bodyToThree(lx + 0.5, ly + 0.5, lz + 0.5);
      ghost.position.copy(t);
      ghost.visible = true;
    } else {
      ghost.visible = false;
    }
    const mat = ghost.material as THREE.MeshBasicMaterial;
    mat.color.setHex(digish ? 0xff6644 : tool === 'fire' ? 0xff4400 : 0x88ffaa);
    void w;
  }

  function applyToolAtPointer(clientX: number, clientY: number): void {
    const hit = hitFromClient(clientX, clientY);
    if (!hit) {
      flash('Nothing in reach');
      return;
    }
    const digish = tool === 'dig' || tool === 'harvest';
    const lx = digish ? hit.x : hit.placeX;
    const ly = digish ? hit.y : hit.placeY;
    const lz = digish ? hit.z : hit.placeZ;
    const world = worldPosForHit({ x: lx, y: ly, z: lz, bodyId: hit.bodyId });
    if (Math.hypot(player.x - world.x, player.y - world.y, player.z - world.z) > 12) {
      flash('Too far');
      return;
    }

    if (tool === 'dig') {
      const before = hit.body.get(hit.x, hit.y, hit.z);
      const r = digBlock(hit.body, hit.x, hit.y, hit.z);
      if (r.ok) {
        if (r.block !== undefined) addToInventory(inventory, r.block);
        if (r.foodGained) playerFood += r.foodGained;
        if (before === Block.Fire) fireField.cells.delete(`${hit.x},${hit.y},${hit.z}`);
        flash(
          r.foodGained
            ? `Dug · +food · bag ${inventorySummary(inventory)}`
            : `Dug ${blockName(before)} · ${inventorySummary(inventory)}`,
        );
        remeshHitBody(hit.bodyId);
      } else flash(r.reason ?? 'no');
    } else if (tool === 'harvest') {
      const r = harvestFoliage(hit.body, hit.x, hit.y, hit.z);
      if (r.ok) {
        playerFood += r.foodGained ?? 1;
        addToInventory(inventory, Block.Foliage);
        flash(`Harvested · food ${playerFood}`);
        remeshHitBody(hit.bodyId);
      } else flash(r.reason ?? 'no');
    } else if (tool === 'fire') {
      if (!takeFromInventory(inventory, Block.Fire)) {
        flash('No fire voxels in bag');
        return;
      }
      const flammable =
        hit.body.get(hit.x, hit.y, hit.z) === Block.Foliage ||
        hit.body.get(hit.x, hit.y, hit.z) === Block.Hut ||
        hit.body.get(hit.x, hit.y, hit.z) === Block.Wood;
      const ix = flammable ? hit.x : hit.placeX;
      const iy = flammable ? hit.y : hit.placeY;
      const iz = flammable ? hit.z : hit.placeZ;
      if (hit.bodyId === 1 && fireField.ignite(hit.body, ix, iy, iz)) {
        flash('Sparked fire — Dig or Water it out!');
        remeshHitBody(hit.bodyId);
      } else {
        addToInventory(inventory, Block.Fire);
        flash('Cannot ignite there');
      }
    } else if (tool === 'water') {
      // Prefer dousing fire with water voxels
      if (
        hit.bodyId === 1 &&
        (hit.body.get(hit.x, hit.y, hit.z) === Block.Fire ||
          fireField.cells.has(`${hit.x},${hit.y},${hit.z}`))
      ) {
        if (!takeFromInventory(inventory, Block.Water)) {
          flash('No water in bag — scoop a pond (C)');
          return;
        }
        fireField.extinguish(hit.body, hit.x, hit.y, hit.z);
        flash('Doused with water');
        remeshHitBody(hit.bodyId);
        return;
      }
      const block = Block.Water;
      if (!takeFromInventory(inventory, block)) {
        flash('No water in bag — dig some first');
        return;
      }
      const r = placeBlock(hit.body, hit.placeX, hit.placeY, hit.placeZ, block);
      if (r.ok) {
        flash('Placed water');
        remeshHitBody(hit.bodyId);
      } else {
        addToInventory(inventory, block);
        flash(r.reason ?? 'no');
      }
    } else {
      const block = TOOL_BLOCKS[tool];
      if (block === undefined) return;
      if (!takeFromInventory(inventory, block)) {
        flash(`No ${tool} in bag — dig some first`);
        return;
      }
      const r = placeBlock(hit.body, hit.placeX, hit.placeY, hit.placeZ, block);
      if (r.ok) {
        flash(`Placed ${tool}`);
        remeshHitBody(hit.bodyId);
      } else {
        addToInventory(inventory, block);
        flash(r.reason ?? 'no');
      }
    }
  }

  const wallClock = new THREE.Clock();
  let hudAccum = 0;

  function frame(): void {
    requestAnimationFrame(frame);
    const wallDt = wallClock.getDelta();
    treeBob.phase += wallDt * 0.15;
    // Barely-there ambient drift — the tree's form is the star, not motion
    voxelRenderer.group.position.y = Math.sin(treeBob.phase) * 0.04;
    if (!voiceUnlocked) {
      relicMesh.rotation.y += wallDt * 0.9;
      relicMesh.position.y =
        bodyToThree(relicPos.x, relicPos.y, relicPos.z).y +
        Math.sin(treeBob.phase * 4) * 0.15;
      const dRelic = Math.hypot(
        player.x - relicPos.x,
        player.y - relicPos.y,
        player.z - relicPos.z,
      );
      if (dRelic < 2.2) {
        voiceUnlocked = true;
        relicMesh.visible = false;
        kendyTerm.setUnlocked(true);
        kendyTerm.appendSystem('Voice crystal bonded. Channel to Discipline is open.');
        kendyTerm.appendKendy(
          'This is Kendy. You found a working link. Ask me about the tree, the rhyme, or your crises — I advise; you decide.',
          [
            { id: 'status', label: 'Ask for a status reading' },
            { id: 'rhyme', label: 'Ask about the drift rhyme' },
          ],
        );
        kendyTerm.open();
        flash('Voice crystal found — Kendy online (K to toggle)');
        void askKendy('Give me a status reading of our tree and colony.');
      }
    }

    if (toastT > 0) toastT -= wallDt;

    const { ticks, physicsDt } = clock.advance(wallDt);
    const wingInput = {
      thrustX:
        (keys.has('Space') && !keys.has('ShiftLeft') && !keys.has('ShiftRight')
          ? 1
          : 0) +
        (keys.has('Space') && (keys.has('ShiftLeft') || keys.has('ShiftRight'))
          ? -1
          : 0),
      thrustY: (keys.has('KeyW') ? 1 : 0) + (keys.has('KeyS') ? -1 : 0),
      thrustZ: (keys.has('KeyD') ? 1 : 0) + (keys.has('KeyA') ? -1 : 0),
    };

    for (let i = 0; i < ticks; i++) {
      playerHunger = Math.max(0, playerHunger - physicsDt * 0.9 * vitalsFx.hungerMul);

      // Dock refuel — close the wing-pod loop
      const dockDist = Math.hypot(
        (wing.mounted ? wing.state.x : player.x) - wing.dockX,
        (wing.mounted ? wing.state.y : player.y) - wing.dockY,
        (wing.mounted ? wing.state.z : player.z) - wing.dockZ,
      );
      if (dockDist < 7) {
        refuelWingFromEnergy(wing, colony, 8 * physicsDt);
      }

      if (wing.mounted) {
        tickWingPod(wing, wingInput, physicsDt);
        player.x = wing.state.x;
        player.y = wing.state.y;
        player.z = wing.state.z;
        player.vx = wing.state.vx;
        player.vy = wing.state.vy;
        player.vz = wing.state.vz;
        player.onGround = false;
        player.mode = 'freefall';
        jumpBuffered = false;
      } else {
        const axes = orbit.getAxes();
        const rightBody = threeToBody(axes.right);
        const forwardBody = threeToBody(axes.forward);
        const down = sampleDown(player.x, tree.xCenter);
        const up = { x: -down.dx, y: -down.dy, z: -down.dz };
        let fx = forwardBody.x;
        let fy = forwardBody.y;
        let fz = forwardBody.z;
        if (player.mode === 'walk') {
          const d = fx * up.x + fy * up.y + fz * up.z;
          fx -= d * up.x;
          fy -= d * up.y;
          fz -= d * up.z;
        }
        const fl = Math.hypot(fx, fy, fz) || 1;
        const rl = Math.hypot(rightBody.x, rightBody.y, rightBody.z) || 1;
        const moveScale = vitalsFx.moveMul;

        stepColonist(
          player,
          tree.body,
          {
            moveX:
              ((keys.has('KeyD') ? 1 : 0) + (keys.has('KeyA') ? -1 : 0)) *
              moveScale,
            moveY:
              ((keys.has('KeyW') ? 1 : 0) + (keys.has('KeyS') ? -1 : 0)) *
              moveScale,
            jump: jumpBuffered,
          },
          tree.xCenter,
          physicsDt,
          undefined,
          {
            x: rightBody.x / rl,
            y: rightBody.y / rl,
            z: rightBody.z / rl,
          },
          { x: fx / fl, y: fy / fl, z: fz / fl },
        );
        jumpBuffered = false;
      }

      const statsForLabor = tribeStats(tribe);
      const tribeCtx = {
        fire: fireField,
        ponds,
        motes,
        forageMul: vitalsFx.forageMul,
        hungerMul: vitalsFx.hungerMul,
        jobCounts: {
          mine: statsForLabor.mining,
          pave: statsForLabor.paving,
          plaza: statsForLabor.plaza,
          garden: statsForLabor.gardening,
          build: statsForLabor.building,
          gather: statsForLabor.gathering,
          forage: statsForLabor.foraging,
          haul: statsForLabor.hauling,
          cistern: statsForLabor.cistern,
          firefight: statsForLabor.firefight,
          waterhaul: statsForLabor.waterhaul,
        },
      };
      for (const p of tribe) {
        stepTribesperson(
          p,
          tree.body,
          colony,
          tree.xCenter,
          physicsDt,
          rng,
          tribeCtx,
        );
      }

      // Idle-game heartbeat: gardens grow food, goals escalate, tribe grows
      const idleFx = tickColonyIdle(colony, tree.body, tree.xCenter, physicsDt);
      if (idleFx.tierUp !== null) {
        flash(
          `HOME TIER ${idleFx.tierUp} — the pad dreams bigger: more huts, wider plaza, deeper mine bands`,
        );
      }
      if (idleFx.plotsSeeded > 0) {
        flash(`Gardeners sowed ${idleFx.plotsSeeded} new plot${idleFx.plotsSeeded > 1 ? 's' : ''} from seed`);
      }
      if (idleFx.upgradesQueued > 0) {
        flash('Builders raise a hut loft — more beds for newcomers');
      }
      if (idleFx.foodGrown > 0) {
        watchFoodGrown += idleFx.foodGrown;
      }
      watchPulseAccum += physicsDt;
      if (watchPulseAccum >= 18) {
        watchPulseAccum = 0;
        const stats = tribeStats(tribe);
        const busyN = tribe.filter((t) => t.job !== 'idle').length;
        const qLeft = totalWorkLeft(colony);
        flash(
          `Tuft pulse · ${busyN}/${tribe.length} working · beds ${colony.bedsPlanted} · food +${watchFoodGrown} · work left ${qLeft}` +
            (watchFoodGrown === 0 && colony.bedsPlanted === 0
              ? ' · gardens still planting'
              : ''),
        );
        watchFoodGrown = 0;
        void stats;
      }
      growthAccum += physicsDt;
      if (growthAccum >= 7) {
        growthAccum = 0;
        const newcomer = tryGrowTribe(tribe, colony, tree.body, tree.xCenter, rng);
        if (newcomer) {
          const m = makeFigureMesh(newcomer.color, false);
          voxelRenderer.group.add(m);
          tribeMeshes.set(newcomer.id, m);
          flash(`${newcomer.name} the ${newcomer.role} joins the tuft (pop ${tribe.length})`);
        }
      }
      const doneHutsNow = colony.huts.filter((h) => h.done).length;
      const hutLevels = colony.huts.reduce((a, h) => a + (h.done ? h.level : 0), 0);
      if (doneHutsNow > lastDoneHuts) {
        flash(`Hut finished — ${doneHutsNow}/${colony.huts.length} standing`);
      } else if (hutLevels > lastHutLevels) {
        flash(`Hut upgraded — beds for ${tribeCapacity(colony)} on the tuft`);
      }
      lastDoneHuts = doneHutsNow;
      lastHutLevels = hutLevels;

      const sector = ring.sectors[ring.playerSector]!;
      const pondChance = 0.006 + sector.waterAbundance * 0.016;
      const moteChance = 0.01 + sector.floraRichness * 0.02;
      const preyChance = 0.008 + sector.faunaRichness * 0.018;

      tickPonds(ponds, physicsDt);
      tickPondTreePhysics(pondPhysics, ponds, tree.body, tree.xCenter, physicsDt);
      tickTreeWaterFilm(pondPhysics, tree.body, colony, tree.xCenter, physicsDt, rng);
      dripPondsIntoCisterns(ponds, colony, physicsDt);
      respawnPonds(ponds, rng, PHASE1_TREE.trunkLength, pondChance);
      tickMotes(motes, tree.body, colony, tree.xCenter, physicsDt);
      respawnMotes(motes, rng, PHASE1_TREE.trunkLength, moteChance);
      tickPrey(prey, physicsDt);
      respawnPrey(prey, rng, PHASE1_TREE.trunkLength, preyChance);

      if (fireField.size > 0) {
        fireField.tick(tree.body, physicsDt, rng);
      }

      vitalsFx = tickTreeVitals(
        vitals,
        colony,
        tree.body,
        physicsDt,
        rng,
        fireField.size,
        sector,
      );

      if (shouldTreeSnap(vitals, treeSnap, fireField.size)) {
        tryPerformSnap();
      }
      tickTreeSnap(treeSnap, physicsDt);

      if (tickStrategicRing(ring, physicsDt, rng)) {
        ringMap.render(ring);
        if (ring.day % 5 === 0) {
          flash(`Ring day ${ring.day} — tribes shift on the wheel`);
        }
      }

      if (treeSnap.snapped && Math.abs(treeSnap.homeOmega) > 0.02) {
        const cf = tumbleCentrifugal(
          player.x,
          player.y,
          player.z,
          treeSnap.homeOmega,
          tree.xCenter,
        );
        player.vx += cf.ax * physicsDt;
        player.vy += cf.ay * physicsDt;
        player.vz += cf.az * physicsDt;
      }
    }

    pondField.sync(ponds);
    preyRenderer.sync(prey);
    moteRenderer.sync(motes);
    wingRenderer.sync(wing);
    if (wing.mounted) {
      trajLine.setSamples(previewWingCoast(wing, wingInput, 28));
    } else {
      trajLine.object.visible = false;
    }

    // Remesh if tribe / fire / drought dirtied chunks
    if (tree.body.dirty.size > 0) {
      voxelRenderer.sync(tree.body);
    }

    // Home tumble lean after snap
    voxelRenderer.group.rotation.z = treeSnap.snapped
      ? Math.sin(treeSnap.homeSpin) * 0.22
      : 0;
    if (treeSnap.departing?.alive) {
      const h = treeSnap.departing;
      const t = bodyToThree(h.state.x, h.state.y, h.state.z);
      snapHalfRenderer.group.position.copy(t);
      snapHalfRenderer.group.rotation.set(h.spinPitch, h.spinYaw, h.spinRoll);
      snapHalfRenderer.group.visible = true;
    }

    playerMesh.visible = !wing.mounted;
    syncFigure(playerMesh, player, true);
    for (const p of tribe) {
      const m = tribeMeshes.get(p.id);
      if (m) syncFigure(m, p.body, false);
    }

    const ct = bodyToThree(player.x, player.y, player.z);
    const up3 = bodyToThree(player.upX, player.upY, player.upZ).normalize();
    const down = sampleDown(player.x, tree.xCenter);
    const down3 = bodyToThree(down.dx, down.dy, down.dz);
    gravArrow.position.copy(ct);
    if (!wing.mounted && down3.lengthSq() > 1e-6) {
      gravArrow.visible = true;
      gravArrow.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        down3.normalize(),
      );
    } else gravArrow.visible = false;

    orbit.setTarget(ct.x, ct.y, ct.z);
    const airborne =
      wing.mounted ||
      player.jumpLock > 0 ||
      (!player.onGround && player.mode === 'freefall');
    orbit.setTidalUp(
      up3.x,
      up3.y,
      up3.z,
      wing.mounted ? 0.15 : player.onGround ? 0.7 : 0.35,
      airborne,
    );
    orbit.update(wallDt);

    hudAccum += wallDt;
    if (hudAccum > 0.12) {
      hudAccum = 0;
      const stats = tribeStats(tribe);
      const hutsDone = colony.huts.filter((h) => h.done).length;
      const ground =
        player.groundBlock === Block.Foliage
          ? 'foliage (slow)'
          : player.groundBlock === Block.Bark || player.groundBlock === Block.Stockpile
            ? 'bark'
            : player.groundBlock === Block.Hut
              ? 'hut'
              : `block ${player.groundBlock}`;
      const busy = tribe.filter((t) => t.job !== 'idle').slice(0, 3);
      const intentLine =
        busy.length > 0
          ? busy.map((t) => `${t.name}: ${t.intent}`).join(' · ')
          : 'tribe at rest';
      const pondsAlive = ponds.filter((p) => p.alive).length;
      const waterVoxels = ponds.reduce((a, p) => a + pondWaterLeft(p), 0);
      const tethered = ponds.filter((p) => p.tethered && p.alive).length;
      const preyAlive = prey.filter((p) => p.alive).length;
      const motesAlive = motes.filter((m) => m.alive).length;
      const motesLodged = motes.filter((m) => m.alive && m.lodged).length;
      const modeLabel = wing.mounted
        ? 'wing-pod'
        : player.mode === 'freefall'
          ? 'swim'
          : player.mode;
      setStatus(
        [
          `Tick ${clock.tick} · ${clock.isPaused ? 'PAUSED' : clock.timeSpeed + '×'} · chunks ${voxelRenderer.chunkCount + skyTreeField.chunkCount}`,
          `You: ${modeLabel}${player.onGround ? ' cling' : ''} on ${ground} · hunger ${playerHunger.toFixed(0)} · food ${playerFood}` +
            (wing.mounted ? ` · fuel ${wing.fuel.toFixed(0)}/${wing.maxFuel}` : ''),
          `Bag  ${inventorySummary(inventory)}`,
          `Tree  health ${vitals.health.toFixed(0)} hyd ${vitals.hydration.toFixed(0)} integ ${vitals.integrity.toFixed(0)} orbit ${vitals.orbitOffset.toFixed(1)}${treeSnap.snapped ? ' · SNAPPED' : ''}${fireField.size ? ` · FIRE×${fireField.size}` : ''}`,
          `Colony T${colony.tier} · pop ${tribe.length}/${tribeCapacity(colony)} · food ${stockpile.food} · bark ${stockpile.bark} · wood ${stockpile.wood} · seeds ${stockpile.seeds} · energy ${colony.energy.toFixed(1)} · beds ${colony.bedsPlanted} · cistern ${colony.waterTotal.toFixed(0)}/${colony.cisterns.reduce((a, c) => a + c.capacity, 0)} · huts ${hutsDone}/${colony.huts.length}` +
            (colony.huts.some((h) => h.level > 1)
              ? ` (L${Math.max(...colony.huts.map((h) => h.level))})`
              : '') +
            ` · mine ${colony.mineQueue.length} · path ${colony.pathQueue.length} · plaza ${colony.plazaQueue.length} · garden ${colony.gardenQueue.length}`,
          `Sky  sector ${ring.playerSector} gas ${ring.sectors[ring.playerSector]!.gasDensity.toFixed(2)} · ponds ${pondsAlive}/${ponds.length} (${waterVoxels} H₂O) · tethered ${tethered} · prey ${preyAlive} · motes ${motesAlive} (${motesLodged} lodged) · ${skyTrees.length} trees · ring day ${ring.day}` +
            (treeSnap.departing?.alive ? ' · drifting half' : ''),
          `Jobs  mine ${stats.mining} gather ${stats.gathering} forage ${stats.foraging} haul ${stats.hauling} pave ${stats.paving} plaza ${stats.plaza} garden ${stats.gardening} build ${stats.building} cistern ${stats.cistern} fire ${stats.firefight} water ${stats.waterhaul}`,
          intentLine,
          `Tool: ${toolLabel(tool)}` + (toastT > 0 ? `  ·  ${toast}` : ''),
          '',
          'V wing · G hunt · U mote · H harpoon · C water · N snap · K Kendy · M ring · F5/F9 save',
        ].join('\n'),
      );
      renderVitalsBars({
        health: vitals.health,
        hydration: vitals.hydration,
        integrity: vitals.integrity,
        orbitOffset: vitals.orbitOffset,
        fuel: wing.mounted ? wing.fuel : undefined,
        maxFuel: wing.mounted ? wing.maxFuel : undefined,
      });
      setCrisis(vitals.crisis);
      updateToolBar(tool);
    }

    renderer.render(scene, camera);
  }

  buildToolBar();
  updateToolBar(tool);
  frame();
}

function toolLabel(t: BuildTool): string {
  switch (t) {
    case 'walk':
      return 'Walk';
    case 'dig':
      return 'Dig';
    case 'bark':
      return 'Place Bark';
    case 'wood':
      return 'Place Wood';
    case 'hut':
      return 'Place Hut';
    case 'harvest':
      return 'Harvest Foliage';
    case 'water':
      return 'Place Water';
    case 'fire':
      return 'Spark Fire';
  }
}

function blockName(b: number): string {
  switch (b) {
    case Block.Bark:
      return 'bark';
    case Block.Wood:
      return 'wood';
    case Block.Foliage:
      return 'leaf';
    case Block.Water:
      return 'water';
    case Block.Hut:
      return 'hut';
    case Block.Fire:
      return 'fire';
    default:
      return 'matter';
  }
}

function buildToolBar(): void {
  let bar = document.getElementById('toolbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'toolbar';
    document.getElementById('hud')?.appendChild(bar);
  }
  bar.innerHTML = `
    <button data-tool="walk">1 Walk</button>
    <button data-tool="dig">2 Dig</button>
    <button data-tool="bark">3 Bark</button>
    <button data-tool="wood">4 Wood</button>
    <button data-tool="hut">5 Hut</button>
    <button data-tool="harvest">6 Harvest</button>
    <button data-tool="water">7 Water</button>
    <button data-tool="fire">8 Fire</button>
  `;
  bar.style.pointerEvents = 'auto';
  bar.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.getAttribute('data-tool') as BuildTool;
      const code =
        t === 'walk'
          ? 'Digit1'
          : t === 'dig'
            ? 'Digit2'
            : t === 'bark'
              ? 'Digit3'
              : t === 'wood'
                ? 'Digit4'
                : t === 'hut'
                  ? 'Digit5'
                  : t === 'harvest'
                    ? 'Digit6'
                    : t === 'water'
                      ? 'Digit7'
                      : 'Digit8';
      window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    });
  });
}

function updateToolBar(tool: BuildTool): void {
  document.querySelectorAll('#toolbar button').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tool') === tool);
  });
}

function syncFigure(mesh: THREE.Group, c: ColonistState, _isPlayer: boolean): void {
  const ct = bodyToThree(c.x, c.y, c.z);
  // Walk bob along up when moving on ground
  const speed = Math.hypot(c.vx, c.vy, c.vz);
  const bob =
    c.onGround && speed > 0.8 ? Math.abs(Math.sin(c.walkPhase)) * 0.12 : 0;
  const up3 = bodyToThree(c.upX, c.upY, c.upZ);
  if (up3.lengthSq() > 1e-6) {
    up3.normalize();
    mesh.position.copy(ct).addScaledVector(up3, bob);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up3);
    // Slight lean into velocity
    if (speed > 1) {
      mesh.rotation.z += Math.sin(c.walkPhase) * 0.04;
    }
  } else {
    mesh.position.copy(ct);
  }
}

function makeFigureMesh(color: number, isPlayer: boolean): THREE.Group {
  // Characters are the only non-voxel figures — stacked cubes, craftable-looking.
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.45,
    flatShading: true,
    emissive: color,
    emissiveIntensity: isPlayer ? 0.4 : 0.22,
  });
  const s = isPlayer ? 0.55 : 0.42;
  const torso = new THREE.Mesh(new THREE.BoxGeometry(s, s * 1.35, s * 0.7), mat);
  torso.position.y = isPlayer ? 0.95 : 0.75;
  g.add(torso);
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(s * 0.72, s * 0.72, s * 0.72),
    mat,
  );
  head.position.y = isPlayer ? 1.85 : 1.45;
  g.add(head);
  if (isPlayer) {
    const beacon = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.28, 0.28),
      new THREE.MeshStandardMaterial({
        color: 0xffff66,
        emissive: 0xffff00,
        emissiveIntensity: 1.1,
        flatShading: true,
      }),
    );
    beacon.position.y = 2.35;
    g.add(beacon);
  }
  return g;
}

function seedFromUrl(): string | null {
  const q = new URLSearchParams(window.location.search).get('seed');
  return q && q.length > 0 ? q : null;
}

main();
