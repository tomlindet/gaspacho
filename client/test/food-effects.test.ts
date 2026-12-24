// Unit tests for fantasy food effects (fire, freeze, ghost), upgraded effects, and eat popups.
import { type Asset, FOOD_EFFECTS, FR, partitionAssetCatalog } from '@gaspacho/shared'
import { describe, expect, it } from 'vitest'

import {
  BOUNCY_SHOCKWAVE_RADIUS_PX,
  createGameSimulation,
  createInputState,
  EAT_POPUP_DURATION_SEC,
  type EnemyEntity,
  FIRE_SHOOT_INTERVAL_SEC,
  FREEZE_AURA_RADIUS_PX,
  getBossArenaBounds,
  GHOST_CONFUSE_RADIUS_PX,
  stepSimulation
} from '../src/game/simulation.ts'

function makeAsset(id: string, category: Asset['category'], meta: Asset['meta'] = {}): Asset {
  return {
    category,
    createdAt: 1,
    deletedAt: null,
    heightPx: 64,
    id,
    meta,
    name: id,
    spriteUrl: `/media/sprites/${id}.webp`,
    widthPx: 64
  }
}

function makeEnemy(
  spawnId: string,
  x: number,
  y: number,
  overrides: Partial<EnemyEntity> = {}
): EnemyEntity {
  return {
    assetId: 'slime',
    chilledSec: 0,
    confusedSec: 0,
    facingX: -1,
    frozenSec: 0,
    hitFlashSec: 0,
    hp: 3,
    isBlob: false,
    isExplosive: false,
    isGigaBoss: false,
    isMega: false,
    isMiniBlob: false,
    isTall: false,
    maxHp: 3,
    scale: 1,
    spawnId,
    spawnInvulnSec: 0,
    stompCooldownSec: 0,
    variantIndex: 0,
    vx: 0,
    vy: 0,
    wanderAngle: 0,
    wanderTimerSec: 5,
    wobblePhase: 0,
    x,
    y,
    ...overrides
  }
}

function makeSim(extraAssets: Asset[] = []) {
  const assets = [
    makeAsset('slime', 'enemy', { enemyHp: 3 }),
    makeAsset('sword', 'weapon', { weaponKind: 'blunt', weaponReachPx: 72 }),
    makeAsset('chest', 'story', { storyRole: 'chest' }),
    ...extraAssets
  ]
  const sim = createGameSimulation({
    assets,
    catalog: partitionAssetCatalog(assets),
    heroAssetId: null,
    heroFallbackKey: 'patate',
    viewH: 720,
    viewW: 1280,
    worldSeed: 101
  })
  sim.decors = []
  sim.enemies = []
  sim.chests = []
  sim.foods = []
  sim.weapons = []
  sim.mounts = []
  sim.animals = []
  return sim
}

describe('fantasy food effects: fire, freeze, ghost', () => {
  it('auto-fires fireballs with no weapon equipped to damage enemies and open chests', () => {
    const sim = makeSim()
    sim.player.weapon = null
    sim.player.facingX = 1
    sim.player.facingAngle = 0
    sim.player.foodEffect = 'fire'
    sim.player.foodEffectTimerSec = 10
    sim.player.fireCooldownSec = 0.05

    const enemy = makeEnemy('fire-target', sim.player.x + 120, sim.player.y, { hp: 3 })
    sim.enemies = [enemy]

    // First shot fires cleanly after cooldown and travels right into the enemy.
    for (let i = 0; i < 15; i++) {
      stepSimulation(sim, createInputState(), 0.04)
    }
    expect(enemy.hp).toBeLessThan(3)

    // Next shot opens a chest directly ahead.
    sim.enemies = []
    sim.projectiles = []
    sim.chests = [
      {
        assetId: 'chest',
        bobPhase: 0,
        scale: 1,
        spawnId: 'fire-chest',
        variantIndex: 0,
        x: sim.player.x + 120,
        y: sim.player.y
      }
    ]
    sim.player.fireCooldownSec = FIRE_SHOOT_INTERVAL_SEC * 0.1
    for (let i = 0; i < 20 && sim.chests.length > 0; i++) {
      stepSimulation(sim, createInputState(), 0.04)
    }
    expect(sim.chests).toHaveLength(0)
    expect(sim.weapons.length).toBeGreaterThan(0)
  })

  it('freezes regular enemies inside aura and chills the Giga-Boss instead of full freeze', () => {
    const sim = makeSim()
    sim.player.foodEffect = 'freeze'
    sim.player.foodEffectTimerSec = 10

    const regular = makeEnemy('reg', sim.player.x + FREEZE_AURA_RADIUS_PX - 40, sim.player.y)
    const boss = makeEnemy('boss', sim.player.x - 100, sim.player.y, {
      hp: 10,
      isGigaBoss: true,
      isMega: true,
      maxHp: 10,
      scale: 2.5
    })
    sim.enemies = [regular, boss]

    stepSimulation(sim, createInputState(), 0.05)

    expect(regular.frozenSec).toBeGreaterThan(0)
    expect(boss.frozenSec).toBe(0)
    expect(boss.chilledSec).toBeGreaterThan(0)

    // Regular enemy halts chasing while frozen.
    const frozenX = regular.x
    stepSimulation(sim, createInputState(), 0.05)
    expect(regular.x).toBeCloseTo(frozenX, 2)

    // Frozen contact does not knock back the player.
    regular.x = sim.player.x + 10
    regular.y = sim.player.y
    sim.player.vx = 0
    sim.player.vy = 0
    sim.player.invulnSec = 0
    stepSimulation(sim, createInputState(), 0.016)
    expect(Math.hypot(sim.player.vx, sim.player.vy)).toBe(0)

    // Chilled Giga-Boss moves noticeably slower than unchilled.
    const simNormal = makeSim()
    const bossNormal = makeEnemy('boss-n', simNormal.player.x - 100, simNormal.player.y, {
      hp: 10,
      isGigaBoss: true,
      isMega: true,
      maxHp: 10,
      scale: 2.5
    })
    simNormal.enemies = [bossNormal]
    for (let i = 0; i < 6; i++) {
      stepSimulation(simNormal, createInputState(), 0.05)
    }
    for (let i = 0; i < 5; i++) {
      stepSimulation(sim, createInputState(), 0.05)
    }
    expect(Math.abs(boss.vx)).toBeLessThan(Math.abs(bossNormal.vx) * 0.7)
  })

  it('lets ghost glide through solid decor, confuse nearby enemies, and stay inside boss arena', () => {
    const sim = makeSim()
    sim.player.foodEffect = 'ghost'
    sim.player.foodEffectTimerSec = 10

    const wallX = sim.player.x + 42
    sim.decors = [
      {
        assetId: null,
        rustleTimerSec: 0,
        scale: 1,
        solid: true,
        spawnId: 'solid-wall',
        variantIndex: 0,
        wide: false,
        x: wallX,
        y: sim.player.y + 10
      }
    ]
    const nearby = makeEnemy('ghost-mob', sim.player.x + GHOST_CONFUSE_RADIUS_PX - 50, sim.player.y)
    const startMobX = nearby.x
    sim.enemies = [nearby]

    const input = createInputState()
    input.heldCodes.add('ArrowRight')
    for (let i = 0; i < 12; i++) {
      stepSimulation(sim, input, 0.04)
    }
    // Passed straight past the solid decor center!
    expect(sim.player.x).toBeGreaterThan(wallX + 20)
    // Enemy became confused and wandered away instead of chasing left toward the hero.
    expect(nearby.confusedSec).toBeGreaterThan(0)
    expect(nearby.x).toBeGreaterThan(startMobX)

    // Still clamped to Giga-Boss arena bounds when active.
    sim.story.pedestal.bossActive = true
    sim.story.pedestal.bossSplashTimerSec = 0
    const bounds = getBossArenaBounds(sim)
    sim.player.x = bounds.maxX + 180
    stepSimulation(sim, createInputState(), 0.016)
    expect(sim.player.x).toBe(bounds.maxX)
  })
})

describe('upgraded food effects & eat popups', () => {
  it('applies tiny 1.25x speed boost compared to normal movement', () => {
    const simNormal = makeSim()
    const simTiny = makeSim()
    simTiny.player.foodEffect = 'tiny'
    simTiny.player.foodEffectTimerSec = 10

    const move = createInputState()
    move.heldCodes.add('ArrowRight')
    for (let i = 0; i < 20; i++) {
      stepSimulation(simNormal, move, 0.04)
      stepSimulation(simTiny, move, 0.04)
    }
    expect(simTiny.player.vx).toBeGreaterThan(simNormal.player.vx * 1.2)
  })

  it('launches bumped regular enemies away during rainbow with zero hero knockback', () => {
    const sim = makeSim()
    sim.player.foodEffect = 'rainbow'
    sim.player.foodEffectTimerSec = 10
    sim.player.vx = 0
    sim.player.vy = 0
    sim.player.invulnSec = 0

    const enemy = makeEnemy('rb-enemy', sim.player.x + 18, sim.player.y)
    sim.enemies = [enemy]

    stepSimulation(sim, createInputState(), 0.016)
    expect(enemy.vx).toBeGreaterThan(400)
    expect(sim.player.invulnSec).toBe(0)
    expect(Math.hypot(sim.player.vx, sim.player.vy)).toBe(0)
  })

  it('boings nearby regular enemies away on bouncy hop landing', () => {
    const sim = makeSim()
    sim.player.foodEffect = 'bouncy'
    sim.player.foodEffectTimerSec = 10
    sim.player.vx = 180
    sim.player.walkPhase = Math.PI * 1.95 // right before landing (prevSin < 0 -> nextSin >= 0)

    const enemy = makeEnemy(
      'boing-enemy',
      sim.player.x + BOUNCY_SHOCKWAVE_RADIUS_PX - 40,
      sim.player.y
    )
    sim.enemies = [enemy]

    const move = createInputState()
    move.heldCodes.add('ArrowRight')
    stepSimulation(sim, move, 0.03)

    expect(enemy.vx).toBeGreaterThan(250)
  })

  it('sets eatPopup with localized French banner when eating food and clears after duration', () => {
    for (const effect of FOOD_EFFECTS) {
      const sim = makeSim()
      sim.foods = [
        {
          assetId: null,
          bobPhase: 0,
          effect,
          scale: 1,
          spawnId: `food:${effect}`,
          variantIndex: 0,
          x: sim.player.x + 8,
          y: sim.player.y
        }
      ]
      stepSimulation(sim, createInputState(), 0.016)

      expect(sim.player.foodEffect).toBe(effect)
      expect(sim.eatPopup).not.toBeNull()
      expect(sim.eatPopup?.label).toBe(FR.arcade.foodPopups[effect])
      expect(sim.eatPopup?.totalSec).toBeCloseTo(EAT_POPUP_DURATION_SEC, 2)

      for (let i = 0; i < 40; i++) {
        stepSimulation(sim, createInputState(), 0.04)
      }
      expect(sim.eatPopup).toBeNull()
    }
  })
})
