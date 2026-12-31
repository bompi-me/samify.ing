import assert from 'node:assert/strict'
import test from 'node:test'
import { nameError, nameMask, onNamePlate, plate, stampName } from './driverName.ts'

test('empty names preserve the original and invalid names cannot generate lettering', () => {
  assert.equal(nameError(''), '')
  assert.equal(nameMask(''), null)
  for (const name of [
    '---', 'A B', 'A'.repeat(13), 'SH1T', 'F_U-C_K', 'SCHEISS', 'TM_FUUUCK',
    'ARSCHLOCH', 'HUR3NS0HN', 'HITLER', 'TM_ASS', 'WANKER', 'F1CK-D1CH',
  ]) {
    assert.ok(nameError(name), name)
    assert.equal(nameMask(name), null, name)
  }
})

test('ordinary player names with incidental matches remain valid', () => {
  for (const name of [
    'SAMIFYING', 'BOMPI', 'CLASSIC', 'ASSASSIN42', 'TITAN', 'SCRAPIE', 'SPACER',
    'MISTER', 'FLATOUT', 'COCKPIT', 'SCUNTHORPE', 'BUTTERFLY', 'LTW_42-X',
  ]) {
    assert.equal(nameError(name), '', name)
  }
})

test('short and wide names fit on the rear panel with dark padding', () => {
  for (const name of ['I', 'LTW_42-X', 'W'.repeat(12)]) {
    const mask = nameMask(name)
    assert.ok(mask.some(Boolean))
    assert.ok(!mask.slice(0, plate.width * 12).some(Boolean))
    assert.ok(!mask.slice(-plate.width * 12).some(Boolean))
  }
})

test('Topo letters use contour ink and brake alpha only inside the rear panel', () => {
  const mask = nameMask('BOMPI')
  const data = new Uint8Array(4096 * 4096 * 4)
  for (const size of [2048, 4096]) {
    const step = 4096 / size
    const start = 4 * (plate.y / step * size + plate.x / step)
    data[start - 1] = 157
    stampName(data, size, mask, 'glow', true)
    assert.equal(data[start - 1], 157)
    assert.equal(onNamePlate(plate.x / step - 1, plate.y / step, size), false)
    let brightest = 0
    for (let y = plate.y / step; y < (plate.y + plate.height) / step; y++) {
      for (let x = plate.x / step; x < (plate.x + plate.width) / step; x++) {
        const i = 4 * (y * size + x)
        assert.ok(onNamePlate(x, y, size))
        assert.equal(data[i + 3], 3)
        if (data[i] > data[brightest]) brightest = i
      }
    }
    assert.equal(data[brightest], 255)
    stampName(data, size, mask, 'base', true)
    assert.deepEqual([...data.slice(brightest, brightest + 3)], [255, 255, 255])
    stampName(data, size, mask, 'paint', true)
    assert.deepEqual([...data.slice(brightest, brightest + 3)], [255, 0, 0])
  }
})

test('glow inherits the original ink and trigger without touching adjacent lights', () => {
  for (const size of [2048, 4096]) {
    const data = new Uint8Array(size * size * 4)
    const offset = (x, y) => 4 * (Math.floor(y * size / 4096) * size + Math.floor(x * size / 4096))
    data.set([0, 255, 132, 97], offset(plate.inkX, plate.inkY))
    const start = offset(plate.x, plate.y)
    data[start - 1] = 128
    stampName(data, size, nameMask('BOMPI'), 'glow')
    assert.deepEqual([...data.slice(start - 1, start + 4)], [128, 0, 0, 0, 97])
    assert.equal(data[offset(plate.inkX, plate.inkY) + 1], 0)
    assert.ok(data.includes(255))
  }
})
