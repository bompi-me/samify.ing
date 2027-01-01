import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { createCarEffectsController } from './carEffects.ts'

test('two garage cars keep their lanes through reversals and return to the studio', () => {
  const effects = createCarEffectsController()
  const main = new THREE.Group()
  const slot = { index: 1, group: new THREE.Group(), offset: 1, basePos: new THREE.Vector3() }
  effects.bindCar(main)
  // StadiumCar spans 2.55 m across and 4.5 m front to back.
  const bounds = new THREE.Box3(new THREE.Vector3(-1.275, 0, -2.25), new THREE.Vector3(1.275, 1.05, 2.25))
  const box = car => bounds.clone().applyMatrix4(car.matrix)
  const step = (dt, motion = true) => {
    const state = effects.update(dt, [slot], motion)
    const [left, right] = slot.index === 1 ? [main, slot.group] : [slot.group, main]
    left.updateMatrix()
    right.updateMatrix()
    assert.ok(box(left).max.x < box(right).min.x)
    return state
  }
  step(0)
  for (const frames of [20, 8, 60, 60]) {
    const before = main.position.clone()
    slot.index = 1 - slot.index
    effects.triggerGarageTransition(slot.index ? -1 : 1, 'slide')
    step(0)
    assert.ok(before.distanceTo(slot.group.position) < 1e-8)
    for (let frame = 0; frame < frames; frame++) step(1 / 60)
    if (frames === 60) assert.ok(main.position.z > slot.group.position.z)
  }
  slot.index = 0
  assert.equal(step(0, false).isAnimating, false)
  assert.ok(main.position.z > slot.group.position.z)
  effects.update(0, [], true)
  assert.equal(main.position.length(), 0)
  assert.equal(main.rotation.y, 0)
})
