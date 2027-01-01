import * as THREE from 'three'

export interface GarageSlotRef {
  group: THREE.Group
  shadow: THREE.Mesh
  offset: number
  basePos: THREE.Vector3
  baseRotY: number
}

export type GarageTransitionMode = 'slide' | 'jump'

export interface CarEffectsUpdateResult {
  brake: number
  carOffsetX: number
  carOffsetZ: number
  carOffsetYaw: number
  isAnimating: boolean
}

const WHEEL_RADIUS = 0.433

function smootherstep01(t: number): number {
  const x = THREE.MathUtils.clamp(t, 0, 1)
  return x * x * x * (x * (x * 6 - 15) + 10)
}

/**
 * Continuous showroom arc pose for slot coordinate `s`:
 *   s =  0  -> center spotlight (0, 0, 0)
 *   s = ±1  -> visible side cars (±3.3, 0, -1.35), yaw ∓0.18
 *   s = ±2  -> off-screen staging wings (±9.4, 0, -3.4), yaw ∓0.34
 */
export function evaluateGarageArcPose(s: number, isPair: boolean): { x: number; z: number; rotY: number } {
  if (isPair) {
    return {
      x: s * 3.3,
      z: -0.8 * Math.abs(s),
      rotY: -0.18 * s,
    }
  }
  const abs = Math.abs(s)
  const sign = Math.sign(s)
  if (abs <= 1) {
    return {
      x: s * 3.3,
      z: -1.35 * abs * abs,
      rotY: -0.18 * s,
    }
  }
  // Smoothly extend beyond ±1 out past the camera frustum edges so cars enter/exit cleanly off-screen
  const extra = abs - 1
  return {
    x: sign * (3.3 + extra * 6.1),
    z: -(1.35 + extra * 2.05),
    rotY: -sign * (0.18 + extra * 0.16),
  }
}

export function createCarEffectsController() {
  let activeCar: THREE.Group | null = null
  let frontWheels: THREE.Object3D[] = []
  let rearWheels: THREE.Object3D[] = []

  let drivingTarget = false
  let wheelSpinSpeed = 0

  let taillightFlashTime = -1
  const TAILLIGHT_FLASH_DURATION = 0.72

  let garageAnimActive = false
  let garageAnimMode: GarageTransitionMode = 'slide'
  let garageAnimTime = 0
  let garageAnimDir = 0
  let garageAnimPrevEase = 0
  const GARAGE_SLIDE_DURATION = 0.78
  const GARAGE_JUMP_DURATION = 0.68

  const bindCar = (carScene: THREE.Group | null) => {
    activeCar = carScene
    frontWheels = []
    rearWheels = []
    if (!carScene) return
    carScene.traverse((obj) => {
      if (obj.name === 'Wheel_FL' || obj.name === 'Wheel_FR') {
        frontWheels.push(obj)
      } else if (obj.name === 'Wheel_RL' || obj.name === 'Wheel_RR') {
        rearWheels.push(obj)
      }
    })
  }

  const setDriving = (active: boolean) => {
    drivingTarget = active
  }

  const triggerTaillightFlash = () => {
    taillightFlashTime = 0
  }

  const triggerGarageTransition = (direction: number, mode: GarageTransitionMode) => {
    garageAnimActive = true
    garageAnimMode = mode
    garageAnimTime = 0
    garageAnimPrevEase = 0
    garageAnimDir = direction === 0 ? 1 : direction > 0 ? 1 : -1
  }

  const rollObjectWheels = (root: THREE.Object3D, deltaRad: number) => {
    root.traverse((obj) => {
      if (obj.name.startsWith('Wheel_')) {
        obj.rotation.x += deltaRad
      }
    })
  }

  const settleGarageSlots = (garageSlots: readonly GarageSlotRef[]) => {
    for (const slot of garageSlots) {
      slot.group.position.copy(slot.basePos)
      slot.group.rotation.set(0, slot.baseRotY, 0)
      slot.group.scale.setScalar(1)
      slot.group.visible = Math.abs(slot.offset) <= 1
    }
  }

  const update = (
    dt: number,
    garageSlots: readonly GarageSlotRef[],
    allowMotion: boolean
  ): CarEffectsUpdateResult => {
    const safeDt = Math.min(Math.max(dt, 0), 0.05)

    let brake = 0
    let carPosX = 0
    let carPosZ = 0
    let carYaw = 0
    let carRoll = 0
    let animating = false

    // 1. Taillight flash (skin switch / garage select greeting)
    if (taillightFlashTime >= 0) {
      taillightFlashTime += safeDt
      if (taillightFlashTime >= TAILLIGHT_FLASH_DURATION) {
        taillightFlashTime = -1
      } else {
        const u = taillightFlashTime / TAILLIGHT_FLASH_DURATION
        const pulse =
          u < 0.18
            ? smootherstep01(u / 0.18)
            : u < 0.38
              ? 1.0
              : Math.pow(1 - (u - 0.38) / 0.62, 1.8)
        brake = Math.max(brake, pulse)
        animating = true
      }
    }

    // 2. Drive (smooth rolling of all 4 wheels)
    const targetWheelSpin = drivingTarget ? 26 : 0
    wheelSpinSpeed = THREE.MathUtils.lerp(
      wheelSpinSpeed,
      targetWheelSpin,
      1 - Math.exp(-safeDt * (drivingTarget ? 4.8 : 2.8))
    )
    if (wheelSpinSpeed < 0.05 && !drivingTarget) wheelSpinSpeed = 0

    if (wheelSpinSpeed > 0.01) {
      animating = true
      if (allowMotion) {
        const delta = wheelSpinSpeed * safeDt
        for (const w of frontWheels) w.rotation.x += delta
        for (const w of rearWheels) w.rotation.x += delta
      }
    }

    // 3. Garage carousel slide (adjacent ±1 step) or direct showroom roll-in (far swatch jump)
    if (garageAnimActive) {
      if (!allowMotion) {
        garageAnimActive = false
        settleGarageSlots(garageSlots)
      } else if (garageAnimMode === 'jump') {
        garageAnimTime += safeDt
        const rawT = Math.min(1, garageAnimTime / GARAGE_JUMP_DURATION)
        const ease = smootherstep01(rawT)
        const dEase = Math.max(0, ease - garageAnimPrevEase)
        garageAnimPrevEase = ease
        const rem = 1 - ease

        // All 3 visible showroom cars glide cleanly forward from the rear of the bay
        const jumpDist = 3.2
        carPosZ -= jumpDist * rem
        const wheelDelta = (jumpDist * dEase) / WHEEL_RADIUS
        for (const w of frontWheels) w.rotation.x += wheelDelta
        for (const w of rearWheels) w.rotation.x += wheelDelta

        for (const slot of garageSlots) {
          const isVisibleSide = Math.abs(slot.offset) <= 1
          slot.group.visible = isVisibleSide
          if (!isVisibleSide) continue
          // Slight graceful stagger so side cars park right behind the center hero car
          const sideT = Math.min(1, Math.max(0, (rawT - 0.06) / 0.94))
          const sideEase = smootherstep01(sideT)
          slot.group.position.set(
            slot.basePos.x,
            slot.basePos.y,
            slot.basePos.z - jumpDist * (1 - sideEase)
          )
          slot.group.rotation.set(0, slot.baseRotY, 0)
          slot.group.scale.setScalar(1)
          rollObjectWheels(slot.group, wheelDelta * 0.92)
        }

        if (rawT >= 1) {
          garageAnimActive = false
          settleGarageSlots(garageSlots)
        } else {
          animating = true
        }
      } else {
        garageAnimTime += safeDt
        const rawT = Math.min(1, garageAnimTime / GARAGE_SLIDE_DURATION)
        const ease = smootherstep01(rawT)
        const dEase = Math.max(0, ease - garageAnimPrevEase)
        garageAnimPrevEase = ease
        const dir = garageAnimDir
        const isPair = garageSlots.length === 1

        if (isPair) {
          // 2-car garage: center and right slot swap cleanly along a smooth arc
          const pCenter = evaluateGarageArcPose(1 - ease, true)
          const pSide = evaluateGarageArcPose(ease, true)
          carPosX = pCenter.x
          carPosZ = pCenter.z + Math.sin(ease * Math.PI) * 0.35
          carYaw = pCenter.rotY
          const wheelDelta = (3.4 * dEase) / WHEEL_RADIUS
          for (const w of frontWheels) w.rotation.x += wheelDelta
          for (const w of rearWheels) w.rotation.x += wheelDelta

          const slot = garageSlots[0]
          slot.group.visible = true
          slot.group.position.set(pSide.x, slot.basePos.y, pSide.z - Math.sin(ease * Math.PI) * 0.35)
          slot.group.rotation.set(0, pSide.rotY, 0)
          rollObjectWheels(slot.group, -wheelDelta)
        } else {
          // 3+ car garage: every car glides continuously along slot coordinate s from (offset + dir) -> offset
          // Outgoing 3rd car (offset = -2 * dir) starts at -dir (exact previous visible side slot) and rolls off-screen!
          const centerS = dir * (1 - ease)
          const centerPose = evaluateGarageArcPose(centerS, false)
          carPosX = centerPose.x
          carPosZ = centerPose.z
          carYaw = centerPose.rotY
          carRoll = -dir * Math.sin(ease * Math.PI) * 0.011

          const centerWheelDelta = (3.6 * dEase) / WHEEL_RADIUS
          for (const w of frontWheels) w.rotation.x += centerWheelDelta
          for (const w of rearWheels) w.rotation.x += centerWheelDelta

          for (const slot of garageSlots) {
            const startS = slot.offset + dir
            // The far-side staging slot in the direction of motion (+2*dir) starts at ±3 (off-screen) and stays hidden
            if (Math.abs(startS) > 2.01) {
              slot.group.visible = false
              continue
            }
            const curS = THREE.MathUtils.lerp(startS, slot.offset, ease)
            const pose = evaluateGarageArcPose(curS, false)
            slot.group.visible = true
            slot.group.position.set(pose.x, slot.basePos.y, pose.z)
            slot.group.rotation.set(0, pose.rotY, -dir * Math.sin(ease * Math.PI) * 0.009)
            slot.group.scale.setScalar(1)
            const distMul = Math.abs(slot.offset) === 2 || Math.abs(startS) === 2 ? 1.55 : 1.0
            rollObjectWheels(slot.group, centerWheelDelta * distMul * (slot.offset === -dir ? -0.85 : 1.0))
          }
        }

        if (rawT >= 1) {
          garageAnimActive = false
          settleGarageSlots(garageSlots)
        } else {
          animating = true
        }
      }
    } else if (garageSlots.length > 0) {
      // Ensure off-screen staging slots (-2 / +2) stay hidden at rest
      for (const slot of garageSlots) {
        slot.group.visible = Math.abs(slot.offset) <= 1
      }
    }

    if (activeCar) {
      activeCar.position.set(carPosX, 0, carPosZ)
      activeCar.rotation.set(0, carYaw, carRoll)
    }

    return {
      brake,
      carOffsetX: carPosX,
      carOffsetZ: carPosZ,
      carOffsetYaw: carYaw,
      isAnimating: animating,
    }
  }

  return {
    bindCar,
    setDriving,
    triggerTaillightFlash,
    triggerGarageTransition,
    update,
  }
}
