// SuperDLX, cycle by cycle: short programs, each one to see a rule of docs/superdlx.md, with everything the machine says
// about them (superscalar-machine.spec.txt): what each instruction does in each cycle, what it changes, the statistics
// and the state of its structures. After a change of the model, `pnpm exec vitest run --config vitest.mutation.config.ts
// superscalar-machine -u` writes that file again: its differences have to be the ones expected.
import { assemble } from "@core/engine/assembler";
import { testIO } from "@core/engine/examples.spec-helper";
import { type Decoded, INSTRUCTIONS } from "@core/engine/isa";
import { classify, type Op, Superscalar, type SuperscalarSnapshot, type SuperscalarStats } from "@core/engine/superscalar";
import { defaultSuperscalar, type SuperscalarConfig } from "@core/engine/superscalar-config";
import { describe, expect, it } from "vitest";

const MEMORY = 0x2000;
const ROOT = `${process.cwd()}/src/app/__core/engine`;

function machine(content: string, parameters: Partial<SuperscalarConfig> = {}, lines: string[] = []): Superscalar {
  const program = assemble([{ name: "test.s", content }], { memorySize: MEMORY });
  expect(program.messages.filter((message) => message.severity === "error")).toEqual([]);
  return new Superscalar({ ...defaultSuperscalar(), ...parameters, memorySize: MEMORY }, program.memory, program.entry, testIO(lines));
}

/** Ticks until the end and returns the cycles of each instruction, as `F0 D1 I2 W3 C4`, by row */
function timeline(cpu: Superscalar, cycles = 100): string[] {
  const rows = new Map<Op, string[]>();
  while (!cpu.complete && cpu.cycle < cycles) {
    for (const { op, kind } of cpu.tick().events) rows.set(op, [...(rows.get(op) ?? []), `${kind}${cpu.cycle}`]);
  }
  return [...rows.values()].map((events) => events.join(" "));
}

const hex = (value: number) => (value >>> 0).toString(16);

/** The counters that are not 0 */
function printStats(stats: SuperscalarStats): string {
  return Object.entries(stats)
    .map(([name, value]) => {
      if (typeof value === "number") return value === 0 ? "" : `  ${name} ${value}`;
      if (Array.isArray(value)) return `  ${name} ${value.join(" ")}`;
      const counters = Object.entries(value as Record<string, number>).filter(([, n]) => n !== 0);
      return counters.length === 0 ? "" : `  ${name} ${counters.map(([key, n]) => `${key}=${n}`).join(" ")}`;
    })
    .filter((line) => line !== "")
    .join("\n");
}

/** `{row:1,pc:100,name:R1}`: as JSON, without quotes and with the addresses in hexadecimal */
const compact = (item: unknown): string =>
  JSON.stringify(item, (key, value) => (/^(pc|target|address)$/.test(key) && typeof value === "number" ? hex(value) : value)).replaceAll('"', "");

function printSnapshot({ units, windows, rob, ...rest }: SuperscalarSnapshot): string {
  const lines: [string, unknown][] = [
    ["pc", `${hex(rest.pc)} stop ${rest.fetchStop}`],
    ["queue", rest.queue],
    ["window int", windows.int],
    ["window fp", windows.fp],
    [`rob int, head ${rob.int.head}`, rob.int.entries],
    [`rob fp, head ${rob.fp.head}`, rob.fp.entries],
    ["loads", rest.loadBuffer],
    ["stores", rest.storeBuffer],
    ["units", units.filter((unit) => unit.slots.some((slot) => slot !== null))],
    ["btb", rest.btb],
    ["rename", rest.rename],
  ];
  return lines
    .filter(([, value]) => !Array.isArray(value) || value.length > 0)
    .map(([name, value]) => {
      const items = Array.isArray(value) ? value.map((item) => `\n      ${compact(item)}`).join("") : ` ${value}`;
      return `    ${name}:${items}`;
    })
    .join("\n");
}

type Case = { name: string; program: string; config?: Partial<SuperscalarConfig>; at?: number[]; lines?: string[]; cycles?: number };

function trace({ name, program, config, at = [], lines, cycles = 100 }: Case): string {
  const cpu = machine(program, config, lines);
  const rows = new Map<Op, string>();
  const changes: string[] = [];
  const snapshots: string[] = [];
  while (!cpu.complete && cpu.cycle < cycles) {
    const report = cpu.tick();
    for (const { op, kind } of report.events) rows.set(op, `${rows.get(op) ?? ""} ${kind}${report.cycle}`);
    const seen = [
      ...report.registers.map((change) => `${change.kind} ${change.name}=${hex(change.value)}`),
      ...report.reads.map((read) => `reads ${read.bytes} at ${hex(read.address)}`),
      ...report.memory.map((write) => `writes ${write.floating ? "fp " : ""}${write.words.map(hex)} (${write.bytes}) at ${hex(write.address)}`),
      ...report.io.map((io) => `trap ${io.trap} [${io.descriptor}] ${JSON.stringify(io.text)}`),
      ...(report.output ? [`output ${JSON.stringify(report.output)}`] : []),
      ...(report.waitingForInput ? ["waits for input"] : []),
      ...(report.halted ? ["halted"] : []),
      ...(report.error === undefined ? [] : [`error: ${report.error}`]),
    ];
    if (seen.length > 0) changes.push(`  ${report.cycle}: ${seen.join(", ")}`);
    if (at.includes(report.cycle)) snapshots.push(`  after cycle ${report.cycle}, ${cpu.inFlight} in flight\n${printSnapshot(cpu.snapshot())}`);
  }
  const table = [...rows].map(([op, events]) => {
    const notes = [op.mispredicted ? "mispredicted" : "", op.blocked ? "blocked" : "", op.taken ? "taken" : "", op.state].filter(Boolean);
    return `  ${op.row} ${hex(op.pc)} ${op.decoded?.def.mnemonic ?? "?"}:${events} (${notes.join(", ")})`;
  });
  // 0/0 is a NaN whose sign depends on the processor that runs the tests
  return [`── ${name}`, ...table, ...changes, ...snapshots, printStats(cpu.stats), ""].join("\n").replace(/[7f]f(f8|c0)0000/gi, "NaN");
}

const units = defaultSuperscalar().units;
const DATA = ".data\nA: .word 7,9,11\nX: .double 2\n.text\n";

const CASES: Case[] = [
  {
    name: "operands, units and the instructions done at fetch (nop, j)",
    program: "addi r1,r0,1\nadd r2,r1,r1\nmult r3,r2,r2\nsll r4,r2,r1\nslt r5,r1,r2\nnop\nj fin\naddi r9,r0,9\nfin: trap 0",
    at: [0, 1, 3, 4],
  },
  {
    name: "the loads wait for the older stores to the same bytes",
    program: `${DATA}ld f2,X(r0)\naddd f4,f2,f2\nsd X(r0),f4\nld f6,X(r0)\nlw r1,A(r0)\nsw A(r0),r1\nlb r2,A+3(r0)\nlw r3,A+4(r0)\ntrap 0`,
    at: [2, 4, 5, 6, 8],
  },
  {
    name: "the bytes next to a store are free",
    program: `${DATA}sh A+4(r0),r0\nlh r1,A+2(r0)\nlh r2,A+6(r0)\nlb r3,A+5(r0)\nlw r4,A+4(r0)\ntrap 0`,
  },
  {
    name: "a slow memory with one access",
    program: `${DATA}lw r1,A(r0)\nlw r2,A+4(r0)\nsw A+8(r0),r0\nsw A(r0),r0\nlw r3,A+4(r0)\ntrap 0`,
    config: { memory: { latency: 3, accesses: 1 } },
    at: [3, 4],
  },
  {
    name: "a store and a load whose address is not known",
    program: `${DATA}mult r2,r0,r0\nsw A(r2),r0\nlw r1,A+4(r0)\nmult r3,r2,r0\nlw r4,A(r3)\nlw r5,A(r0)\ntrap 0`,
    at: [3, 9],
  },
  {
    name: "a store waits for its data at the head",
    program: `${DATA}divd f2,f2,f4\nsd X(r0),f2\nlw r1,A(r0)\ntrap 0`,
    at: [5],
  },
  {
    name: "a loop: the prediction, and the instructions squashed",
    program: "addi r1,r0,3\nL: subi r1,r1,1\nbnez r1,L\nbeqz r0,E\naddi r5,r0,1\nE: addi r6,r0,2\ntrap 0",
    at: [3, 6, 7],
  },
  {
    name: "a branch that is never taken, until its counter says so",
    program: "addi r1,r0,5\nL: subi r1,r1,1\nbnez r0,X\nmult r3,r1,r1\nmult r3,r3,r3\nbnez r1,L\nX: trap 0",
    config: { fetch: 2 },
    at: [6, 15, 24],
  },
  {
    name: "two branches in the same entry of the BTB",
    program: "addi r1,r0,3\nL: subi r1,r1,1\nbeqz r1,E\nbnez r1,L\nE: trap 0",
    config: { btb: 1 },
    at: [2],
  },
  {
    name: "a recovery with loads, stores and units in use",
    program: `${DATA}mult r1,r0,r0\naddi r2,r0,1\nbnez r1,W\nmult r9,r2,r2\nmult r9,r9,r9\ntrap 0\nW: divd f2,f4,f6\nnop\nlw r3,A(r0)\nsw A(r0),r3\nsd X(r0),f2\nj W2\nW2: lw r4,A(r1)\n.word 0xfc000000`,
    at: [5, 7],
  },
  { name: "without prediction", program: "addi r1,r0,2\nL: subi r1,r1,1\nbnez r1,L\ntrap 0", config: { prediction: false }, at: [1, 4] },
  { name: "the jumps to a register", program: "jal S\naddi r2,r0,S\njalr r2\ntrap 0\nS: addi r3,r3,1\njr r31", at: [1, 3] },
  {
    name: "the traps run alone, in order",
    program:
      '.data\nT: .asciiz "Hi"\n.align 2\nP: .word 1,T,2\nQ: .word 0,T,4\n.text\naddi r14,r0,P\nsw P+8(r0),r14\naddi r5,r0,1\nsw P+8(r0),r5\ntrap 4\nadd r6,r1,r0\naddi r14,r0,Q\ntrap 3\nlb r7,T(r0)\ntrap 0',
    lines: ["xyz"],
    at: [3, 4, 5],
  },
  { name: "a trap waits for its input", program: ".data\nQ: .word 0,256,4\n.text\naddi r14,r0,Q\ntrap 3\ntrap 0", cycles: 8 },
  {
    name: "a trap after floating point instructions and stores",
    program: `${DATA}addi r14,r0,A\nmultd f2,f4,f6\nsd X(r0),f2\nsw A(r0),r0\nsw A+4(r0),r0\ntrap 2\ntrap 0`,
    config: { memory: { latency: 1, accesses: 1 } },
  },
  { name: "a jump to a bad address", program: "addi r1,r0,1\njr r1", at: [3] },
  { name: "a fault in the wrong path", program: "addi r1,r0,1\nbeqz r1,F\ntrap 0\nF: lw r2,1(r0)\nj 0x1ffc", at: [1, 3] },
  { name: "an instruction that does not exist", program: "addi r1,r0,1\n.word 0xfc000000\ntrap 0", at: [1] },
  { name: "a load with a bad address", program: "addi r1,r0,1\nlw r2,1(r1)\nlw r3,1(r0)\ntrap 0", at: [3] },
  { name: "a store with a bad address", program: "addi r1,r0,1\nsw 1(r0),r1\ntrap 0" },
  { name: "a division by zero", program: "addi r1,r0,1\ndiv r2,r1,r0\naddi r3,r0,1\ntrap 0", at: [3] },
  { name: "the floating point ROB is full", program: "divd f2,f4,f6\naddd f8,f4,f6\naddd f10,f4,f6\ntrap 0", config: { rob: { int: 20, fp: 2 } }, at: [13] },
  { name: "the integer ROB is full", program: "mult r2,r3,r1\naddi r4,r0,1\naddi r5,r0,1\ntrap 0", config: { rob: { int: 2, fp: 20 } }, at: [9] },
  {
    name: "the windows are full",
    program: "mult r2,r3,r1\nadd r4,r2,r0\nadd r5,r2,r0\nmultd f2,f4,f6\naddd f8,f2,f2\naddd f10,f2,f2\ntrap 0",
    config: { window: { int: 1, fp: 1 } },
  },
  {
    name: "the load and store buffers are full",
    program: `${DATA}mult r2,r0,r0\nlw r1,A(r2)\nlw r3,A(r2)\nsw A(r0),r2\nsw A(r0),r2\ntrap 0`,
    config: { loadBuffer: 1, storeBuffer: 1 },
  },
  {
    name: "the queue is full",
    program: "mult r2,r0,r0\nadd r1,r2,r2\nadd r1,r2,r2\nadd r1,r2,r2\nadd r1,r2,r2\ntrap 0",
    config: { queue: 2, window: { int: 2, fp: 2 }, fetch: 2 },
  },
  {
    name: "units that are not segmented",
    program: "add r1,r0,r0\nadd r2,r0,r0\ndivd f2,f4,f6\ndivd f8,f4,f6\ntrap 0",
    config: {
      units: { int: { ...units.int, alu: { count: 1, latency: 2 } }, fp: { ...units.fp, div: { count: 1, latency: 4 } } },
    },
    at: [2, 3],
  },
  {
    name: "the commit takes one of each half",
    program: "addi r1,r0,1\naddi r2,r0,2\naddf f2,f4,f6\naddf f3,f4,f6\ntrap 0",
    config: { commit: 1 },
    at: [1],
  },
  {
    name: "the integer half waits for an older floating point branch",
    program: "divd f2,f4,f6\neqd f2,f4\nbfpf T\nT: addi r1,r0,1\naddi r2,r0,2\ntrap 0",
    at: [5],
  },
  {
    name: "the floating point half waits for an older branch and an older trap",
    program: "mult r1,r0,r0\nbeqz r1,L\nL: addf f2,f4,f6\nmult r2,r1,r1\naddi r14,r0,0x1000\ntrap 4\naddf f3,f4,f6\ntrap 0",
    at: [6],
  },
  { name: "the integer half waits for an older error of the other", program: "addi r1,r0,1\nlf f2,1(r0)\naddi r2,r0,1\ntrap 0", at: [3] },
  {
    name: "the values come from the registers when nothing in flight writes them",
    program: "addi r1,r0,5\nmovi2fp f2,r1\ncvti2f f3,f2\nmultf f4,f3,f3\neqf f4,f4\nbfpt T\ntrap 0\nT: sf 0x1000(r0),f4\nadd r2,r1,r1\ntrap 0",
    config: { rob: { int: 20, fp: 1 } },
    at: [1, 6],
  },
  {
    name: "a nop commits with nothing older in flight",
    program: "nop\naddf f2,f4,f6\nnop\naddi r1,r0,1\nnop\nj 0x1ff8",
  },
  {
    name: "a recovery keeps what is older than the branch",
    program: `${DATA}mult r1,r0,r0\nnop\nsw A(r1),r0\nsw A+4(r0),r0\nlw r5,A(r0)\ndivf f2,f4,f6\nbnez r0,W\nmult r8,r5,r5\nmult r9,r8,r8\nlw r6,A+4(r0)\ntrap 0\nW: lw r7,A+8(r0)\ndivd f8,f4,f6\nnop\nsw A(r0),r7\ntrap 0`,
    config: { memory: { latency: 6, accesses: 4 } },
    at: [2, 3, 4],
  },
  { name: "a jalr whose register is known at decode", program: "addi r2,r0,S\naddi r0,r2,1\nnop\nbeqz r0,T\ntrap 0\nS: addi r3,r31,0\ntrap 0\nT: add r4,r0,r0\njalr r2", config: { fetch: 1 } },
  { name: "a jump below the first address", program: "addi r1,r0,-4\njr r1", at: [3] },
  { name: "a branch below the first address", program: "beqz r0,-512", at: [0, 2] },
  { name: "a j below the first address", program: "j -512" },
  {
    name: "FPSR, and the moves between both halves",
    program:
      "addi r1,r0,5\nmovi2fp f2,r1\neqd f0,f8\nbfpt T\naddi r1,r0,1\nT: cvti2d f6,f2\nmovfp2i r3,f2\nmovd f10,f6\nsd 0x1000(r0),f10\nlf f9,0x1000(r0)\nmovf f1,f9\nned f0,f8\nbfpt U\nU: trap 0",
    at: [1, 2, 3, 5],
  },
];

describe("SuperDLX cycle by cycle", () => {
  it("does the same as written in superscalar-machine.spec.txt", async () => {
    await expect(CASES.map(trace).join("\n")).toMatchFileSnapshot(`${ROOT}/superscalar-machine.spec.txt`);
  });

  // The ones below are written by hand from docs/superdlx.md, not from what the machine does
  it("runs an instruction after the one it waits for, and commits in order", () => {
    expect(timeline(machine("addi r1,r0,1\nadd r2,r1,r1\nmult r3,r2,r2\nadd r4,r1,r1\ntrap 0"))).toEqual([
      "F0 D1 I2 W3 C4",
      "F0 D1 I3 W4 C5",
      "F0 D1 I4 W9 C10",
      "F0 D1 I3 W4 C10",
      "F0 D2 I3 W4 C10",
    ]);
  });

  it("reads the memory once the older store has written it", () => {
    expect(timeline(machine(`${DATA}sw A(r0),r0\nlw r1,A(r0)\nlw r2,A+4(r0)\ntrap 0`))).toEqual([
      "F0 D1 I2 W3 C4 M4",
      "F0 D1 I2 M5 W6 C7",
      "F0 D1 I2 M3 W4 C7",
      "F0 D1 I2 W3 C7",
    ]);
  });

  it("commits a nop after everything before it, also in the other half", () => {
    expect(timeline(machine("addf f2,f4,f6\nnop\naddi r1,r0,1\ntrap 0"))).toEqual(["F0 D1 I2 W4 C5", "F0 C5", "F0 D1 I2 W3 C4", "F0 D1 I2 W3 C6"]);
  });

  it("goes on at the next cycle after a wrong prediction", () => {
    expect(timeline(machine("bnez r0,L\ntrap 0\nL: addi r1,r0,1\ntrap 0"))).toEqual([
      "F0 D1 I2 W3 C4",
      "F0 D1 X2",
      "F0 D1 X2",
      "F3 D4 I5 W6 C7",
    ]);
  });
});

describe("The half and the unit of each instruction", () => {
  const SHIFT = ["SLL", "SRL", "SRA", "SLLI", "SRLI", "SRAI", "LHI"];
  const expected = (mnemonic: string): string => {
    if (mnemonic === "NOP") return "int null nop";
    if (mnemonic === "TRAP") return "int null trap";
    if (/^(J|JAL)$/.test(mnemonic)) return "int int.branch jump";
    if (/^(JR|JALR)$/.test(mnemonic)) return "int int.branch jreg";
    if (/^B(EQZ|NEZ)$/.test(mnemonic)) return "int int.branch branch";
    if (/^BFP[TF]$/.test(mnemonic)) return "fp fp.branch branch";
    if (/^L(B|H|W|BU|HU)$/.test(mnemonic)) return "int int.address load";
    if (/^S[BHW]$/.test(mnemonic)) return "int int.address store";
    if (/^L[FD]$/.test(mnemonic)) return "fp fp.address load";
    if (/^S[FD]$/.test(mnemonic)) return "fp fp.address store";
    if (SHIFT.includes(mnemonic)) return "int int.shift alu";
    if (/^S(EQ|NE|LT|GT|LE|GE)(U|I|UI)?$/.test(mnemonic)) return "int int.comp alu";
    if (/^(EQ|NE|LT|GT|LE|GE)[FD]$/.test(mnemonic)) return "fp fp.comp alu";
    if (/^(ADD|SUB)[FD]$/.test(mnemonic)) return "fp fp.add alu";
    if (/^MULT[FD]$/.test(mnemonic)) return "fp fp.mult alu";
    if (/^DIV[FD]$/.test(mnemonic)) return "fp fp.div alu";
    if (/^MULTU?$/.test(mnemonic)) return "int fp.mult alu";
    if (/^DIVU?$/.test(mnemonic)) return "int fp.div alu";
    if (/^CVT/.test(mnemonic)) return "fp fp.conv alu";
    if (/^(ADD|SUB)U?I?$|^(ADD|SUB)UI$|^(AND|OR|XOR)I?$|^MOVI2S$|^MOVS2I$|^MOVFP2I$|^RFE$/.test(mnemonic)) return "int int.alu alu";
    if (/^MOV[FD]$|^MOVI2FP$/.test(mnemonic)) return "fp fp.add alu";
    return "no rule";
  };

  it.each(INSTRUCTIONS.map((def) => [def.mnemonic, def] as const))("%s", (mnemonic, def) => {
    const info = classify({ def, rs1: 0, rs2: 0, rd: 0, imm: 0, offset: 0 } as unknown as Decoded);
    expect(`${info.side} ${info.pool} ${info.kind}`).toBe(expected(mnemonic));
  });
});

describe("The machine from outside", () => {
  it("does not go on after the end", () => {
    const cpu = machine("trap 0");
    timeline(cpu);
    expect(cpu.complete).toBe(true);
    expect(() => cpu.tick()).toThrow("The simulation has ended");
  });

  it("goes on when the input arrives", () => {
    const lines: string[] = [];
    const program = assemble([{ name: "test.s", content: ".data\nT: .space 8\nQ: .word 0,T,4\n.text\naddi r14,r0,Q\ntrap 3\ntrap 0" }], {
      memorySize: MEMORY,
    });
    const io = { write: () => {}, readLine: () => lines.shift() ?? null };
    const cpu = new Superscalar({ ...defaultSuperscalar(), memorySize: MEMORY }, program.memory, program.entry, io);
    for (let i = 0; i < 8; i++) cpu.tick();
    expect(cpu.complete).toBe(false);
    lines.push("ab\n");
    expect(cpu.tick()).toMatchObject({ waitingForInput: false, io: [{ trap: 3, descriptor: 0, text: "ab\n" }] });
    timeline(cpu);
    expect(cpu.registers.R[1]).toBe(3);
  });

  it("writes in the console, and reports what it fetches", () => {
    const io = testIO();
    const program = assemble([{ name: "test.s", content: '.data\nT: .asciiz "Hi"\n.align 2\nP: .word 1,T,2\n.text\naddi r14,r0,P\ntrap 4\ntrap 0' }], {
      memorySize: MEMORY,
    });
    const cpu = new Superscalar({ ...defaultSuperscalar(), memorySize: MEMORY }, program.memory, program.entry, io);
    expect(cpu.tick().fetched.map((op) => op.decoded?.def.mnemonic)).toEqual(["ADDI", "TRAP", "TRAP"]);
    timeline(cpu);
    expect(io.output).toBe("Hi");
  });

  it("squashes from the oldest to the youngest, and says where each instruction is", () => {
    const cpu = machine("mult r1,r0,r0\nbnez r1,W\ntrap 0\nW: addi r2,r0,1\naddf f2,f4,f6\naddi r3,r0,1\nnop\naddf f3,f4,f6\ntrap 0");
    const first = cpu.tick();
    expect(first.fetched.map((op) => op.state)).toEqual(["queue", "queue", "queue", "queue", "queue", "done"]);
    let squashed: number[] = [];
    while (!cpu.complete) {
      const rows = cpu.tick().events.flatMap(({ op, kind }) => (kind === "X" ? [op.row] : []));
      if (rows.length > 0) squashed = rows;
    }
    expect(squashed).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it("does not hide an error that is not of the program", () => {
    const program = assemble([{ name: "test.s", content: ".data\nQ: .word 0,256,4\n.text\naddi r14,r0,Q\ntrap 3\ntrap 0" }], { memorySize: MEMORY });
    const io = {
      write: () => {},
      readLine: () => {
        throw new TypeError("no console");
      },
    };
    const cpu = new Superscalar({ ...defaultSuperscalar(), memorySize: MEMORY }, program.memory, program.entry, io);
    expect(() => timeline(cpu)).toThrow(TypeError);
  });

  it("starts fetching where it is told, before the first cycle", () => {
    const cpu = machine("trap 0\naddi r1,r0,7\ntrap 0");
    expect(printSnapshot(cpu.snapshot())).toBe("    pc: 100 stop null");
    expect(cpu.inFlight).toBe(0);
    cpu.nextPC = 0x104;
    expect(cpu.nextPC).toBe(0x104);
    expect(cpu.registers.PC).toBe(0x104);
    timeline(cpu);
    expect(cpu.stats.instructions).toBe(2);
    cpu.nextPC = -4;
    expect(cpu.nextPC).toBe(0xfffffffc);
  });

  it("gives the sizes of its structures", () => {
    const cpu = machine("trap 0", { queue: 7, rob: { int: 8, fp: 9 }, window: { int: 3, fp: 4 }, loadBuffer: 5, storeBuffer: 6, btb: 10 });
    const snapshot = cpu.snapshot();
    expect(snapshot.sizes).toEqual({ queue: 7, rob: { int: 8, fp: 9 }, window: { int: 3, fp: 4 }, loadBuffer: 5, storeBuffer: 6, btb: 10 });
    expect(snapshot.units.map(({ pool, latency, slots }) => `${pool} ${slots.length}/${latency}`)).toEqual([
      ...["int.alu 4/1", "int.shift 2/1", "int.comp 1/1", "int.address 4/1", "int.branch 1/1"],
      ...["fp.add 4/2", "fp.mult 4/5", "fp.div 2/10", "fp.conv 2/2", "fp.comp 1/1", "fp.address 4/1", "fp.branch 1/1"],
    ]);
  });
});
