import assert from 'node:assert/strict';
import {
  computeEan13CheckDigit,
  encodeEan13Bits,
  generateUniqueEan13,
  isValidEan13,
} from '../ean13';

// 1. Vectores oficiales GS1
assert.equal(computeEan13CheckDigit('400638133393'), '1');
assert.equal(isValidEan13('4006381333931'), true);
assert.equal(computeEan13CheckDigit('590123412345'), '7');
assert.equal(isValidEan13('5901234123457'), true);

// 2. Códigos inválidos rechazados
assert.equal(isValidEan13('4006381333932'), false);
assert.equal(isValidEan13('12345'), false);
assert.equal(isValidEan13('200001000001A'), false);

// 3. Estructura exacta de 95 módulos binarios EAN-13
const bits = encodeEan13Bits('5901234123457');
assert.equal(bits.length, 95);
assert.equal(bits.slice(0, 3), '101', 'Guarda izquierda debe ser 101');
assert.equal(bits.slice(45, 50), '01010', 'Guarda central debe ser 01010');
assert.equal(bits.slice(92, 95), '101', 'Guarda derecha debe ser 101');
assert.match(bits, /^[01]{95}$/);

// 4. Generación secuencial única evitando duplicados existentes
const first = generateUniqueEan13([]);
assert.equal(isValidEan13(first), true);
assert.ok(first.startsWith('200001000001'));

const second = generateUniqueEan13([first]);
assert.equal(isValidEan13(second), true);
assert.notEqual(second, first);
assert.ok(second.startsWith('200001000002'));

console.log('✅ OK: Motor GS1 EAN-13 verificado (dígitos verificadores, 95 módulos y generación única).');
