export const arithmeticLimit = 180;
const precedence = new Map([['+', 1], ['-', 1], ['*', 2], ['/', 2], ['%', 2], ['^', 4]]);

export function calculate(source: string): number {
  if (source.length > arithmeticLimit) throw new Error('Expression is too long.');
  const matched = source.match(/\d+(?:\.\d*)?|\.\d+|[()+*/%^-]|[\t\r\n ]+/gu) ?? [];
  const tokens = matched.filter((token) => token.trim());
  if (tokens.length > 90 || !tokens.length || matched.join('') !== source) throw new Error('Enter a valid arithmetic expression.');
  let position = 0;

  function bounded(value: number): number {
    if (!Number.isFinite(value) || Math.abs(value) > 1e100) throw new Error('The result is outside the calculator range.');
    return Object.is(value, -0) ? 0 : value;
  }

  function apply(left: number, operator: string, right: number): number {
    if ((operator === '/' || operator === '%') && right === 0) throw new Error('Division by zero.');
    switch (operator) {
      case '+': return left + right;
      case '-': return left - right;
      case '*': return left * right;
      case '/': return left / right;
      case '%': return left % right;
      case '^': {
        if (Math.abs(right) > 100) throw new Error('The exponent is outside the calculator range.');
        return left ** right;
      }
      default: throw new Error('Enter a valid arithmetic expression.');
    }
  }

  function expression(minimum: number, depth: number): number {
    if (depth > 16) throw new Error('Expression nesting is too deep.');
    const first = tokens[position++];
    let value: number;
    if (first === '+' || first === '-') value = expression(3, depth + 1) * (first === '-' ? -1 : 1);
    else if (first === '(') {
      value = expression(0, depth + 1);
      if (tokens[position++] !== ')') throw new Error('Enter a valid arithmetic expression.');
    } else if (first && /^[\d.]+$/u.test(first)) value = Number(first);
    else throw new Error('Enter a valid arithmetic expression.');
    value = bounded(value);
    for (;;) {
      const operator = tokens[position];
      const priority = precedence.get(operator);
      if (priority === undefined || priority < minimum) return value;
      position++;
      value = bounded(apply(value, operator, expression(operator === '^' ? priority : priority + 1, depth + 1)));
    }
  }

  const value = expression(0, 0);
  if (position !== tokens.length) throw new Error('Enter a valid arithmetic expression.');
  return value;
}
