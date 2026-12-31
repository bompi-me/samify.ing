import assert from 'node:assert/strict'
import test from 'node:test'
import { nameError, nameMask, plate, stampName } from './driverName.ts'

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

test('short and wide names fit inside the cockpit with dark padding', () => {
  for (const name of ['I', 'LTW_42-X', 'W'.repeat(12)]) {
    const mask = nameMask(name)
    assert.ok(mask.some(Boolean))
    assert.ok(!mask.slice(0, plate.width * 12).some(Boolean))
    assert.ok(!mask.slice(-plate.width * 12).some(Boolean))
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
