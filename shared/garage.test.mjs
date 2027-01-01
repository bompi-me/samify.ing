import assert from 'node:assert/strict'
import test from 'node:test'
import { computeConfigHash, readGarageConfig } from './garage.ts'

const setup = {
  colors: ['#001EFF', '#000000'], mode: 'gradient', angle: 45, projection: 'hybrid',
  secondaryMode: 'default', secondaryColor: '#232A27', finish: 'authored', glowIntensity: 1,
}

test('legacy garage entries keep brake lighting and reject invalid glow flags', () => {
  const saved = readGarageConfig(setup)
  assert.equal(saved.nameplateAlwaysOn, false)
  assert.equal(saved.patternAlwaysOn, false)
  assert.equal(readGarageConfig({ ...setup, nameplateAlwaysOn: 'false' }), null)
  assert.equal(readGarageConfig({ ...setup, patternAlwaysOn: 1 }), null)
})

test('independent glow preferences reuse the unlock and keep names private', () => {
  for (const mode of ['gradient', 'solid']) {
    const hash = computeConfigHash('ltw-topo', { ...setup, mode })
    for (const nameplateAlwaysOn of [true, false]) {
      for (const patternAlwaysOn of [true, false]) {
        const saved = readGarageConfig({ ...setup, mode, driverName: 'ODE', nameplateAlwaysOn, patternAlwaysOn })
        assert.equal(saved.nameplateAlwaysOn, nameplateAlwaysOn)
        assert.equal(saved.patternAlwaysOn, patternAlwaysOn)
        assert.ok(!('driverName' in saved))
        assert.equal(computeConfigHash('ltw-topo', saved), hash)
      }
    }
  }
})
