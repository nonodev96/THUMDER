import type { TypeConfigurationMachine, TypeSimulationInitResponse } from "@app/Types";
import { EXAMPLES } from "@core/engine/examples.spec-helper";
import { DLXSimulator, type LocalSimulationStep, runToEnd as summarize } from "@core/engine/simulator";
import { describe, expect, it } from "vitest";

const request = (filename: string, content: string, files: { name: string; content: string }[] = []) => ({
  id: "local",
  filename,
  date: "",
  content,
  registers: [],
  memory: [],
  breakpoints: [],
  files,
});

const CONFIG: TypeConfigurationMachine = {
  enabledForwarding: true,
  memorySize: 0x8000,
  addition: { count: 1, delay: 2 },
  multiplication: { count: 1, delay: 5 },
  division: { count: 1, delay: 19 },
};

function runToEnd(simulator: DLXSimulator, max = 100_000): LocalSimulationStep[] {
  const steps: LocalSimulationStep[] = [];
  for (let i = 0; i < max; i++) {
    const step = simulator.step();
    steps.push(step);
    if (step.isComplete || step.waitingForInput) break;
  }
  return steps;
}

describe("DLXSimulator", () => {
  it("assembles the program and sends the code and the data", () => {
    const simulator = new DLXSimulator();
    const init = JSON.parse(simulator.handle("SimulationInitRequest", JSON.stringify(request("prim.s", EXAMPLES["prim.s"])))) as TypeSimulationInitResponse;
    expect(init.canSimulate).toBe(true);
    expect(init.errors).toEqual([]);
    // With its line in the file, for the editor
    expect(init.machineInstructions[0]).toEqual({
      address: "0x00000100",
      code: "0x20010000",
      text: "main",
      instruction: "addi    r1,r0,0         ;Index in Table".replace(/\s+;.*/, ""),
      line: 24,
    });
    expect(init.runner[0].memory).toContainEqual({ typeData: "Word", address: "0x00001000", value: "0x0000000A" });
  });

  it("reports the errors of the program with their line and severity", () => {
    const simulator = new DLXSimulator();
    const init = simulator.init(request("bad.s", " addi r1,r0,1\n frob r2"));
    expect(init.canSimulate).toBe(false);
    expect(init.errors).toEqual([{ line: 2, message: "Unknown instruction frob", severity: 8 }]);
    expect(simulator.step().isComplete).toBe(true);
  });

  it("runs prim.s to the end and leaves the primes in memory", () => {
    const simulator = new DLXSimulator();
    simulator.init(request("prim.s", EXAMPLES["prim.s"]));
    simulator.configure(CONFIG);
    const steps = runToEnd(simulator);
    const last = steps.at(-1) as LocalSimulationStep;
    expect(last.isComplete).toBe(true);
    expect(last.error).toBeUndefined();
    const stores = steps.flatMap((step) => step.memory).filter((change) => change.typeData === "Word");
    expect(stores.map((change) => Number.parseInt(change.value, 16))).toEqual([2, 3, 5, 7, 11, 13, 17, 19, 23, 29]);
    expect(last.statistics.TOTAL?.CYCLES_EXECUTED.cycles).toBe(steps.length);
    // Every step after the first one fetches an instruction and knows its line
    expect(steps[0]).toMatchObject({ step: 0, isNewInstruction: true, line: 24 });
    expect(steps[0].pipeline.IF).toEqual({ address: "0x00000100", addressRow: 0, draw: true });
  });

  it("adds the modules that define the missing global symbols, and only those", () => {
    const simulator = new DLXSimulator();
    const init = simulator.init(
      request("gcm.s", EXAMPLES["gcm.s"], [
        { name: "input.s", content: EXAMPLES["input.s"] },
        { name: "prim.s", content: EXAMPLES["prim.s"] },
      ]),
    );
    expect(init.errors).toEqual([]);
    expect(init.canSimulate).toBe(true);
  });

  it("starts at main even if a module comes first", () => {
    const simulator = new DLXSimulator();
    simulator.init(request("z.s", " .text\n .global main\nmain: jal helper\n trap 0", [{ name: "a.s", content: " .text\n .global helper\nhelper: addi r5,r0,7\n jr r31" }]));
    const steps = runToEnd(simulator);
    expect(steps.at(-1)?.isComplete).toBe(true);
    expect(steps.flatMap((step) => step.registers)).toContainEqual({ typeRegister: "Integer", register: "R5", hexadecimalValue: "0x00000007" });
  });

  it("asks for input and goes on with it", () => {
    const simulator = new DLXSimulator();
    simulator.init(request("gcm.s", EXAMPLES["gcm.s"], [{ name: "input.s", content: EXAMPLES["input.s"] }]));
    let steps = runToEnd(simulator);
    expect(steps.at(-1)?.waitingForInput).toBe(true);
    expect(steps.map((step) => step.output ?? "").join("")).toBe("First Number:");
    simulator.handle("SimulationInputRequest", JSON.stringify({ text: "84" }));
    steps = runToEnd(simulator);
    simulator.provideInput("36");
    steps = [...steps, ...runToEnd(simulator)];
    expect(steps.at(-1)?.isComplete).toBe(true);
    expect(steps.map((step) => step.output ?? "").join("")).toBe("Second Number: gcM=12\n\n");
  });

  it("applies the configuration: without forwarding there are more stalls", () => {
    const cycles = (forwarding: boolean) => {
      const simulator = new DLXSimulator();
      simulator.init(request("prim.s", EXAMPLES["prim.s"]));
      simulator.configure({ ...CONFIG, enabledForwarding: forwarding });
      return (runToEnd(simulator).at(-1) as LocalSimulationStep).statistics.TOTAL?.CYCLES_EXECUTED.cycles ?? 0;
    };
    expect(cycles(false)).toBeGreaterThan(cycles(true));
  });

  it("changes registers and memory", () => {
    const simulator = new DLXSimulator();
    simulator.init(request("a.s", " add r2,r1,r1\n trap 0"));
    expect(simulator.updateRegisters([{ typeRegister: "Integer", register: "R1", hexadecimalValue: "0x00000015" }])).toEqual({
      allOK: true,
      registerToUpdates: [{ typeRegister: "Integer", register: "R1", hexadecimalValue: "0x00000015" }],
    });
    expect(simulator.updateRegisters([{ typeRegister: "Double", register: "F2", hexadecimalValue: "400921FB54442D18" }]).registerToUpdates[0].hexadecimalValue).toBe(
      "0x400921FB54442D18",
    );
    expect(simulator.updateMemory([{ typeData: "Word", address: "0x00002000", value: "0xCAFE" }]).allOK).toBe(true);
    expect(simulator.updateMemory([{ typeData: "Word", address: "0x00002001", value: "1" }]).allOK).toBe(false);
    const steps = runToEnd(simulator);
    expect(steps.flatMap((step) => step.registers)).toContainEqual({ typeRegister: "Integer", register: "R2", hexadecimalValue: "0x0000002A" });
  });

  it("stops with the error of the program", () => {
    const simulator = new DLXSimulator();
    simulator.init(request("a.s", " addi r1,r0,1\n lw r2,0(r1)\n trap 0"));
    const last = runToEnd(simulator).at(-1) as LocalSimulationStep;
    expect(last.isComplete).toBe(true);
    expect(last.error).toMatch(/not aligned/);
  });
});

describe("DLXSimulator, for the teaching tools", () => {
  const hazards = "        .text\nmain:   addi r1,r0,5\n        add  r2,r1,r1\n        lw   r3,0(r0)\n        add  r4,r3,r3\n        trap 0\n";
  const stallsOf = (forwarding: boolean) => {
    const simulator = new DLXSimulator();
    simulator.configure({ ...CONFIG, enabledForwarding: forwarding });
    simulator.init(request("hazards.s", hazards));
    return runToEnd(simulator).flatMap((step) => step.stalls ?? []);
  };

  it("explains each stall: the register, the instruction that produces it and whether forwarding helps (EDU-01)", () => {
    const without = stallsOf(false).filter((stall) => stall.kind === "raw");
    expect(without.find((stall) => stall.row === 1)).toMatchObject({ label: "R-Stall", register: "R1", cause: 0, forwardingHelps: true });
    const withForwarding = stallsOf(true).filter((stall) => stall.kind === "raw");
    // With forwarding only the load followed by its use stalls: a real dependency, which forwarding does not avoid
    expect(withForwarding.map((stall) => stall.row)).toEqual([3]);
    expect(withForwarding[0]).toMatchObject({ register: "R3", cause: 2, forwardingHelps: false });
    // The instruction behind a stalled one waits too, because of it
    expect(stallsOf(false).find((stall) => stall.kind === "blocked")?.cause).toBe(1);
  });

  it("lists the symbols of the program, with their address and whether they are global", () => {
    const simulator = new DLXSimulator();
    const init = simulator.init(request("prim.s", EXAMPLES["prim.s"]));
    const byName = new Map(init.symbols.map((symbol) => [symbol.name, symbol]));
    expect(byName.get("main")).toEqual({ name: "main", address: "0x00000100", file: "prim.s", global: true });
    expect(byName.get("Table")).toMatchObject({ address: "0x00001004", global: true });
    expect(byName.get("Loop")).toMatchObject({ global: false });
  });

  it("uses only the modules chosen, when they are chosen (NUC-10)", () => {
    const files = [
      { name: "input.s", content: EXAMPLES["input.s"] },
      { name: "prim.s", content: EXAMPLES["prim.s"] },
    ];
    const automatic = new DLXSimulator().init(request("gcm.s", EXAMPLES["gcm.s"], files));
    expect(automatic.modules).toEqual(["input.s"]);
    const none = new DLXSimulator().init({ ...request("gcm.s", EXAMPLES["gcm.s"], files), modules: [] });
    expect(none.canSimulate).toBe(false);
    expect(none.errors.some((error) => /Undefined symbol: InputUnsigned/.test(error.message))).toBe(true);
    const chosen = new DLXSimulator().init({ ...request("gcm.s", EXAMPLES["gcm.s"], files), modules: ["input.s", "missing.s"] });
    expect(chosen).toMatchObject({ canSimulate: true, modules: ["input.s"] });
  });

  it("compares a program with and without forwarding (EDU-02)", () => {
    const answer = JSON.parse(
      new DLXSimulator().handle("CompareForwardingRequest", JSON.stringify({ init: request("prim.s", EXAMPLES["prim.s"]), configuration: CONFIG })),
    ) as import("@core/engine/simulator").CompareResponse;
    expect(answer.withForwarding.stoppedBy).toBe("complete");
    expect(answer.withoutForwarding.stoppedBy).toBe("complete");
    expect(answer.withForwarding.instructions).toBe(answer.withoutForwarding.instructions);
    expect(answer.withoutForwarding.cycles).toBeGreaterThan(answer.withForwarding.cycles);
    expect(answer.withoutForwarding.rawStalls).toBeGreaterThan(answer.withForwarding.rawStalls);
    expect(answer.withForwarding.cpi).toBeCloseTo(answer.withForwarding.cycles / answer.withForwarding.instructions, 2);
  });
});

describe("DLXSimulator with SuperDLX", () => {
  const SUPERDLX: TypeConfigurationMachine = { ...CONFIG, architecture: "superdlx" };

  it("runs the program in the superscalar machine: the same memory, fewer cycles, events and no pipeline of DLX", () => {
    const dlx = new DLXSimulator();
    dlx.configure(CONFIG);
    dlx.init(request("prim.s", EXAMPLES["prim.s"]));
    const dlxSteps = runToEnd(dlx);
    const superdlx = new DLXSimulator();
    superdlx.configure(SUPERDLX);
    superdlx.init(request("prim.s", EXAMPLES["prim.s"]));
    const steps = runToEnd(superdlx);
    expect(superdlx.architectureId).toBe("superdlx");
    expect(steps.at(-1)?.isComplete).toBe(true);
    expect(steps.length).toBeLessThan(dlxSteps.length);
    const written = (all: LocalSimulationStep[]) => all.flatMap((step) => step.memory).map((change) => `${change.address}=${change.value}`);
    expect(new Set(written(steps))).toEqual(new Set(written(dlxSteps)));
    expect(steps[0].superscalar?.events.some((event) => event.kind === "F")).toBe(true);
    expect(steps.every((step) => step.pipeline.IF.draw === false)).toBe(true);
    // The statistics of DLX have what SuperDLX can say
    expect(steps.at(-1)?.statistics.TOTAL?.ID_EXECUTED.instructions).toBe(dlx.pipelineStats?.instructions);
  });

  it("gives the whole machine only when it is asked (the last cycle of each message)", () => {
    const simulator = new DLXSimulator();
    simulator.configure(SUPERDLX);
    simulator.init(request("prim.s", EXAMPLES["prim.s"]));
    const step = simulator.step();
    expect(step.superscalar?.snapshot).toBeUndefined();
    simulator.attachSnapshot(step);
    expect(step.superscalar?.snapshot?.cycle).toBe(0);
    expect(step.superscalar?.snapshot?.queue.length).toBeGreaterThan(0);
    expect(step.superscalar?.stats?.cycles).toBe(1);
  });

  it("uses the parameters of SuperDLX it is given, validated", () => {
    const simulator = new DLXSimulator();
    simulator.configure({ ...SUPERDLX, superscalar: { fetch: 1, decode: 1, commit: 1 } as never });
    simulator.init(request("prim.s", EXAMPLES["prim.s"]));
    const steps = runToEnd(simulator);
    for (const step of steps) expect(step.superscalar?.events.filter((event) => event.kind === "F").length ?? 0).toBeLessThanOrEqual(1);
  });

  it("compares the program in DLX and in SuperDLX", () => {
    const simulator = new DLXSimulator();
    const result = JSON.parse(
      simulator.handle("CompareArchitecturesRequest", JSON.stringify({ init: request("prim.s", EXAMPLES["prim.s"]), configuration: CONFIG })),
    );
    expect(result.dlx).toMatchObject({ architecture: "dlx", stoppedBy: "complete" });
    expect(result.superdlx).toMatchObject({ architecture: "superdlx", stoppedBy: "complete" });
    expect(result.superdlx.instructions).toBe(result.dlx.instructions);
    expect(result.superdlx.cycles).toBeLessThan(result.dlx.cycles);
    expect(result.superdlx.ipc).toBeGreaterThan(result.dlx.ipc);
  });

  it("compares forwarding always in DLX", () => {
    const simulator = new DLXSimulator();
    const result = JSON.parse(
      simulator.handle("CompareForwardingRequest", JSON.stringify({ init: request("prim.s", EXAMPLES["prim.s"]), configuration: SUPERDLX })),
    );
    expect(result.withForwarding.architecture).toBe("dlx");
    expect(result.withoutForwarding.cycles).toBeGreaterThan(result.withForwarding.cycles);
  });
});

// 14 instructions: 1 load, 3 stores, 2 branches (1 taken), 4 floating point operations and the trap
const MIXED = `        .data
x:      .double 1.5
        .text
main:   ld   f2,x(r0)
        addd f4,f2,f2
        multd f6,f4,f2
        multd f8,f4,f2
        divd f10,f6,f2
        addi r1,r0,2
loop:   subi r1,r1,1
        sw   x(r0),r1
        bnez r1,loop
        sd   x(r0),f10
        trap 0
`;
/** Each unit with its own number, so that none can take the place of another */
const UNITS: TypeConfigurationMachine = {
  ...CONFIG,
  addition: { count: 2, delay: 3 },
  multiplication: { count: 3, delay: 4 },
  division: { count: 4, delay: 6 },
};
const load = (content: string, configuration = CONFIG) => {
  const simulator = new DLXSimulator();
  simulator.configure(configuration);
  simulator.init(request("a.s", content));
  return simulator;
};
const EMPTY = { address: "", addressRow: 0, draw: false };

describe("DLXSimulator, the requests", () => {
  const ask = (simulator: DLXSimulator, event: string, data?: unknown) => JSON.parse(simulator.handle(event, data === undefined ? "" : JSON.stringify(data)));

  it("answers each one", () => {
    const simulator = new DLXSimulator();
    expect(ask(simulator, "UpdateConfigurationMachineRequest", UNITS)).toEqual(UNITS);
    expect(ask(simulator, "SimulationInitRequest", request("a.s", MIXED))).toMatchObject({ id: "local", filename: "a.s", date: "", lines: 15, canSimulate: true });
    expect(ask(simulator, "SimulationNextStepRequest")).toMatchObject({ step: 0, line: 4 });
    expect(ask(simulator, "UpdateRegisterRequest", [{ typeRegister: "Integer", register: "R9", hexadecimalValue: "9" }]).allOK).toBe(true);
    expect(ask(simulator, "UpdateMemoryRequest", [{ typeData: "Byte", address: "0x10", value: "9" }]).allOK).toBe(true);
    expect(ask(simulator, "SimulationInputRequest", { text: "a" })).toEqual({ allOK: true });
    expect(() => simulator.handle("OtherRequest", "")).toThrow("Unknown request OtherRequest");
  });

  it("a file without name is main.s", () => {
    expect(new DLXSimulator().init(request("", " trap 0")).filename).toBe("main.s");
  });

  it("the first step has the processor at rest: the PC at the entry and no cells", () => {
    const simulator = new DLXSimulator();
    simulator.configure(UNITS);
    const { runner } = simulator.init(request("a.s", MIXED));
    const units = (count: number) => Array.from({ length: count }, (_, unit) => ({ ...EMPTY, unit }));
    expect(runner).toEqual([
      {
        step: -1,
        line: 0,
        isNewInstruction: false,
        isComplete: false,
        pipeline: { IF: EMPTY, ID: EMPTY, intEX: EMPTY, MEM: EMPTY, WB: EMPTY, faddEX: units(2), fmultEX: units(3), fdivEX: units(4), arrows: [] },
        registers: [{ typeRegister: "Control", register: "PC", hexadecimalValue: "0x00000100" }],
        memory: [
          { typeData: "Word", address: "0x00001000", value: "0x3FF80000" },
          { typeData: "Word", address: "0x00001004", value: "0x00000000" },
        ],
        statistics: {},
      },
    ]);
  });

  it("says in which module an error is, in the first line of the program", () => {
    const simulator = new DLXSimulator();
    const init = simulator.init({ ...request("a.s", " .text\nmain: trap 0", [{ name: "b.s", content: " nop\n frob r1" }]), modules: ["b.s"] });
    expect(init.errors).toEqual([{ line: 1, message: "b.s:2: Unknown instruction frob", severity: 8 }]);
  });

  it("only the instructions of the main file have a line", () => {
    const simulator = new DLXSimulator();
    const helper = { name: "b.s", content: " .text\n .global helper\nhelper: jr r31" };
    const init = simulator.init(request("a.s", " .text\nmain: jal helper\n trap 0", [helper]));
    expect(init.machineInstructions.map(({ instruction, line }) => [instruction, line])).toEqual([
      ["jal helper", 2],
      ["trap 0", 3],
      ["jr r31", undefined],
    ]);
    expect(init.machineInstructions.map(({ address }) => simulator.lineOf(Number(address)))).toEqual([2, 3, 0]);
  });
});

describe("DLXSimulator, the configuration", () => {
  const hardware = (configuration: TypeConfigurationMachine) => {
    const simulator = load(" trap 0", configuration);
    return simulator.step().statistics.HARDWARE;
  };

  it("keeps the limits of WinDLX: 1 to 8 units, 1 to 50 cycles and 512 bytes to 16 MB", () => {
    const all = (count: number, delay: number, memorySize: number) =>
      hardware({ ...CONFIG, memorySize, addition: { count, delay }, multiplication: { count, delay }, division: { count, delay } });
    const expected = (num: number, cycles: number, size: number) => ({
      MEMORY_SIZE: { size },
      FADD_EX_STAGES: { num, cycles },
      FMULT_EX_STAGES: { num, cycles },
      FDIV_EX_STAGES: { num, cycles },
      FORWARDING: { enabled: true },
    });
    expect(all(9, 51, 0x1000001)).toEqual(expected(8, 50, 0x1000000));
    expect(all(0, -1, 0x1ff)).toEqual(expected(1, 1, 0x200));
    expect(all(2.9, 3.9, 0x400)).toEqual(expected(2, 3, 0x400));
    expect(all(Number.NaN, Number.NaN, Number.NaN)).toEqual(expected(1, 1, 0x200));
  });

  it("takes each unit from its place, and forwarding unless it is turned off", () => {
    expect(hardware({ ...UNITS, enabledForwarding: false })).toEqual({
      MEMORY_SIZE: { size: 0x8000 },
      FADD_EX_STAGES: { num: 2, cycles: 3 },
      FMULT_EX_STAGES: { num: 3, cycles: 4 },
      FDIV_EX_STAGES: { num: 4, cycles: 6 },
      FORWARDING: { enabled: false },
    });
    expect(hardware({ ...CONFIG, enabledForwarding: undefined as never })?.FORWARDING.enabled).toBe(true);
  });

  it("an unknown architecture is DLX", () => {
    const simulator = load(" trap 0", { ...CONFIG, architecture: "other" as never });
    expect(simulator.architectureId).toBe("dlx");
    expect(simulator.superscalarStats).toBeNull();
    expect(simulator.pipelineStats).not.toBeNull();
  });

  it("starts the program again", () => {
    const simulator = load(MIXED);
    simulator.step();
    simulator.step();
    expect(simulator.cycles).toBe(2);
    simulator.configure(CONFIG);
    expect(simulator.cycles).toBe(0);
    expect(simulator.step()).toMatchObject({ step: 0, line: 4 });
  });

  it("without a program there is nothing to run", () => {
    const simulator = new DLXSimulator();
    expect(simulator.cycles).toBe(0);
    expect(simulator.step()).toMatchObject({ step: 0, line: 0, isComplete: true, registers: [], memory: [], statistics: {} });
    expect(simulator.updateRegisters([{ typeRegister: "Integer", register: "R1", hexadecimalValue: "1" }])).toEqual({ allOK: false, registerToUpdates: [] });
    expect(simulator.updateMemory([{ typeData: "Byte", address: "0x0", value: "1" }])).toEqual({ allOK: false, memoryToUpdates: [] });
  });
});

describe("DLXSimulator, each step", () => {
  it("tells what is in each stage and each unit", () => {
    const steps = runToEnd(load(MIXED, UNITS));
    const cell = (row: number, draw: boolean | string = true) => ({ address: `0x${(0x100 + 4 * row).toString(16).toUpperCase().padStart(8, "0")}`, addressRow: row, draw });
    // The two products are in two units, and the addition writes its result
    const { arrows, ...stages } = steps[8].pipeline;
    expect(stages).toMatchObject({ IF: cell(5), ID: cell(4), intEX: EMPTY, MEM: EMPTY, WB: cell(1) });
    expect(stages.faddEX).toEqual([0, 1].map((unit) => ({ ...EMPTY, unit })));
    expect(stages.fmultEX).toEqual([{ ...cell(2), unit: 0 }, { ...cell(3), unit: 1 }, { ...EMPTY, unit: 2 }]);
    expect(arrows).toEqual([]);
    // Two cycles before, the first product waited for the addition: a red arrow when it stalls, a green one when it gets the result
    expect(steps[5].pipeline).toMatchObject({ IF: cell(3, "R-Stall"), ID: cell(2, "R-Stall"), faddEX: [{ ...cell(1), unit: 0 }, EMPTY] });
    expect(steps[5].pipeline.arrows).toEqual([{ fromAddressRow: 1, fromStep: 4, toAddressRow: 2, toStep: 5, color: 0xdc2626 }]);
    expect(steps[7].pipeline.arrows).toEqual([{ fromAddressRow: 1, fromStep: 6, toAddressRow: 2, toStep: 7, color: 0x16a34a }]);
    // The division, in its own units
    expect(steps.some((step) => step.pipeline.fdivEX[0].addressRow === 4 && step.pipeline.fdivEX[0].draw)).toBe(true);
    expect(steps.some((step) => step.pipeline.MEM.addressRow === 0 && step.pipeline.MEM.draw)).toBe(true);
    expect(steps.some((step) => step.pipeline.intEX.addressRow === 5 && step.pipeline.intEX.draw)).toBe(true);
  });

  it("the line is the one of the instruction fetched, or the newest one while none is", () => {
    const steps = runToEnd(load(MIXED, UNITS));
    expect(steps.slice(0, 9).map((step) => [step.line, step.isNewInstruction])).toEqual([
      [4, true],
      [5, true],
      [6, true],
      [6, false],
      [7, true],
      [7, false],
      [7, false],
      [8, true],
      [9, true],
    ]);
  });

  it("tells the registers and the memory that change, and what is read", () => {
    const steps = runToEnd(load(MIXED, UNITS));
    expect(steps[3].reads).toEqual([{ address: 0x1000, bytes: 8 }]);
    expect(steps.filter((step) => step.reads !== undefined)).toHaveLength(1);
    expect(steps[4].registers).toContainEqual({ typeRegister: "Float", register: "F2", hexadecimalValue: "0x3FF80000" });
    expect(steps.flatMap((step) => step.registers)).toContainEqual({ typeRegister: "Integer", register: "R1", hexadecimalValue: "0x00000001" });
    // (1.5 + 1.5) * 1.5 / 1.5 = 3
    expect(steps.flatMap((step) => step.memory)).toEqual([
      { typeData: "Word", address: "0x00001000", value: "0x00000001" },
      { typeData: "Word", address: "0x00001000", value: "0x00000000" },
      { typeData: "Double", address: "0x00001000", value: "0x4008000000000000" },
    ]);
  });

  it("writes each size of the memory with its digits", () => {
    const steps = runToEnd(load(" addi r1,r0,-2\n movi2fp f1,r1\n sb 0x1000(r0),r1\n sh 0x1002(r0),r1\n sf 0x1004(r0),f1\n trap 0"));
    expect(steps.flatMap((step) => step.memory)).toEqual([
      { typeData: "Byte", address: "0x00001000", value: "0xFE" },
      { typeData: "HalfWord", address: "0x00001002", value: "0xFFFE" },
      { typeData: "Float", address: "0x00001004", value: "0xFFFFFFFE" },
    ]);
  });

  it("what does not happen in a step is not sent", () => {
    const step = load(MIXED).step();
    for (const key of ["output", "io", "waitingForInput", "error", "reads"] as const) expect(step[key], key).toBeUndefined();
    expect(step.stalls).toEqual([]);
    expect(step.isComplete).toBe(false);
  });
});

describe("DLXSimulator, the statistics", () => {
  const COUNTS = {
    CONDITIONAL: { TOTAL: { num: 2, per: 14.29 }, TAKEN: { num: 1, per: 50 }, NOT_TAKEN: { num: 1, per: 50 } },
    LOAD_STORE: { TOTAL: { num: 4, per: 28.57 }, LOADS: { num: 1, per: 25 }, STORES: { num: 3, per: 75 } },
    FLOATING: {
      TOTAL: { num: 4, per: 28.57 },
      ADDITIONS: { num: 1, per: 25 },
      MULTIPLICATIONS: { num: 2, per: 50 },
      DIVISIONS: { num: 1, per: 25 },
    },
    TRAPS: { TOTAL: { num: 1, per: 7.14 } },
  };
  const none = { num: 0, per: 0 };

  it("counts the instructions and the stalls of DLX, with their percentages", () => {
    const { statistics } = runToEnd(load(MIXED, UNITS)).at(-1) as LocalSimulationStep;
    expect(statistics).toEqual({
      TOTAL: {
        CYCLES_EXECUTED: { cycles: 27 },
        ID_EXECUTED: { instructions: 14 },
        INSTRUCTIONS_IN_PIPELINE: { instructions_in_pipeline: 1 },
      },
      HARDWARE: {
        MEMORY_SIZE: { size: 0x8000 },
        FADD_EX_STAGES: { num: 2, cycles: 3 },
        FMULT_EX_STAGES: { num: 3, cycles: 4 },
        FDIV_EX_STAGES: { num: 4, cycles: 6 },
        FORWARDING: { enabled: true },
      },
      STALLS: {
        // The addition waits a cycle for the load; the first product, two for the addition, and the division, two for it
        RAW_STALLS: { num: 5, per: 18.52 },
        LD_STALLS: { num: 1, per: 20 },
        BRANCH_STALLS: none,
        FLOATING_POINT_STALLS: { num: 4, per: 80 },
        WAW_STALLS: none,
        STRUCTURAL_STALLS: none,
        CONTROL_STALLS: { num: 1, per: 3.7 },
        TRAP_STALLS: { num: 3, per: 11.11 },
        TOTAL: { num: 9, per: 33.33 },
      },
      ...COUNTS,
    });
  });

  it("SuperDLX counts the same instructions, with its own units and no stalls of DLX", () => {
    const simulator = load(MIXED, { ...UNITS, architecture: "superdlx" });
    const { statistics } = runToEnd(simulator).at(-1) as LocalSimulationStep;
    expect(statistics).toEqual({
      TOTAL: {
        CYCLES_EXECUTED: { cycles: simulator.superscalarStats?.cycles },
        ID_EXECUTED: { instructions: 14 },
        INSTRUCTIONS_IN_PIPELINE: { instructions_in_pipeline: 0 },
      },
      HARDWARE: {
        MEMORY_SIZE: { size: 0x8000 },
        FADD_EX_STAGES: { num: 4, cycles: 2 },
        FMULT_EX_STAGES: { num: 4, cycles: 5 },
        FDIV_EX_STAGES: { num: 2, cycles: 10 },
        FORWARDING: { enabled: true },
      },
      STALLS: {
        RAW_STALLS: none,
        LD_STALLS: none,
        BRANCH_STALLS: none,
        FLOATING_POINT_STALLS: none,
        WAW_STALLS: none,
        STRUCTURAL_STALLS: none,
        CONTROL_STALLS: none,
        TRAP_STALLS: none,
        TOTAL: none,
      },
      ...COUNTS,
    });
  });
});

describe("DLXSimulator, the changes of the user", () => {
  const change = (typeRegister: string, register: string, hexadecimalValue: string) => {
    const simulator = load(MIXED);
    return simulator.updateRegisters([{ typeRegister, register, hexadecimalValue } as never]);
  };

  it.each([
    ["Integer", "r31", "0xffffffff", "R31", "0xFFFFFFFF"],
    ["Integer", "R1", "", "R1", "0x00000000"],
    // Only the 32 low bits fit
    ["Integer", "R1", "0x123456789", "R1", "0x23456789"],
    ["Float", "F0", "0X3F800000", "F0", "0x3F800000"],
    ["Float", "F31", "1", "F31", "0x00000001"],
    ["Double", "F0", "0x1", "F0", "0x0000000000000001"],
    ["Double", "F30", "0x3FF0000000000002", "F30", "0x3FF0000000000002"],
    ["Control", "PC", "0x104", "PC", "0x00000104"],
    ["Control", "FPSR", "3", "FPSR", "0x00000001"],
  ])("%s %s = %s", (type, register, value, name, written) => {
    expect(change(type, register, value)).toEqual({ allOK: true, registerToUpdates: [{ typeRegister: type, register: name, hexadecimalValue: written }] });
  });

  it.each([
    ["Integer", "R0"],
    ["Integer", "R32"],
    ["Float", "F32"],
    ["Double", "F1"],
    ["Double", "F32"],
    ["Control", "IR"],
    ["Other", "PC"],
    ["Other", "FPSR"],
    ["Other", "R1"],
    ["Other", "F2"],
  ])("%s %s cannot be changed", (type, register) => {
    expect(change(type, register, "1")).toEqual({ allOK: false, registerToUpdates: [] });
  });

  it("the program runs with them", () => {
    const simulator = load(" sd 0x1000(r0),f2\n sf 0x1008(r0),f4\n bfpt fin\n sw 0x100c(r0),r1\nfin: trap 0");
    simulator.updateRegisters([
      { typeRegister: "Double", register: "F2", hexadecimalValue: "0x1122334455667788" },
      { typeRegister: "Float", register: "F4", hexadecimalValue: "0x99AABBCC" },
      { typeRegister: "Control", register: "FPSR", hexadecimalValue: "1" },
    ]);
    expect(runToEnd(simulator).flatMap((step) => step.memory.map((write) => write.value))).toEqual(["0x1122334455667788", "0x99AABBCC"]);
  });

  it("the PC is where it goes on", () => {
    const simulator = load(" addi r1,r0,1\n addi r2,r0,2\n trap 0");
    simulator.updateRegisters([{ typeRegister: "Control", register: "PC", hexadecimalValue: "0x104" }]);
    expect(simulator.step()).toMatchObject({ line: 2, pipeline: { IF: { address: "0x00000104" } } });
  });

  it("writes the memory with the size of each type, and leaves out what cannot be written", () => {
    const simulator = load(" ld f0,0x1000(r0)\n ld f2,0x1008(r0)\n ld f4,0x1010(r0)\n trap 0");
    const good = [
      { typeData: "Byte", address: "0x1000", value: "0x1FF" },
      { typeData: "HalfWord", address: "0x1002", value: "0x1FFFE" },
      { typeData: "Word", address: "0x1004", value: "0x112345678" },
      { typeData: "Float", address: "0x1008", value: "0X3F800000" },
      { typeData: "Double", address: "0x1010", value: "0x1122334455667788" },
      { typeData: "Word", address: "0x100c", value: "" },
    ];
    const bad = [
      { typeData: "Other", address: "0x1000", value: "1" },
      { typeData: "Word", address: "0x8000", value: "1" },
      { typeData: "Double", address: "0x7ffc", value: "0x1111111122222222" },
      { typeData: "Word", address: "0x1000", value: "xyz" },
    ];
    expect(simulator.updateMemory(good as never)).toEqual({ allOK: true, memoryToUpdates: good });
    expect(simulator.updateMemory([...bad, good[0]] as never)).toEqual({ allOK: false, memoryToUpdates: [good[0]] });
    const loaded = runToEnd(simulator).flatMap((step) => step.registers.filter((change) => change.typeRegister === "Float"));
    expect(loaded.map((change) => `${change.register}=${change.hexadecimalValue}`)).toEqual([
      "F0=0xFF00FFFE",
      "F1=0x12345678",
      "F2=0x3F800000",
      "F3=0x00000000",
      "F4=0x11223344",
      "F5=0x55667788",
    ]);
  });
});

describe("DLXSimulator, the events of SuperDLX", () => {
  it("each instruction says what it does: where it goes, when it is done in fetch and when its branch was mispredicted", () => {
    const simulator = load(" nop\n j sigue\nsigue: addi r1,r0,1\n beqz r0,fin\n nop\nfin: trap 0", { ...CONFIG, architecture: "superdlx" });
    const steps = runToEnd(simulator);
    const events = steps.flatMap((step) => step.superscalar?.events ?? []);
    const fetched = (pc: number) => events.find((event) => event.kind === "F" && event.pc === pc);
    expect(fetched(0x100)).toMatchObject({ row: 0, retired: true });
    expect(fetched(0x104)).toMatchObject({ retired: true });
    expect(fetched(0x108)).toEqual({ row: 2, pc: 0x108, kind: "F", side: "int", pool: "int.alu" });
    expect(fetched(0x10c)).toEqual({ row: 3, pc: 0x10c, kind: "F", side: "int", pool: "int.branch" });
    expect(events.find((event) => event.kind === "D" && event.row === 2)).toEqual({ row: 2, pc: 0x108, kind: "D" });
    const wrong = events.filter((event) => event.mispredicted);
    expect(wrong).toHaveLength(simulator.superscalarStats?.mispredicted ?? -1);
    expect(wrong.every((event) => event.kind === "I")).toBe(true);
    expect(steps[0]).toMatchObject({ step: 0, isNewInstruction: true, isComplete: false });
    expect(steps.at(-1)).toMatchObject({ isComplete: true, isNewInstruction: false, line: 0 });
  });

  it("the machine is not attached to the steps of DLX", () => {
    const simulator = load(" trap 0");
    const step = simulator.step();
    simulator.attachSnapshot(step);
    expect(step.superscalar).toBeUndefined();
  });

  it("stops at the errors and waits for the input, as DLX", () => {
    const superdlx = { ...CONFIG, architecture: "superdlx" } as const;
    const last = runToEnd(load(" addi r1,r0,1\n lw r2,0(r1)\n trap 0", superdlx)).at(-1);
    expect(last).toMatchObject({ isComplete: true, error: expect.stringMatching(/not aligned/) });
    expect(summarize(request("gcm.s", EXAMPLES["gcm.s"], [{ name: "input.s", content: EXAMPLES["input.s"] }]), superdlx).stoppedBy).toBe("input");
  });
});

describe("the summary of a run", () => {
  it("has the figures of DLX", () => {
    expect(summarize(request("a.s", MIXED), UNITS)).toEqual({
      architecture: "dlx",
      stoppedBy: "complete",
      cycles: 27,
      instructions: 14,
      // 27 / 14 and 14 / 27
      cpi: 1.93,
      ipc: 0.52,
      rawStalls: 5,
      wawStalls: 0,
      structuralStalls: 0,
      controlStalls: 1,
      // And the 3 of the trap
      totalStalls: 9,
    });
  });

  it("has the figures of SuperDLX, without stalls and with what it squashed", () => {
    const simulator = load(MIXED, { ...CONFIG, architecture: "superdlx" });
    runToEnd(simulator);
    const stats = simulator.superscalarStats;
    expect(stats?.mispredicted).toBeGreaterThan(0);
    expect(summarize(request("a.s", MIXED), { ...CONFIG, architecture: "superdlx" })).toMatchObject({
      architecture: "superdlx",
      cycles: stats?.cycles,
      instructions: 14,
      rawStalls: 0,
      totalStalls: 0,
      mispredicted: stats?.mispredicted,
      squashed: stats?.squashed,
    });
  });

  it("adds up every kind of stall", () => {
    // Two products for one unit, and an addition that would write F4 before the product does
    const { rawStalls, wawStalls, structuralStalls, controlStalls, totalStalls } = summarize(
      request("a.s", " multd f4,f0,f2\n multd f6,f0,f2\n addd f6,f0,f2\n trap 0"),
      CONFIG,
    );
    expect(structuralStalls).toBeGreaterThan(0);
    expect(wawStalls).toBeGreaterThan(0);
    // The rest are the ones of the trap, which waits for the instructions before it
    expect(totalStalls).toBeGreaterThan(rawStalls + wawStalls + structuralStalls + controlStalls);
  });

  it("says why it stopped", () => {
    const summary = (content: string, maxCycles?: number) => summarize(request("a.s", content), CONFIG, maxCycles);
    expect(summary("loop: j loop", 50)).toMatchObject({ stoppedBy: "limit", cycles: 50 });
    expect(summary(" addi r1,r0,1\n lw r2,0(r1)")).toMatchObject({ stoppedBy: "error", error: expect.stringMatching(/not aligned/) });
    expect(summary(" frob r1")).toMatchObject({ stoppedBy: "error", error: "Unknown instruction frob", cycles: 0, instructions: 0, cpi: 0, ipc: 0 });
    expect(summarize(request("gcm.s", EXAMPLES["gcm.s"], [{ name: "input.s", content: EXAMPLES["input.s"] }]), CONFIG).stoppedBy).toBe("input");
  });
});

describe("DLXSimulator, the details", () => {
  const SUPERDLX = { ...CONFIG, architecture: "superdlx" } as const;
  const HELLO = `        .data
text:   .asciiz "Hi"
        .align 2
args:   .word 1,text,2
        .text
main:   addi r14,r0,args
        lw   r2,args(r0)
        trap 4
        trap 0
`;

  it.each([CONFIG, SUPERDLX])("sends the console and what is read in the cycle they happen", (configuration) => {
    const steps = runToEnd(load(HELLO, configuration));
    const writes = steps.filter((step) => step.output !== undefined);
    expect(writes.map((step) => step.output)).toEqual(["Hi"]);
    expect(writes[0].io).toEqual([{ trap: 4, descriptor: 1, text: "Hi" }]);
    expect(steps.filter((step) => step.io !== undefined)).toHaveLength(1);
    expect(steps.flatMap((step) => step.reads ?? [])).toContainEqual({ address: 0x1004, bytes: 4 });
    expect(steps[0].reads).toBeUndefined();
  });

  it("the line of SuperDLX is the one of the last instruction fetched", () => {
    const steps = runToEnd(load(" addi r1,r0,1\n addi r2,r0,2\n addi r3,r0,3\n trap 0", SUPERDLX));
    expect(steps[0].line).toBe(4);
  });

  it("marks the branch that was mispredicted, only when it is issued", () => {
    const simulator = load(MIXED, SUPERDLX);
    const wrong = runToEnd(simulator).flatMap((step) => step.superscalar?.events.filter((event) => "mispredicted" in event) ?? []);
    expect(wrong).toEqual([expect.objectContaining({ pc: 0x120, kind: "I", mispredicted: true })]);
    expect(simulator.superscalarStats?.mispredicted).toBe(1);
  });

  it("JAL is not done in fetch: it writes R31", () => {
    const events = runToEnd(load(" jal sub\n trap 0\nsub: jr r31", SUPERDLX)).flatMap((step) => step.superscalar?.events ?? []);
    expect(events.filter((event) => event.kind === "F" && event.pc === 0x100).map((event) => event.retired)).toEqual([undefined]);
  });

  it.each([CONFIG, SUPERDLX])("once it ends, or fails, it does not go on", (configuration) => {
    for (const program of [" trap 0", " addi r1,r0,1\n lw r2,0(r1)\n trap 0"]) {
      const simulator = load(program, configuration);
      runToEnd(simulator);
      const { cycles } = simulator;
      expect(simulator.step()).toMatchObject({ isComplete: true, isNewInstruction: false, statistics: {} });
      expect(simulator.cycles).toBe(cycles);
    }
  });

  it.each([CONFIG, SUPERDLX])("without loads, products or branches, their percentages are 0", (configuration) => {
    const { statistics } = runToEnd(load(" trap 0", configuration)).at(-1) as LocalSimulationStep;
    const none = { num: 0, per: 0 };
    expect(statistics.LOAD_STORE).toEqual({ TOTAL: none, LOADS: none, STORES: none });
    expect(statistics.FLOATING).toEqual({ TOTAL: none, ADDITIONS: none, MULTIPLICATIONS: none, DIVISIONS: none });
    expect(statistics.CONDITIONAL).toEqual({ TOTAL: none, TAKEN: none, NOT_TAKEN: none });
  });

  it("the total of the stalls adds up all of them", () => {
    const { STALLS } = (runToEnd(load(" multd f4,f0,f2\n multd f6,f0,f2\n addd f6,f0,f2\n add r1,r2,r3\n trap 0")).at(-1) as LocalSimulationStep).statistics;
    const parts = [STALLS?.RAW_STALLS, STALLS?.WAW_STALLS, STALLS?.STRUCTURAL_STALLS, STALLS?.CONTROL_STALLS, STALLS?.TRAP_STALLS];
    expect(STALLS?.WAW_STALLS.num).toBeGreaterThan(0);
    expect(STALLS?.STRUCTURAL_STALLS.num).toBeGreaterThan(0);
    expect(STALLS?.TOTAL.num).toBe(parts.reduce((total, part) => total + (part?.num ?? Number.NaN), 0));
  });

  it("a warning does not stop the program, and it is not the error of a run", () => {
    const twice = " .data 0x1000\n .word 1\n .data 0x1000\n .word 2\n .text\n";
    const init = new DLXSimulator().init(request("a.s", `${twice} trap 0`));
    expect(init.canSimulate).toBe(true);
    expect(init.errors[0]).toEqual({ line: 4, message: "Overwrites the address 0x1000", severity: 4 });
    expect(summarize(request("a.s", `${twice} frob`), CONFIG)).toMatchObject({ stoppedBy: "error", error: "Unknown instruction frob" });
  });

  it("names every label of an instruction", () => {
    const init = new DLXSimulator().init(request("a.s", "main:\nstart: trap 0"));
    expect(init.machineInstructions[0].text).toBe("main, start");
  });

  it("a module with several global symbols is added for one of them; the program is not a module of itself", () => {
    const module = { name: "b.s", content: " .text\n .global other\n .global helper\nother: nop\nhelper: jr r31" };
    const main = " .text\n .global main\nmain: jal helper\n trap 0";
    const init = new DLXSimulator().init(request("a.s", main, [module, { name: "a.s", content: main }]));
    expect(init).toMatchObject({ canSimulate: true, modules: ["b.s"], errors: [] });
    const itself = new DLXSimulator().init({ ...request("a.s", main, [module, { name: "a.s", content: main }]), modules: ["a.s", "b.s"] });
    expect(itself.modules).toEqual(["b.s"]);
  });

  it("the input ends with a single line break, even if it is not given", () => {
    const echo = `        .data
buffer: .space 8
args:   .word 0,buffer,8
        .text
main:   addi r14,r0,args
        trap 3
        trap 0
`;
    const read = (data: object) => {
      const simulator = load(echo);
      simulator.handle("SimulationInputRequest", JSON.stringify(data));
      return runToEnd(simulator).flatMap((step) => step.io ?? []);
    };
    expect(read({ text: "ab" })).toEqual([{ trap: 3, descriptor: 0, text: "ab\n" }]);
    expect(read({ text: "ab\n" })).toEqual([{ trap: 3, descriptor: 0, text: "ab\n" }]);
    expect(read({})).toEqual([{ trap: 3, descriptor: 0, text: "\n" }]);
  });

  it("only the low bit of the FPSR, and only the low byte of a byte, are written", () => {
    const simulator = load(" lbu r1,0x1000(r0)\n trap 0");
    expect(simulator.updateRegisters([{ typeRegister: "Control", register: "FPSR", hexadecimalValue: "2" }]).registerToUpdates[0].hexadecimalValue).toBe("0x00000000");
    simulator.updateMemory([{ typeData: "Byte", address: "0x1000", value: "0x112" }]);
    expect(runToEnd(simulator).flatMap((step) => step.registers)).toContainEqual({ typeRegister: "Integer", register: "R1", hexadecimalValue: "0x00000012" });
  });

  it("a double that does not fit whole is not written in part", () => {
    const simulator = load(" lw r1,0x7ffc(r0)\n trap 0");
    expect(simulator.updateMemory([{ typeData: "Double", address: "0x7ffc", value: "0x1111111122222222" }]).allOK).toBe(false);
    expect(runToEnd(simulator).flatMap((step) => step.registers.filter((change) => change.register === "LDR"))).toEqual([
      { typeRegister: "Control", register: "LDR", hexadecimalValue: "0x00000000" },
    ]);
  });
});
