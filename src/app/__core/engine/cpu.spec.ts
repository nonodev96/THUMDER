// What every instruction does, one at a time (docs/manual-simulador-dlx.md, section 4.1). The programs of the other tests
// (classics.spec.ts, pipeline.spec.ts...) check them together; here, each one with the values at its limits
import {
  accessMemory,
  bitsFromDouble,
  bitsFromFloat,
  DEFAULT_MACHINE_CONFIG,
  destination,
  doubleFromBits,
  type Execution,
  execute,
  floatFromBits,
  Memory,
  type Operands,
  Registers,
  readOperands,
  SimulationError,
  writeBack,
} from "@core/engine/cpu";
import { BY_MNEMONIC, decode, type Decoded, encode, type InstructionDef } from "@core/engine/isa";
import { describe, expect, it } from "vitest";

const MAX = 0x7fffffff;
const MIN = -0x80000000;

const instruction = (mnemonic: string, fields: Parameters<typeof encode>[1] = {}): Decoded =>
  decode(encode(BY_MNEMONIC.get(mnemonic) as InstructionDef, fields)) as Decoded;
const NO_OPERANDS: Operands = { a: 0, b: 0, fa: [], fb: [], fpsr: 0 };
const run = (mnemonic: string, operands: Partial<Operands> = {}, fields: Parameters<typeof encode>[1] = {}, pc = 0x100): Execution =>
  execute(instruction(mnemonic, fields), { ...NO_OPERANDS, ...operands }, pc);
/** The result as the 32 bits that the register keeps */
const word = ({ value }: Execution) => (value as number) | 0;

const single = (value: number) => [bitsFromFloat(value)];
const float = ({ fpValue }: Execution) => {
  expect(fpValue).toHaveLength(1);
  return floatFromBits(fpValue?.[0] as number);
};
const double = ({ fpValue }: Execution) => {
  expect(fpValue).toHaveLength(2);
  return doubleFromBits(fpValue?.[0] as number, fpValue?.[1] as number);
};

describe("Memory", () => {
  it("is big-endian", () => {
    const memory = new Memory(16);
    memory.writeU32(4, 0x12345678);
    expect([...memory.bytes.slice(4, 8)]).toEqual([0x12, 0x34, 0x56, 0x78]);
    expect(memory.readU16(4)).toBe(0x1234);
    expect(memory.readU8(7)).toBe(0x78);
    memory.writeU16(6, 0xabcd);
    memory.writeU8(4, 0xff);
    expect(memory.readU32(4)).toBe(0xff34abcd);
  });

  it("keeps the low bits of what does not fit", () => {
    const memory = new Memory(8);
    memory.writeU8(0, 0x1ff);
    memory.writeU16(2, 0x12345);
    memory.writeU32(4, -1);
    expect([...memory.bytes]).toEqual([0xff, 0, 0x23, 0x45, 0xff, 0xff, 0xff, 0xff]);
  });

  it("reaches its last byte and no further", () => {
    const memory = new Memory(16);
    expect(memory.readU8(15)).toBe(0);
    expect(memory.readU16(14)).toBe(0);
    expect(memory.readU32(12)).toBe(0);
    expect(() => memory.readU8(16)).toThrow(new SimulationError("Address 0x00000010 is out of memory"));
    expect(() => memory.readU16(16)).toThrow("out of memory");
    expect(() => memory.readU32(16)).toThrow("out of memory");
    expect(() => memory.check(12, 8)).toThrow("Address 0x0000000C is out of memory");
    expect(() => memory.readU8(-1)).toThrow("Address 0xFFFFFFFF is out of memory");
    expect(() => memory.readU8(1.5)).toThrow(SimulationError);
  });

  it("only reads and writes aligned halfwords and words; a double is aligned to 4 bytes", () => {
    const memory = new Memory(32);
    expect(() => memory.readU16(11)).toThrow(new SimulationError("Address 0x0000000B is not aligned to 2 bytes"));
    expect(() => memory.readU32(10)).toThrow(new SimulationError("Address 0x0000000A is not aligned to 4 bytes"));
    expect(() => memory.writeU16(1, 0)).toThrow("not aligned to 2 bytes");
    expect(() => memory.writeU32(2, 0)).toThrow("not aligned to 4 bytes");
    expect(() => memory.check(6, 8)).toThrow("not aligned to 4 bytes");
    expect(() => memory.check(4, 8)).not.toThrow();
    expect(() => memory.readU8(3)).not.toThrow();
  });

  it("fails to write out of it, without changing it", () => {
    const memory = new Memory(4);
    for (const write of [() => memory.writeU8(4, 1), () => memory.writeU16(4, 1), () => memory.writeU32(4, 1)])
      expect(write).toThrow(SimulationError);
    expect([...memory.bytes]).toEqual([0, 0, 0, 0]);
  });

  it("reads strings up to their zero or the maximum", () => {
    const memory = new Memory(16);
    memory.bytes.set([72, 111, 108, 97, 0, 33]);
    expect(memory.readString(0)).toBe("Hola");
    expect(memory.readString(0, 2)).toBe("Ho");
    expect(memory.readString(4)).toBe("");
  });
});

describe("Registers", () => {
  it("R0 is always 0, and the others keep 32 bits with sign", () => {
    const registers = new Registers();
    registers.setR(0, 7);
    registers.setR(1, 0xffffffff);
    registers.setR(31, 5);
    expect(registers.R[0]).toBe(0);
    expect(registers.R[1]).toBe(-1);
    expect(registers.R[31]).toBe(5);
    expect(registers.R).toHaveLength(32);
    expect(registers.F).toHaveLength(32);
  });
});

it("the machine starts with the units of WinDLX", () => {
  expect(DEFAULT_MACHINE_CONFIG).toEqual({
    memorySize: 0x8000,
    forwarding: true,
    fadd: { count: 1, delay: 2 },
    fmul: { count: 1, delay: 5 },
    fdiv: { count: 1, delay: 19 },
  });
});

it("converts between numbers and their IEEE 754 bits", () => {
  expect(bitsFromFloat(-1.5)).toBe(0xbfc00000);
  expect(floatFromBits(0xbfc00000)).toBe(-1.5);
  expect(bitsFromDouble(-1.1)).toEqual([0xbff19999, 0x9999999a]);
  expect(doubleFromBits(0xbff19999, 0x9999999a)).toBe(-1.1);
});

describe("integer instructions", () => {
  it.each([
    ["ADD", 2, 3, 5],
    ["ADD", MAX, 1, MIN],
    ["ADDU", 2, -3, -1],
    ["SUB", 2, 3, -1],
    ["SUB", MIN, 1, MAX],
    ["SUBU", 5, 3, 2],
    ["AND", 0b1100, 0b1010, 0b1000],
    ["OR", 0b1100, 0b1010, 0b1110],
    ["XOR", 0b1100, 0b1010, 0b0110],
    ["SLL", 1, 4, 16],
    ["SRL", -16, 28, 15],
    ["SRA", -16, 2, -4],
    // Only the 5 low bits of the distance count
    ["SLL", 1, 33, 2],
    ["SRL", 4, 33, 2],
    ["SRA", -4, 33, -2],
    ["MULT", -3, 7, -21],
    ["MULT", 0x10001, 0x10001, 0x20001],
    ["MULTU", 6, 7, 42],
    ["DIV", 7, 2, 3],
    ["DIV", -7, 2, -3],
    ["DIV", 7, -1, -7],
    ["DIV", MIN, 2, -0x40000000],
    ["DIV", MIN, -1, MIN],
    ["DIVU", 7, 2, 3],
    ["DIVU", -2, 2, MAX],
    ["DIVU", 5, -1, 0],
  ])("%s %i, %i gives %i", (mnemonic, a, b, result) => {
    expect(word(run(mnemonic, { a, b }))).toBe(result);
  });

  it.each(["DIV", "DIVU"])("%s by zero stops the simulation", (mnemonic) => {
    expect(() => run(mnemonic, { a: 1, b: 0 })).toThrow(new SimulationError("Division by zero"));
  });

  // b is another number, which an instruction with an immediate must not use
  it.each([
    ["ADDI", 5, -1, 4],
    ["ADDUI", 5, -1, 0x10004],
    ["SUBI", 5, -1, 6],
    ["SUBUI", 5, -1, 5 - 0xffff],
    ["ANDI", -1, -1, 0xffff],
    ["ORI", 0, -1, 0xffff],
    ["XORI", -1, -1, ~0xffff],
    ["SLLI", 1, 4, 16],
    ["SRLI", -16, 28, 15],
    ["SRAI", -16, 2, -4],
    ["LHI", 0, 0x1234, 0x12340000],
    ["LHI", 0, -1, -65536],
  ])("%s %i, %i gives %i", (mnemonic, a, imm, result) => {
    expect(word(run(mnemonic, { a, b: 99 }, { imm }))).toBe(result);
  });

  it("NOP does nothing", () => {
    expect(run("NOP")).toEqual({});
  });
});

describe("comparisons", () => {
  // Of 1 with 2, 2 with 2 and 2 with 1
  const RESULTS = { EQ: [0, 1, 0], NE: [1, 0, 1], LT: [1, 0, 0], GT: [0, 0, 1], LE: [1, 1, 0], GE: [0, 1, 1] };
  const PAIRS = [
    [1, 2],
    [2, 2],
    [2, 1],
  ];

  it.each(Object.entries(RESULTS))("%s, in its eight instructions", (kind, results) => {
    const all = (compute: (a: number, b: number) => number | undefined) => PAIRS.map(([a, b]) => compute(a, b));
    for (const mnemonic of [`S${kind}`, `S${kind}U`]) expect(all((a, b) => run(mnemonic, { a, b }).value)).toEqual(results);
    for (const mnemonic of [`S${kind}I`, `S${kind}UI`]) expect(all((a, imm) => run(mnemonic, { a, b: 99 }, { imm }).value)).toEqual(results);
    expect(all((a, b) => run(`${kind}F`, { fa: single(a), fb: single(b) }).fpsr)).toEqual(results);
    // The words of both halves count: these doubles only differ in the low one
    expect(all((a, b) => run(`${kind}D`, { fa: [0x3ff00000, a], fb: [0x3ff00000, b] }).fpsr)).toEqual(results);
  });

  it("with sign, -1 is the smallest; without it, the largest", () => {
    expect(run("SLT", { a: -1, b: 1 }).value).toBe(1);
    expect(run("SLTU", { a: -1, b: 1 }).value).toBe(0);
    expect(run("SGTU", { a: 1, b: -1 }).value).toBe(0);
    expect(run("SLTI", { a: 1 }, { imm: -1 }).value).toBe(0);
    // The immediate of the unsigned ones is extended with zeros: 0xffff
    expect(run("SLTUI", { a: 1 }, { imm: -1 }).value).toBe(1);
    expect(run("SEQUI", { a: 0xffff }, { imm: -1 }).value).toBe(1);
    expect(run("SNEUI", { a: 0xffff }, { imm: -1 }).value).toBe(0);
    expect(run("SGTUI", { a: 0x10000 }, { imm: -1 }).value).toBe(1);
    expect(run("SLEUI", { a: 0x10000 }, { imm: -1 }).value).toBe(0);
    expect(run("SGEUI", { a: 0x10000 }, { imm: -1 }).value).toBe(1);
  });

  it("nothing is equal to NaN", () => {
    const nan = single(Number.NaN);
    expect(run("EQF", { fa: nan, fb: nan }).fpsr).toBe(0);
    expect(run("NEF", { fa: nan, fb: nan }).fpsr).toBe(1);
  });
});

describe("floating point instructions", () => {
  it.each([
    ["ADD", 7.75],
    ["SUB", 7.25],
    ["MULT", 1.875],
    ["DIV", 30],
  ])("%sF and %sD of 7.5 and 0.25", (operation, result) => {
    expect(float(run(`${operation}F`, { fa: single(7.5), fb: single(0.25) }))).toBe(result);
    expect(double(run(`${operation}D`, { fa: bitsFromDouble(7.5), fb: bitsFromDouble(0.25) }))).toBe(result);
  });

  it("a single rounds to 24 bits and a double keeps both words", () => {
    expect(float(run("ADDF", { fa: single(1), fb: single(2 ** -30) }))).toBe(1);
    expect(double(run("ADDD", { fa: bitsFromDouble(1), fb: bitsFromDouble(2 ** -30) }))).toBe(1 + 2 ** -30);
    expect(double(run("SUBD", { fa: bitsFromDouble(0.1), fb: bitsFromDouble(0.3) }))).toBe(0.1 - 0.3);
    expect(double(run("MULTD", { fa: bitsFromDouble(0.1), fb: bitsFromDouble(0.3) }))).toBe(0.1 * 0.3);
    expect(double(run("DIVD", { fa: bitsFromDouble(0.1), fb: bitsFromDouble(0.3) }))).toBe(0.1 / 0.3);
  });

  it("moves the bits as they are", () => {
    expect(run("MOVI2FP", { a: -1 })).toEqual({ fpValue: [0xffffffff] });
    expect(run("MOVFP2I", { fa: [0xffffffff] })).toEqual({ value: -1 });
    expect(run("MOVF", { fa: [0xbfc00000] })).toEqual({ fpValue: [0xbfc00000] });
    expect(run("MOVD", { fa: [1, 2] })).toEqual({ fpValue: [1, 2] });
  });

  it("converts between singles, doubles and integers", () => {
    expect(double(run("CVTF2D", { fa: single(-1.5) }))).toBe(-1.5);
    expect(float(run("CVTD2F", { fa: bitsFromDouble(0.1) }))).toBe(Math.fround(0.1));
    expect(float(run("CVTI2F", { fa: [0xfffffffe] }))).toBe(-2);
    expect(double(run("CVTI2D", { fa: [0xfffffffe] }))).toBe(-2);
  });

  it.each([
    [2.9, 2],
    [-2.9, -2],
    [Number.NaN, 0],
    [3e9, MAX],
    [-3e9, MIN],
    [Number.POSITIVE_INFINITY, MAX],
    [Number.NEGATIVE_INFINITY, MIN],
  ])("to an integer, %d is %i: it truncates, within the range of 32 bits", (value, result) => {
    expect(run("CVTF2I", { fa: single(value) })).toEqual({ fpValue: [result >>> 0] });
    expect(run("CVTD2I", { fa: bitsFromDouble(value) })).toEqual({ fpValue: [result >>> 0] });
  });
});

describe("loads and stores", () => {
  it.each([
    ["LB", { bytes: 1, signed: true }],
    ["LBU", { bytes: 1 }],
    ["LH", { bytes: 2, signed: true }],
    ["LHU", { bytes: 2 }],
    ["LW", { bytes: 4 }],
    ["LF", { bytes: 4, floating: true }],
    ["LD", { bytes: 8, floating: true }],
    ["SB", { bytes: 1, store: [0xfe] }],
    ["SH", { bytes: 2, store: [0xfffe] }],
    ["SW", { bytes: 4, store: [0xfffffffe] }],
    ["SF", { bytes: 4, store: [11], floating: true }],
    ["SD", { bytes: 8, store: [11, 22], floating: true }],
  ])("%s adds the displacement to the base", (mnemonic, access) => {
    const operands = { a: 0x200, b: -2, fb: mnemonic === "SF" ? [11] : [11, 22] };
    expect(run(mnemonic, operands, { imm: -8 })).toEqual({ memory: { address: 0x1f8, ...access } });
    // A negative address is a very high one, which is out of memory
    expect(run(mnemonic, { ...operands, a: 0 }, { imm: -8 }).memory?.address).toBe(0xfffffff8);
  });

  it.each([
    ["LB", { value: -127 }],
    ["LBU", { value: 0x81 }],
    ["LH", { value: 0x8182 - 0x10000 }],
    ["LHU", { value: 0x8182 }],
    ["LW", { value: 0x81828384 | 0 }],
    ["LF", { fpValue: [0x81828384] }],
    ["LD", { fpValue: [0x81828384, 0x85868788] }],
  ])("%s reads the memory, with its sign or without it", (mnemonic, result) => {
    const memory = new Memory(16);
    memory.bytes.set([0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88], 8);
    expect(accessMemory(run(mnemonic, { a: 8 }), memory)).toEqual(result);
  });

  it("a positive byte or halfword has no sign to extend", () => {
    const memory = new Memory(4);
    memory.writeU32(0, 0x7fff0000);
    expect(accessMemory(run("LB"), memory)).toEqual({ value: 0x7f });
    expect(accessMemory(run("LH"), memory)).toEqual({ value: 0x7fff });
  });

  it.each([
    ["SB", [0xdd, 0, 0, 0, 0, 0, 0, 0]],
    ["SH", [0xcc, 0xdd, 0, 0, 0, 0, 0, 0]],
    ["SW", [0xaa, 0xbb, 0xcc, 0xdd, 0, 0, 0, 0]],
    ["SF", [1, 2, 3, 4, 0, 0, 0, 0]],
    ["SD", [1, 2, 3, 4, 5, 6, 7, 8]],
  ])("%s writes only its bytes", (mnemonic, bytes) => {
    const memory = new Memory(16);
    const execution = run(mnemonic, { a: 8, b: 0xaabbccdd | 0, fb: [0x01020304, 0x05060708] });
    expect(accessMemory(execution, memory)).toEqual({});
    expect([...memory.bytes]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, ...bytes]);
  });

  it("a double that does not fit whole is neither read nor written", () => {
    const memory = new Memory(16);
    expect(() => accessMemory(run("SD", { a: 12, fb: [1, 2] }), memory)).toThrow("Address 0x0000000C is out of memory");
    expect(() => accessMemory(run("LD", { a: 12 }), memory)).toThrow("Address 0x0000000C is out of memory");
    expect(memory.readU32(12)).toBe(0);
  });

  it("the other instructions do not touch the memory", () => {
    expect(accessMemory(run("ADD", { a: 1, b: 2 }), new Memory(0))).toEqual({});
  });
});

describe("branches, jumps and traps", () => {
  it.each([
    ["BEQZ", { a: 0 }, { a: 1 }],
    ["BNEZ", { a: -1 }, { a: 0 }],
    ["BFPT", { fpsr: 1 }, { fpsr: 0 }],
    ["BFPF", { fpsr: 0 }, { fpsr: 1 }],
  ])("%s is taken or not, to an address relative to the next instruction", (mnemonic, taken, notTaken) => {
    expect(run(mnemonic, taken, { imm: -12 })).toEqual({ branch: { taken: true, target: 0xf8, conditional: true } });
    expect(run(mnemonic, notTaken, { imm: 12 })).toEqual({ branch: { taken: false, target: 0x110, conditional: true } });
    expect(run(mnemonic, taken, { imm: -8 }, 0).branch?.target).toBe(0xfffffffc);
  });

  it("J and JAL are relative; JR and JALR go to the address of the register", () => {
    expect(run("J", {}, { offset: -12 })).toEqual({ branch: { taken: true, target: 0xf8, conditional: false } });
    expect(run("JAL", {}, { offset: 12 })).toEqual({ value: 0x104, branch: { taken: true, target: 0x110, conditional: false } });
    expect(run("JR", { a: -4 })).toEqual({ branch: { taken: true, target: 0xfffffffc, conditional: false } });
    expect(run("JALR", { a: -4 })).toEqual({ value: 0x104, branch: { taken: true, target: 0xfffffffc, conditional: false } });
    expect(run("J", {}, { offset: -8 }, 0).branch?.target).toBe(0xfffffffc);
    expect(run("JAL", {}, { offset: -8 }, 0).branch?.target).toBe(0xfffffffc);
  });

  it("TRAP gives its number, without sign", () => {
    expect(run("TRAP", {}, { offset: 5 })).toEqual({ trap: 5 });
    expect(run("TRAP", {}, { offset: -1 })).toEqual({ trap: 0x3ffffff });
  });

  it("RFE stops the simulation: there are no exceptions to return from", () => {
    expect(() => run("RFE")).toThrow(new SimulationError("RFE is not supported"));
  });
});

describe("the registers of an instruction", () => {
  // The fields rs1, rs2 and rd are 2, 4 and 6
  const FIELDS = { rs1: 2, rs2: 4, rd: 6 };

  it.each([
    ["ADD", { kind: "int", register: 6 }],
    ["ADDI", { kind: "int", register: 4 }],
    ["LHI", { kind: "int", register: 4 }],
    ["LW", { kind: "int", register: 4 }],
    ["MOVFP2I", { kind: "int", register: 6 }],
    ["LF", { kind: "fp", register: 4, words: 1 }],
    ["LD", { kind: "fp", register: 4, words: 2 }],
    ["ADDF", { kind: "fp", register: 6, words: 1 }],
    ["ADDD", { kind: "fp", register: 6, words: 2 }],
    ["MOVF", { kind: "fp", register: 6, words: 1 }],
    ["MOVD", { kind: "fp", register: 6, words: 2 }],
    // The destination of CVTD2F is a single although its source is a double
    ["CVTD2F", { kind: "fp", register: 6, words: 1 }],
    ["MOVI2FP", { kind: "fp", register: 6, words: 1 }],
    ["LTD", { kind: "fpsr" }],
    ["JAL", { kind: "int", register: 31 }],
    ["JALR", { kind: "int", register: 31 }],
    ["TRAP", { kind: "int", register: 1 }],
    ["J", null],
    ["JR", null],
    ["SW", null],
    ["SD", null],
    ["BEQZ", null],
    ["BFPT", null],
    ["NOP", null],
  ])("%s writes %o", (mnemonic, target) => {
    // J and TRAP have an offset where the others have their registers
    const fields = ["J", "JAL", "TRAP"].includes(mnemonic) ? { offset: 8 } : FIELDS;
    expect(destination(instruction(mnemonic, fields))).toEqual(target);
  });

  it.each(["ADD", "ADDI", "LHI", "LW", "MOVFP2I"])("%s to R0 writes nothing", (mnemonic) => {
    expect(destination(instruction(mnemonic, { rs1: 2 }))).toBeNull();
  });

  it.each([
    ["ADD", [], []],
    ["ADDF", [102], [104]],
    ["ADDD", [102, 103], [104, 105]],
    ["MOVF", [102], []],
    ["MOVD", [102, 103], []],
    ["CVTF2D", [102], []],
    ["CVTD2F", [102, 103], []],
    ["LTF", [102], [104]],
    ["LTD", [102, 103], [104, 105]],
    ["MOVFP2I", [102], []],
    ["MOVI2FP", [], []],
    ["SF", [], [104]],
    ["SD", [], [104, 105]],
    ["LD", [], []],
  ])("%s reads the floating point registers %o and %o", (mnemonic, fa, fb) => {
    const registers = new Registers();
    registers.R.forEach((_, i) => registers.setR(i, 10 + i));
    registers.F.forEach((_, i) => {
      registers.F[i] = 100 + i;
    });
    registers.FPSR = 1;
    expect(readOperands(instruction(mnemonic, FIELDS), registers)).toEqual({ a: 12, b: 14, fa, fb, fpsr: 1 });
  });

  it("writes the result only where it goes", () => {
    const registers = new Registers();
    writeBack(instruction("ADD", FIELDS), { value: 7 }, registers);
    writeBack(instruction("ADDF", FIELDS), { fpValue: [1, 9] }, registers);
    writeBack(instruction("ADDD", { rd: 8 }), { fpValue: [2, 3] }, registers);
    writeBack(instruction("LTF"), { fpsr: 1 }, registers);
    expect([...registers.R]).toEqual(Array.from({ length: 32 }, (_, i) => (i === 6 ? 7 : 0)));
    expect([...registers.F]).toEqual(Array.from({ length: 32 }, (_, i) => ({ 6: 1, 8: 2, 9: 3 })[i] ?? 0));
    expect(registers.FPSR).toBe(1);
  });

  it("without a result, or without a destination, writes nothing", () => {
    const registers = new Registers();
    registers.setR(6, 5);
    registers.F[6] = 5;
    registers.FPSR = 1;
    for (const mnemonic of ["ADD", "ADDF", "ADDD", "LTF"]) writeBack(instruction(mnemonic, FIELDS), {}, registers);
    writeBack(instruction("SW", FIELDS), { value: 9, fpValue: [9], fpsr: 0 }, registers);
    expect(registers.R[6]).toBe(5);
    expect(registers.F[6]).toBe(5);
    expect(registers.FPSR).toBe(1);
  });
});
