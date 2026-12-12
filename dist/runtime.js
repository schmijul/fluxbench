/**
 * A deliberately small, deterministic Arduino interpreter for the browser.
 * It accepts only the language features used by Fluxbench examples and
 * never evaluates sketch text as JavaScript.
 */

export const DEFAULT_SKETCH = `const int enablePin = 7;
void setup(){ pinMode(enablePin, OUTPUT); }
void loop(){ digitalWrite(enablePin,HIGH);delay(1000);digitalWrite(enablePin,LOW);delay(1000); }`;

const MAX_ADVANCE_MS = 60 * 60 * 1000;
const MAX_STEPS_PER_ADVANCE = 100000;
const BUILT_INS = Object.freeze({
  HIGH: 1,
  LOW: 0,
  INPUT: 0,
  OUTPUT: 1,
  INPUT_PULLUP: 2,
  true: 1,
  false: 0,
});

class SketchError extends Error {
  constructor(line, message) {
    super(`Line ${line}: ${message}`);
    this.name = "SketchError";
  }
}

function tokenize(source) {
  const tokens = [];
  let index = 0;
  let line = 1;

  const add = (type, value, tokenLine = line) => tokens.push({ type, value, line: tokenLine });
  const peek = (offset = 0) => source[index + offset];

  while (index < source.length) {
    const char = peek();

    if (char === " " || char === "\t" || char === "\r") {
      index += 1;
      continue;
    }
    if (char === "\n") {
      line += 1;
      index += 1;
      continue;
    }
    if (char === "/" && peek(1) === "/") {
      index += 2;
      while (index < source.length && peek() !== "\n") index += 1;
      continue;
    }
    if (char === "/" && peek(1) === "*") {
      const startLine = line;
      index += 2;
      while (index < source.length && !(peek() === "*" && peek(1) === "/")) {
        if (peek() === "\n") line += 1;
        index += 1;
      }
      if (index >= source.length) throw new SketchError(startLine, "unterminated comment.");
      index += 2;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      const start = index;
      const tokenLine = line;
      index += 1;
      while (index < source.length && /[A-Za-z0-9_]/.test(peek())) index += 1;
      add("identifier", source.slice(start, index), tokenLine);
      continue;
    }
    if (/[0-9]/.test(char)) {
      const start = index;
      const tokenLine = line;
      if (char === "0" && (peek(1) === "x" || peek(1) === "X")) {
        index += 2;
        const digits = index;
        while (index < source.length && /[0-9A-Fa-f]/.test(peek())) index += 1;
        if (index === digits) throw new SketchError(tokenLine, "invalid hexadecimal number.");
      } else {
        index += 1;
        while (index < source.length && /[0-9]/.test(peek())) index += 1;
      }
      add("number", Number(source.slice(start, index)), tokenLine);
      continue;
    }
    if (char === '"') {
      const tokenLine = line;
      let value = "";
      index += 1;
      while (index < source.length && peek() !== '"') {
        if (peek() === "\n") throw new SketchError(tokenLine, "unterminated string literal.");
        if (peek() === "\\") {
          const escaped = peek(1);
          if (escaped === undefined) break;
          const replacements = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" };
          value += Object.prototype.hasOwnProperty.call(replacements, escaped) ? replacements[escaped] : escaped;
          index += 2;
        } else {
          value += peek();
          index += 1;
        }
      }
      if (peek() !== '"') throw new SketchError(tokenLine, "unterminated string literal.");
      index += 1;
      add("string", value, tokenLine);
      continue;
    }

    const pair = source.slice(index, index + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(pair)) {
      add("symbol", pair);
      index += 2;
      continue;
    }
    if ("{}();,.=<>!+-*/%".includes(char)) {
      add("symbol", char);
      index += 1;
      continue;
    }
    throw new SketchError(line, `unsupported character "${char}".`);
  }

  tokens.push({ type: "eof", value: "<end of file>", line });
  return tokens;
}

class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.position = 0;
  }

  current() {
    return this.tokens[this.position];
  }

  is(value) {
    return this.current().value === value;
  }

  take() {
    const token = this.current();
    this.position += 1;
    return token;
  }

  expect(value, message = `expected "${value}".`) {
    if (!this.is(value)) throw new SketchError(this.current().line, message);
    return this.take();
  }

  expectIdentifier(message = "expected an identifier.") {
    if (this.current().type !== "identifier") throw new SketchError(this.current().line, message);
    return this.take();
  }

  parseProgram() {
    const declarations = [];
    const functions = Object.create(null);

    while (this.current().type !== "eof") {
      if (this.is("const")) {
        declarations.push(this.parseDeclaration());
      } else if (this.is("void")) {
        const fn = this.parseFunction();
        if (functions[fn.name]) throw new SketchError(fn.line, `function ${fn.name}() is defined more than once.`);
        functions[fn.name] = fn;
      } else {
        throw new SketchError(this.current().line, "only const int declarations and the setup() and loop() functions are allowed here.");
      }
    }

    if (!functions.setup) throw new SketchError(1, "missing setup() function.");
    if (!functions.loop) throw new SketchError(1, "missing loop() function.");
    return { declarations, functions };
  }

  parseDeclaration() {
    const line = this.expect("const").line;
    this.expect("int", "expected type int after const.");
    const name = this.expectIdentifier().value;
    this.expect("=", "expected " + '"="' + " in constant declaration.");
    const value = this.parseExpression();
    this.expect(";", "expected \";\" after declaration.");
    return { name, value, line };
  }

  parseFunction() {
    const line = this.expect("void").line;
    const nameToken = this.expectIdentifier("expected a function name.");
    if (nameToken.value !== "setup" && nameToken.value !== "loop") {
      throw new SketchError(nameToken.line, `function ${nameToken.value}() is not supported.`);
    }
    this.expect("(");
    this.expect(")", "setup() and loop() cannot have parameters.");
    return { name: nameToken.value, body: this.parseBlock(), line };
  }

  parseBlock() {
    this.expect("{", "expected block beginning with \"{\".");
    const statements = [];
    while (!this.is("}")) {
      if (this.current().type === "eof") throw new SketchError(this.current().line, "unterminated block; expected \"}\".");
      statements.push(this.parseStatement());
    }
    this.take();
    return statements;
  }

  parseStatement() {
    if (this.is("if")) return this.parseIf();
    if (this.is("{")) return { type: "block", body: this.parseBlock(), line: this.current().line };
    if (this.is(";")) {
      const line = this.take().line;
      return { type: "empty", line };
    }
    if (this.current().type !== "identifier") {
      throw new SketchError(this.current().line, "unsupported statement.");
    }
    const call = this.parseCall();
    this.expect(";", "expected \";\" after function call.");
    return { type: "call", ...call };
  }

  parseIf() {
    const line = this.expect("if").line;
    this.expect("(", "expected \"(\" after if.");
    const condition = this.parseExpression();
    this.expect(")", "expected \")\" after if condition.");
    const consequent = this.parseStatement();
    const alternate = this.is("else") ? (this.take(), this.parseStatement()) : null;
    return { type: "if", condition, consequent, alternate, line };
  }

  parseCall() {
    const first = this.expectIdentifier();
    let name = first.value;
    if (this.is(".")) {
      this.take();
      name += `.${this.expectIdentifier("expected a method name after \".\".").value}`;
    }
    this.expect("(", "expected \"(\" in function call.");
    const args = [];
    if (!this.is(")")) {
      do {
        args.push(this.parseExpression());
        if (!this.is(",")) break;
        this.take();
      } while (!this.is(")"));
    }
    this.expect(")", "expected \")\" in function call.");
    return { name, args, line: first.line };
  }

  parseExpression() {
    return this.parseBinary(0);
  }

  parseBinary(minimumPrecedence) {
    const precedence = { "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, "<=": 4, ">": 4, ">=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6 };
    let left = this.parseUnary();
    while (precedence[this.current().value] >= minimumPrecedence) {
      const operator = this.take();
      const right = this.parseBinary(precedence[operator.value] + 1);
      left = { type: "binary", operator: operator.value, left, right, line: operator.line };
    }
    return left;
  }

  parseUnary() {
    if (["!", "+", "-"].includes(this.current().value)) {
      const operator = this.take();
      return { type: "unary", operator: operator.value, argument: this.parseUnary(), line: operator.line };
    }
    return this.parsePrimary();
  }

  parsePrimary() {
    const token = this.current();
    if (token.type === "number" || token.type === "string") {
      this.take();
      return { type: "literal", value: token.value, line: token.line };
    }
    if (token.type === "identifier") {
      if (this.tokens[this.position + 1].value === "(") {
        const call = this.parseCall();
        return { type: "callExpression", ...call };
      }
      this.take();
      return { type: "identifier", name: token.value, line: token.line };
    }
    if (this.is("(")) {
      this.take();
      const value = this.parseExpression();
      this.expect(")", "expected \")\" in expression.");
      return value;
    }
    throw new SketchError(token.line, "expected an expression.");
  }
}

function evaluate(expression, constants, readPin, now) {
  switch (expression.type) {
    case "literal":
      return expression.value;
    case "identifier":
      if (Object.prototype.hasOwnProperty.call(constants, expression.name)) return constants[expression.name];
      if (Object.prototype.hasOwnProperty.call(BUILT_INS, expression.name)) return BUILT_INS[expression.name];
      throw new SketchError(expression.line, `unknown identifier "${expression.name}".`);
    case "callExpression": {
      if (expression.name !== "digitalRead" || expression.args.length !== 1) {
        throw new SketchError(expression.line, `expression ${expression.name}(...) is not supported.`);
      }
      const pin = normalizeInteger(evaluate(expression.args[0], constants, readPin, now), expression.line, "Pin");
      return readPin(pin, now) ? 1 : 0;
    }
    case "unary": {
      const value = evaluate(expression.argument, constants, readPin, now);
      if (expression.operator === "!") return value ? 0 : 1;
      if (expression.operator === "+") return Number(value);
      return -Number(value);
    }
    case "binary": {
      if (expression.operator === "&&") return evaluate(expression.left, constants, readPin, now) ? (evaluate(expression.right, constants, readPin, now) ? 1 : 0) : 0;
      if (expression.operator === "||") return evaluate(expression.left, constants, readPin, now) ? 1 : (evaluate(expression.right, constants, readPin, now) ? 1 : 0);
      const left = evaluate(expression.left, constants, readPin, now);
      const right = evaluate(expression.right, constants, readPin, now);
      const operations = {
        "==": () => (left === right ? 1 : 0),
        "!=": () => (left !== right ? 1 : 0),
        "<": () => (left < right ? 1 : 0),
        "<=": () => (left <= right ? 1 : 0),
        ">": () => (left > right ? 1 : 0),
        ">=": () => (left >= right ? 1 : 0),
        "+": () => Number(left) + Number(right),
        "-": () => Number(left) - Number(right),
        "*": () => Number(left) * Number(right),
        "/": () => Number(left) / Number(right),
        "%": () => Number(left) % Number(right),
      };
      return operations[expression.operator]();
    }
    default:
      throw new SketchError(expression.line || 1, "unsupported expression.");
  }
}

function normalizeInteger(value, line, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || !Number.isInteger(number) || number < 0) {
    throw new SketchError(line, `${label} must be a non-negative integer.`);
  }
  return number;
}

function normalizeSignedInteger(value, line, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || !Number.isInteger(number)) {
    throw new SketchError(line, `${label} must be an integer.`);
  }
  return number;
}

function validateExpression(expression, constants, allowRead) {
  const noReads = () => 0;
  if (expression.type === "callExpression" && !allowRead) {
    throw new SketchError(expression.line, "digitalRead() is not allowed in a constant declaration.");
  }
  if (expression.type === "callExpression") {
    if (expression.name !== "digitalRead" || expression.args.length !== 1) {
      throw new SketchError(expression.line, `expression ${expression.name}(...) is not supported.`);
    }
  }
  if (expression.left) validateExpression(expression.left, constants, allowRead);
  if (expression.right) validateExpression(expression.right, constants, allowRead);
  if (expression.argument) validateExpression(expression.argument, constants, allowRead);
  if (expression.args) expression.args.forEach((argument) => validateExpression(argument, constants, allowRead));
  if (expression.type === "identifier" && !Object.prototype.hasOwnProperty.call(constants, expression.name) && !Object.prototype.hasOwnProperty.call(BUILT_INS, expression.name)) {
    throw new SketchError(expression.line, `unknown identifier "${expression.name}".`);
  }
  if (!allowRead) return evaluate(expression, constants, noReads, 0);
  return undefined;
}

function compileStatements(statements, constants) {
  const code = [];
  const arities = { pinMode: [2], digitalWrite: [2], delay: [1], "Serial.begin": [1], "Serial.print": [0, 1], "Serial.println": [0, 1] };

  const emitStatement = (statement) => {
    if (statement.type === "empty") return;
    if (statement.type === "block") {
      statement.body.forEach(emitStatement);
      return;
    }
    if (statement.type === "if") {
      validateExpression(statement.condition, constants, true);
      const conditionIndex = code.push({ op: "jumpIfFalse", expression: statement.condition, target: -1, line: statement.line }) - 1;
      emitStatement(statement.consequent);
      if (statement.alternate) {
        const endIndex = code.push({ op: "jump", target: -1, line: statement.line }) - 1;
        code[conditionIndex].target = code.length;
        emitStatement(statement.alternate);
        code[endIndex].target = code.length;
      } else {
        code[conditionIndex].target = code.length;
      }
      return;
    }
    if (statement.type === "call") {
      if (!Object.prototype.hasOwnProperty.call(arities, statement.name)) {
        throw new SketchError(statement.line, `call to ${statement.name}(...) is not supported.`);
      }
      if (!arities[statement.name].includes(statement.args.length)) {
        throw new SketchError(statement.line, `${statement.name}() received the wrong number of arguments.`);
      }
      statement.args.forEach((argument) => validateExpression(argument, constants, true));
      code.push({ op: "call", name: statement.name, args: statement.args, line: statement.line });
      return;
    }
    throw new SketchError(statement.line, "unsupported statement.");
  };

  statements.forEach(emitStatement);
  return code;
}

function buildMachine(ast) {
  const constants = Object.create(null);
  for (const declaration of ast.declarations) {
    if (Object.prototype.hasOwnProperty.call(constants, declaration.name) || Object.prototype.hasOwnProperty.call(BUILT_INS, declaration.name)) {
      throw new SketchError(declaration.line, `constant "${declaration.name}" is duplicated or reserved.`);
    }
    validateExpression(declaration.value, constants, false);
    constants[declaration.name] = normalizeSignedInteger(evaluate(declaration.value, constants, () => 0, 0), declaration.line, `constant "${declaration.name}"`);
  }

  const programs = {
    setup: compileStatements(ast.functions.setup.body, constants),
    loop: compileStatements(ast.functions.loop.body, constants),
  };
  const latches = Object.create(null);
  const modes = Object.create(null);
  const serial = [];
  let phase = "setup";
  let pc = 0;
  let now = 0;
  let wakeAt = 0;
  let loopYielded = false;

  const snapshot = () => {
    const result = {};
    for (const pin of Object.keys(modes)) {
      if (modes[pin] === BUILT_INS.OUTPUT) result[pin] = latches[pin] ?? 0;
    }
    return result;
  };

  return Object.freeze({
    advance(milliseconds, readPin) {
      const amount = Number(milliseconds);
      if (!Number.isFinite(amount) || amount < 0 || amount > MAX_ADVANCE_MS) {
        throw new RangeError(`advance(ms): ms must be between 0 and ${MAX_ADVANCE_MS}.`);
      }
      const input = typeof readPin === "function"
        ? readPin
        : (pin) => (modes[pin] === BUILT_INS.OUTPUT ? latches[pin] ?? 0 : 0);
      const target = now + amount;
      let steps = 0;

      while (wakeAt <= target) {
        now = wakeAt;
        if (++steps > MAX_STEPS_PER_ADVANCE) {
          throw new Error("Execution stopped: too many instructions without a sufficient delay.");
        }

        const program = programs[phase];
        if (pc >= program.length) {
          if (phase === "setup") {
            phase = "loop";
            pc = 0;
            loopYielded = false;
            continue;
          }
          if (!loopYielded) {
            pc = 0;
            now = target;
            wakeAt = target;
            break;
          }
          pc = 0;
          loopYielded = false;
          continue;
        }

        const instruction = program[pc];
        if (instruction.op === "jump") {
          pc = instruction.target;
          continue;
        }
        if (instruction.op === "jumpIfFalse") {
          pc = evaluate(instruction.expression, constants, input, now) ? pc + 1 : instruction.target;
          continue;
        }

        pc += 1;
        const values = instruction.args.map((argument) => evaluate(argument, constants, input, now));
        if (instruction.name === "pinMode") {
          const pin = normalizeInteger(values[0], instruction.line, "Pin");
          modes[pin] = normalizeInteger(values[1], instruction.line, "pin mode");
        } else if (instruction.name === "digitalWrite") {
          const pin = normalizeInteger(values[0], instruction.line, "Pin");
          // Retain the latch across mode changes. INPUT and INPUT_PULLUP
          // release the strong driver; weak pull-ups are not modeled.
          latches[pin] = values[1] ? 1 : 0;
        } else if (instruction.name === "delay") {
          const duration = normalizeInteger(values[0], instruction.line, "delay");
          wakeAt = now + duration;
          if (phase === "loop" && duration > 0) loopYielded = true;
          if (wakeAt > target) break;
        } else if (instruction.name === "Serial.print" || instruction.name === "Serial.println") {
          serial.push(values.length ? String(values[0]) : "");
          if (serial.length > 1000) serial.shift();
        }
      }

      if (now < target) now = target;
      return snapshot();
    },
  });
}

export function compileSketch(source = DEFAULT_SKETCH) {
  if (typeof source !== "string") throw new TypeError("Sketch source must be a string.");
  const ast = new Parser(tokenize(source)).parseProgram();
  return buildMachine(ast);
}

export default compileSketch;
