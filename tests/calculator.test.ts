import assert from 'node:assert/strict';
import test from 'node:test';
import { calculate } from '../src/shared/calculator';

test('calculator supports decimal arithmetic, normal precedence, unary signs and bounded powers', () => {
  assert.equal(calculate('(12 + 6) / 3'), 6);
  assert.equal(calculate('2^3^2'), 512);
  assert.equal(calculate('-2^2'), -4);
  assert.equal(calculate('(-2)^2'), 4);
  assert.equal(calculate('1 + 5 % 3 * .5'), 2);
  assert.equal(calculate('2^-3'), .125);
});

test('calculator rejects invalid tokens, incomplete input, nonfinite arithmetic and excessive work', () => {
  for (const value of ['sqrt(4)', '2x', '1 .5', '2(3)', '5+', '(5', 'globalThis.test', '2**3']) {
    assert.throws(() => calculate(value), /valid arithmetic/u);
  }
  assert.throws(() => calculate('1/(5-5)'), /Division by zero/u);
  assert.throws(() => calculate('2^101'), /exponent/u);
  assert.throws(() => calculate('('.repeat(24) + '1' + ')'.repeat(24)), /nesting/u);
  assert.throws(() => calculate('9'.repeat(190)), /too long/u);
});
