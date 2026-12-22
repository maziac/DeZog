import * as assert from 'assert';
import {suite, test, setup} from 'mocha';
import {ZSimRemote} from '../src/remotes/zsimulator/zsimremote';
import {Settings} from '../src/settings/settings';
import {WorkspacePaths} from '../src/misc/workspacepaths';
import {Z80Registers, Z80RegistersClass} from '../src/remotes/z80registers';
import {Remote} from '../src/remotes/remotebase';
import {RemoteFactory} from '../src/remotes/remotefactory';
import {CpuHistoryClass} from '../src/remotes/cpuhistory';
import {MemoryModelColecoVision} from '../src/remotes/MemoryModel/colecovisionmemorymodels';
import {SpectrumUlaScreen} from '../src/remotes/zsimulator/spectrumulascreen';



suite('ZSimRemote', () => {
	let zsim: ZSimRemote;
	let zsimAny: any; // Same as any

	suite('48k', () => {

		setup(() => {
			WorkspacePaths.setExtensionPath('.');
			const cfg: any = {
				remoteType: 'zsim',
				zsim: {
					zxKeyboard: true,
					visualMemory: true,
					ulaScreen: "spectrum",
					cpuLoad: 1,
					Z80N: false,
					memoryModel: "ZX48K"
				},
				history: {
					reverseDebugInstructionCount: 0,
					spotCount: 0,
					codeCoverageEnabled: false
				}
			};
			const launch = Settings.Init(cfg);
			Settings.launch = launch;
			Z80RegistersClass.createRegisters(launch);
			zsim = new ZSimRemote(launch);
			zsimAny = zsim as any;
			zsimAny.configureMachine(Settings.launch.zsim);
		});

		test('Check ROM', () => {
			// Check first 2 bytes
			let value = zsim.memory.read8(0x0000);
			assert.equal(0xF3, value);
			value = zsim.memory.read8(0x0001);
			assert.equal(0xAF, value);

			// Check last 2 bytes
			value = zsim.memory.read8(0x3FFE);
			assert.equal(0x42, value);
			value = zsim.memory.read8(0x3FFF);
			assert.equal(0x3C, value);
		});


		test('ula bank', () => {
			let ulaBank = (zsim.zxUlaScreen as SpectrumUlaScreen).currentUlaBank;
			assert.equal(1, ulaBank);
			// Should not switch
			zsim.ports.write(0x7FFD, 0b01000);
			ulaBank = (zsim.zxUlaScreen as SpectrumUlaScreen).currentUlaBank;
			assert.equal(1, ulaBank);
		});
	});


	suite('breakpoint conditions with memory access', () => {
		setup(() => {
			const cfg: any = {
				remoteType: 'zsim',
				zsim: {memoryModel: 'RAM'},
				history: {reverseDebugInstructionCount: 0, spotCount: 0, codeCoverageEnabled: false}
			};
			const launch = Settings.Init(cfg);
			Settings.launch = launch;
			Z80RegistersClass.createRegisters(launch);
			RemoteFactory.createRemote(launch);	// Sets the global 'Remote', used by Expressions
			CpuHistoryClass.setCpuHistory(undefined);	// Might be left over from other tests
			zsim = Remote as ZSimRemote;
			zsimAny = zsim as any;
			zsimAny.configureMachine(launch.zsim);
			zsimAny.z80Cpu.hl = 0x9000;
			zsimAny.z80Cpu.bc = 0x1234;
			zsim.memory.writeBlock64k(0x9000, new Uint8Array([0x01, 0x80, 0xFF]));
			zsim.memory.writeBlock64k(0xFFFF, new Uint8Array([0x34, 0x12]));	// Wraps around
			Z80Registers.setCache(zsimAny.z80Cpu.getRegisterData());
		});

		// [condition, is met]
		const conditions: [string, boolean][] = [
			['b@(hl) === 1', true],
			['b@(HL) == 1', true],
			['b@(HL) == 2', false],
			['b@(HL+1) == 80h', true],
			['w@(HL) == 0x8001', true],
			['w@(9000h) == 0x8002', false],
			['w@(0xFFFF) == 0x1234', true],
			['w@(HL-1+1) - b@(HL) == 0x8000', true],
			['b@(b@(HL)+0x9000) == 80h', true],	// nested
			['B == 12h && b@(HL+2) > 0xFE', true],
			['B == 13h && b@(HL+2) > 0xFE', false],
			['!(b@(HL) == 1)', false],	// ASSERTION
			['b@(HL)', true],
			['b@(0x9100)', false],
			['B == 0x12', true],
			['', true],
		];

		for (const [condition, met] of conditions) {
			test("'" + condition + "'", async () => {
				const bp = {longAddress: 0x8000, condition};
				const expected = met ? condition : undefined;
				// Used in the cpu loop
				assert.equal(zsimAny.checkConditionAndLogSync(bp).condition, expected);
				// Used by all DZRP remotes
				assert.equal((await zsimAny.checkConditionAndLog(bp)).condition, expected);
			});
		}

		test('errors', async () => {
			for (const condition of ['b@(unknown_label) == 1', 'b@() == 1', 'b@(HL == 1']) {
				const bp = {longAddress: 0x8000, condition};
				assert.throws(() => zsimAny.checkConditionAndLogSync(bp), /Error evaluating/);
				await assert.rejects(zsimAny.checkConditionAndLog(bp), /Error evaluating/);
			}
		});

		test('memory is only read if required', async () => {
			let count = 0;
			const orig = zsimAny.sendDzrpCmdReadMemBlocks;
			zsimAny.sendDzrpCmdReadMemBlocks = async (blocks: any) => {
				count++;
				return orig.call(zsim, blocks);
			};
			await zsimAny.checkConditionAndLog({longAddress: 0x8000, condition: 'B == 0x13 && b@(HL) == 1'});
			assert.equal(count, 0);
			await zsimAny.checkConditionAndLog({longAddress: 0x8000, condition: 'B == 0x12 && b@(HL) == 1'});
			assert.equal(count, 1);
		});

		test('continue', async () => {
			// L: INC (HL); JR L
			zsim.memory.writeBlock64k(0x8000, new Uint8Array([0x34, 0x18, 0xFD]));
			zsimAny.z80Cpu.pc = 0x8000;
			const longAddress = Z80Registers.createLongAddress(0x8000, zsim.memory.getSlots());
			await zsim.setBreakpoint({longAddress, condition: 'b@(hl) === 5'} as any);
			zsim.startProcessing();
			const reason = await zsim.continue();
			assert.ok(reason.includes('Condition: b@(hl) === 5'), reason);
			assert.equal(zsim.memory.getMemory8(0x9000), 5);
			assert.equal(zsimAny.z80Cpu.pc, 0x8000);
		});

		suite('logpoints', () => {
			/** Runs a loop that increments (HL) until b@(HL) is 6.
			 * Returns the values of (HL) at which the logpoint was printed. */
			async function runWithLogpoint(logBp: any): Promise<number[]> {
				// L: INC (HL); JR L
				zsim.memory.writeBlock64k(0x8000, new Uint8Array([0x34, 0x18, 0xFD]));
				zsimAny.z80Cpu.pc = 0x8000;
				const logged: number[] = [];
				const log = {evaluate: async () => {logged.push(zsim.memory.getMemory8(0x9000)); return 'x';}};
				const slots = zsim.memory.getSlots();
				await zsim.setBreakpoint({longAddress: Z80Registers.createLongAddress(0x8000, slots), log, ...logBp});
				await zsim.setBreakpoint({longAddress: Z80Registers.createLongAddress(0x8001, slots), condition: 'b@(HL) == 6'} as any);
				zsim.startProcessing();
				await zsim.continue();
				return logged;
			}

			test('no condition', async () => {
				assert.deepEqual(await runWithLogpoint({}), [2, 3, 4, 5]);
			});

			test('condition false', async () => {
				assert.deepEqual(await runWithLogpoint({condition: 'B == 77'}), []);
			});

			test('condition sometimes true', async () => {
				assert.deepEqual(await runWithLogpoint({condition: 'b@(HL) >= 4'}), [4, 5]);
			});

			test('hit count condition', async () => {
				assert.deepEqual(await runWithLogpoint({hitCountCondition: '% 2 == 0', hitCounter: 0}), [3, 5]);
			});

			test('condition and hit count condition', async () => {
				// Only hits with a true condition are counted
				assert.deepEqual(await runWithLogpoint({condition: 'b@(HL) >= 3', hitCountCondition: '=== 2', hitCounter: 0}), [4]);
			});
		});
	});


	suite('memoryPagingControl, ZX128K', () => {

		setup(() => {
			WorkspacePaths.setExtensionPath('.');
			const cfg: any = {
				zsim: {
					zxKeyboard: true,
					visualMemory: true,
					ulaScreen: "spectrum",
					cpuLoad: 1,
					Z80N: false,
					memoryModel: "ZX128K"
				},
				history: {
					reverseDebugInstructionCount: 0,
					spotCount: 0,
					codeCoverageEnabled: false
				}
			};
			const launch = Settings.Init(cfg);
			Z80RegistersClass.createRegisters(launch);
			WorkspacePaths.setRootPath('/');	// Does not matter but must be set.
			zsim = new ZSimRemote(launch);
			zsimAny = zsim as any;
			zsimAny.configureMachine(Settings.launch.zsim);
		});

		test('Check ROM 0 / 1', () => {
			// The editor ROM (0) is enabled by default

			// Check first 2 bytes
			let value = zsim.memory.read8(0x0000);
			assert.equal(0xF3, value);
			value = zsim.memory.read8(0x0001);
			assert.equal(0x01, value);

			// Check last 2 bytes
			value = zsim.memory.read8(0x3FFE);
			assert.equal(0x00, value);
			value = zsim.memory.read8(0x3FFF);
			assert.equal(0x01, value);

			// Switch to 48K ROM
			zsim.ports.write(0x7FFD, 0b010000);

			// Check first 2 bytes
			value = zsim.memory.read8(0x0000);
			assert.equal(0xF3, value);
			value = zsim.memory.read8(0x0001);
			assert.equal(0xAF, value);

			// Check last 2 bytes
			value = zsim.memory.read8(0x3FFE);
			assert.equal(0x42, value);
			value = zsim.memory.read8(0x3FFF);
			assert.equal(0x3C, value);

			// Switch to 128k ROM
			zsim.ports.write(0x7FFD, 0);

			// Check first 2 bytes
			value = zsim.memory.read8(0x0000);
			assert.equal(0xF3, value);
			value = zsim.memory.read8(0x0001);
			assert.equal(0x01, value);

			// Check last 2 bytes
			value = zsim.memory.read8(0x3FFE);
			assert.equal(0x00, value);
			value = zsim.memory.read8(0x3FFF);
			assert.equal(0x01, value);
		});



		test('bank switching', () => {
			// Address used for writing/reading
			const address = 0xC000;

			// Put unique number in each bank
			for (let bank = 0; bank < 8; bank++) {
				// Do memory switch to bank x
				zsim.ports.write(0x7FFD, bank);
				// Write unique number
				zsim.memory.write8(address, 10 + bank);
			}

			// Now read the addresses and check
			for (let bank = 0; bank < 8; bank++) {
				// Do memory switch to bank x
				zsim.ports.write(0x7FFD, bank);
				// Read unique number
				const value = zsim.memory.read8(address);
				assert.equal(10 + bank, value);
			}

			// Check additionally the screen
			const value = zsim.memory.read8(address + 0x4000 - 0xC000);
			assert.equal(10 + 5, value);
		});


		test('ula switching', () => {
			let ulaBank = (zsim.zxUlaScreen as SpectrumUlaScreen).currentUlaBank;
			assert.equal(5, ulaBank);

			// Shadow ULA, Bank 7
			zsim.ports.write(0x7FFD, 0b01000);
			ulaBank = (zsim.zxUlaScreen as SpectrumUlaScreen).currentUlaBank;
			assert.equal(7, ulaBank);

			// Normal ULA, Bank 5
			zsim.ports.write(0x7FFD, 0);
			ulaBank = (zsim.zxUlaScreen as SpectrumUlaScreen).currentUlaBank;
			assert.equal(5, ulaBank);
		});


		test('paging disable', () => {
			// Disable memory paging
			zsim.ports.write(0x7FFD, 0b0100000);

			// Try a switch to 48k ROM
			zsim.ports.write(0x7FFD, 0b010000);

			// Check that this did not happen
			let value = zsim.memory.read8(0x0001);
			assert.equal(0x01, value);
			value = zsim.memory.read8(0x3FFF);
			assert.equal(0x01, value);
		});

	});



	suite('tbblue', () => {
		suite('REG_TURBO_MODE', () => {
			setup(() => {
				WorkspacePaths.setExtensionPath('.');
				const cfg: any = {
					remoteType: 'zsim',
					memoryModel: 'RAM',
					zsim: {
						cpuFrequency: 12345,
						tbblue: {
							REG_TURBO_MODE: true
						},
						zxBeeper: true
					},
					history: {
						reverseDebugInstructionCount: 0,
						spotCount: 0,
						codeCoverageEnabled: false
					}
				};
				const launch = Settings.Init(cfg);
				Z80RegistersClass.createRegisters(launch);
				WorkspacePaths.setRootPath('/');	// Does not matter but must be set.
				zsim = new ZSimRemote(launch) as any;
				zsimAny = zsim as any;
				zsimAny.configureMachine(Settings.launch.zsim);
			});

			test('set / get', () => {
				assert.equal(zsimAny.zxNextRegisters.cpuSpeed, 0b000000);
				assert.equal(zsim.z80Cpu.cpuFreq, 12345);

				// Change frequency
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				zsim.ports.write(0x253B, 0b00);	// 3.5MHz
				assert.equal(zsimAny.zxNextRegisters.cpuSpeed, 0b00);
				assert.equal(zsim.z80Cpu.cpuFreq, 3500000);
				// Read back
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				assert.equal(zsim.ports.read(0x253B), 0b000000);

				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				zsim.ports.write(0x253B, 0b01);	// 7MHz
				assert.equal(zsimAny.zxNextRegisters.cpuSpeed, 0b01);
				assert.equal(zsim.z80Cpu.cpuFreq, 7000000);
				// Read back
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				assert.equal(zsim.ports.read(0x253B), 0b010001);

				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				zsim.ports.write(0x253B, 0b10);	// 14MHz
				assert.equal(zsimAny.zxNextRegisters.cpuSpeed, 0b10);
				assert.equal(zsim.z80Cpu.cpuFreq, 14000000);
				// Read back
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				assert.equal(zsim.ports.read(0x253B), 0b100010);

				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				zsim.ports.write(0x253B, 0b11);	// 28MHz
				assert.equal(zsimAny.zxNextRegisters.cpuSpeed, 0b11);
				assert.equal(zsim.z80Cpu.cpuFreq, 28000000);
				// Read back
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				assert.equal(zsim.ports.read(0x253B), 0b110011);
			});

			test('zxBeeper', () => {
				const zxBeeper = zsim.zxBeeper as any;
				assert.equal(zxBeeper.cpuFrequency, 12345);

				// Change frequency
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				zsim.ports.write(0x253B, 0b11);	// 28Mhz
				// Read back
				assert.equal(zxBeeper.cpuFrequency, 28000000);
			});

			test('T-States', () => {
				const cpu = zsim.z80Cpu;
				const mem = zsim.memory;
				// 3.5Mhz
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				assert.equal(zsim.ports.read(0x253B), 0b000000);

				// Check default
				mem.write8(0x0000, 0x00 /* NOP */);
				cpu.pc = 0x0000;
				zsim.executeTstates = 0;
				cpu.execute(zsim);
				assert.equal(zsim.executeTstates, 4);

				// Switch to 28Mhz
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				zsim.ports.write(0x253B, 0b11);	// 28Mhz

				// Check 5 t-states
				cpu.pc = 0x0000;
				zsim.executeTstates = 0;
				cpu.execute(zsim);
				assert.equal(zsim.executeTstates, 5);

				// Switch to 14MHz
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				zsim.ports.write(0x253B, 0b10);	// 14Mhz
				// Check 4 t-states
				cpu.pc = 0x0000;
				zsim.executeTstates = 0;
				cpu.execute(zsim);
				assert.equal(zsim.executeTstates, 4);

				// Switch to 7MHz
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				zsim.ports.write(0x253B, 0b10);	// 7Mhz
				// Check 4 t-states
				cpu.pc = 0x0000;
				zsim.executeTstates = 0;
				cpu.execute(zsim);
				assert.equal(zsim.executeTstates, 4);

				// Switch to 3.5MHz
				zsim.ports.write(0x243B, 0x07);	// REG_TURBO_MODE
				zsim.ports.write(0x253B, 0b10);	// 3.5Mhz
				// Check 4 t-states
				cpu.pc = 0x0000;
				zsim.executeTstates = 0;
				cpu.execute(zsim);
				assert.equal(zsim.executeTstates, 4);
			});
		});
	});


	suite('tbblueMemoryManagementSlots', () => {

		setup(() => {
			WorkspacePaths.setExtensionPath('.');
			const cfg: any = {
				remoteType: 'zsim',
				zsim: {
					zxKeyboard: true,
					visualMemory: true,
					ulaScreen: "spectrum",
					cpuLoad: 1,
					Z80N: false,
					memoryModel: "ZXNEXT"
				},
				history: {
					reverseDebugInstructionCount: 0,
					spotCount: 0,
					codeCoverageEnabled: false
				}
			};
			Settings.launch = Settings.Init(cfg);
			const launch = Settings.launch;
			Z80RegistersClass.createRegisters(launch);
			WorkspacePaths.setRootPath('/');	// Does not matter but must be set.
			zsim = new ZSimRemote(launch) as any;
			zsimAny = zsim as any;
			zsimAny.configureMachine(Settings.launch.zsim);
		});

		test('bank switching RAM', () => {
			// Put unique number in each bank
			let bank = 0;
			for (let slot = 0; slot < 8; slot++) {
				const address = slot * 0x2000;
				for (let i = 0; i < 8; i++) {
					bank++;
					// Do memory switch to bank x
					zsim.ports.write(0x243B, 0x50 + slot);
					zsim.ports.write(0x253B, bank);
					// Write unique number
					zsim.memory.write8(address, 100 + 10 * slot + bank);
				}
			}

			// Now read the addresses and check
			bank = 0;
			for (let slot = 0; slot < 8; slot++) {
				const address = slot * 0x2000;
				for (let i = 0; i < 8; i++) {
					bank++;
					// Do memory switch to bank x
					zsim.ports.write(0x243B, 0x50 + slot);
					zsim.ports.write(0x253B, bank);
					// Read unique number
					const value = zsim.memory.read8(address);
					assert.equal(100 + 10 * slot + bank, value);
				}
			}
		});

		test('bank switching ROM', () => {
			// Do memory switch to slot0/bank10
			zsim.ports.write(0x243B, 0x50 + 0);
			zsim.ports.write(0x253B, 10);
			// Do memory switch to slot1/bank11
			zsim.ports.write(0x243B, 0x50 + 1);
			zsim.ports.write(0x253B, 11);
			// Write unique numbers
			zsim.memory.write8(0x0000, 100);
			zsim.memory.write8(0x0001, 101);
			zsim.memory.write8(0x3FFE, 102);
			zsim.memory.write8(0x3FFF, 103);

			// Switch to ROM
			zsim.ports.write(0x243B, 0x50 + 0);
			zsim.ports.write(0x253B, 0xFF);
			zsim.ports.write(0x243B, 0x50 + 1);
			zsim.ports.write(0x253B, 0xFF);

			// Check first 2 bytes
			let value = zsim.memory.read8(0x0000);
			assert.equal(0xF3, value);
			value = zsim.memory.read8(0x0001);
			assert.equal(0xAF, value);

			// Check last 2 bytes
			value = zsim.memory.read8(0x3FFE);
			assert.equal(0x42, value);
			value = zsim.memory.read8(0x3FFF);
			assert.equal(0x3C, value);

			// Switch back to RAM
			// Do memory switch to slot0/bank10
			zsim.ports.write(0x243B, 0x50 + 0);
			zsim.ports.write(0x253B, 10);
			// Do memory switch to slot1/bank11
			zsim.ports.write(0x243B, 0x50 + 1);
			zsim.ports.write(0x253B, 11);
			// Check bytes
			value = zsim.memory.read8(0x0000);
			assert.equal(100, value);
			value = zsim.memory.read8(0x0001);
			assert.equal(101, value);
			value = zsim.memory.read8(0x3FFE);
			assert.equal(102, value);
			value = zsim.memory.read8(0x3FFF);
			assert.equal(103, value);
		});

	});

	suite('COLECOVISION', () => {

		setup(() => {
			WorkspacePaths.setExtensionPath('.');
			const cfg: any = {
				remoteType: 'zsim',
				zsim: {
					memoryModel: "COLECOVISION"
				},
				history: {
					reverseDebugInstructionCount: 0,
					spotCount: 0,
					codeCoverageEnabled: false
				}
			};
			const launch = Settings.Init(cfg);
			Z80RegistersClass.createRegisters(launch);
			zsim = new ZSimRemote(launch) as any;
			zsimAny = zsim as any;
			zsimAny.configureMachine(Settings.launch.zsim);

		});
		test('Check Memory Model', () => {
			assert.ok(zsim.memoryModel instanceof MemoryModelColecoVision);
		});
	});
});

