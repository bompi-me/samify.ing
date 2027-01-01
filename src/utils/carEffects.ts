import * as THREE from 'three'

export interface GarageSlotRef {
  group: THREE.Group
  shadow: THREE.Mesh
  basePos: THREE.Vector3
  baseRotY: number
}

export interface CarEffectsUpdateResult {
  brake: number
  carOffsetX: number
  carOffsetZ: number
  carOffsetYaw: number
  isAnimating: boolean
}

export function createCarEffectsController() {
  let activeCar: THREE.Group | null = null
  let frontWheels: THREE.Object3D[] = []
  let rearWheels: THREE.Object3D[] = []

  let drivingTarget = false
  let wheelSpinSpeed = 0

  let taillightFlashTime = -1
  const TAILLIGHT_FLASH_DURATION = 0.68

  let garageSlideActive = false
  let garageSlideTime = 0
  let garageSlideDir = 0
  const GARAGE_SLIDE_DURATION = 0.46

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

  const triggerGarageSlide = (direction: number) => {
    if (direction === 0) return
    garageSlideActive = true
    garageSlideTime = 0
    garageSlideDir = direction > 0 ? 1 : -1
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
    let animating = false

    // 1. Taillight flash (skin switch / garage select greeting)
    if (taillightFlashTime >= 0) {
      taillightFlashTime += safeDt
      if (taillightFlashTime >= TAILLIGHT_FLASH_DURATION) {
        taillightFlashTime = -1
      } else {
        const u = taillightFlashTime / TAILLIGHT_FLASH_DURATION
        const pulse =
          u < 0.16
            ? u / 0.16
            : u < 0.36
              ? 1.0
              : Math.pow(1 - (u - 0.36) / 0.64, 1.8)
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

    // 3. Garage carousel slide
    if (garageSlideActive) {
      if (!allowMotion) {
        garageSlideActive = false
        for (const slot of garageSlots) {
          slot.group.position.copy(slot.basePos)
          slot.group.rotation.y = slot.baseRotY
        }
      } else {
        garageSlideTime += safeDt
        const rawT = Math.min(1, garageSlideTime / GARAGE_SLIDE_DURATION)
        const ease = 1 - Math.pow(1 - rawT, 3)
        const rem = 1 - ease
        const dir = garageSlideDir

        carPosX += dir * 3.3 * rem
        carPosZ += -1.35 * rem
        carYaw += -dir * 0.18 * rem

        const wheelSlideDelta = (safeDt / GARAGE_SLIDE_DURATION) * 2.4 * (1 - rawT)
        for (const w of frontWheels) w.rotation.x += wheelSlideDelta
        for (const w of rearWheels) w.rotation.x += wheelSlideDelta

        for (const slot of garageSlots) {
          const isOldCenterSlot = Math.sign(slot.basePos.x) === -dir
          if (isOldCenterSlot) {
            slot.group.position.set(
              slot.basePos.x * ease,
              slot.basePos.y,
              slot.basePos.z * ease
            )
            slot.group.rotation.y = slot.baseRotY * ease
          } else {
            slot.group.position.set(
              slot.basePos.x + dir * 2.2 * rem,
              slot.basePos.y,
              slot.basePos.z - 0.9 * rem
            )
            slot.group.rotation.y = slot.baseRotY - dir * 0.12 * rem
          }
        }

        if (rawT >= 1) {
          garageSlideActive = false
          for (const slot of garageSlots) {
            slot.group.position.copy(slot.basePos)
            slot.group.rotation.y = slot.baseRotY
          }
        } else {
          animating = true
        }
      }
    }

    if (activeCar) {
      activeCar.position.set(carPosX, 0, carPosZ)
      activeCar.rotation.set(0, carYaw, 0)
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
    triggerGarageSlide,
    update,
  }
}
