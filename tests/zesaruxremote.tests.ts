import * as assert from 'assert';
import {AddressInfo, createServer, Server, Socket} from 'net';
import {Labels} from '../src/labels/labels';
import {CpuHistoryClass} from '../src/remotes/cpuhistory';
import {MemoryModelUnknown} from '../src/remotes/MemoryModel/genericmemorymodels';
import {MemoryModelZxNext} from '../src/remotes/MemoryModel/zxnextmemorymodels';
import {MemoryModelZx128k, MemoryModelZx48k} from '../src/remotes/MemoryModel/zxspectrummemorymodels';
import {Remote} from '../src/remotes/remotebase';
import {RemoteFactory} from '../src/remotes/remotefactory';
import {Z80RegistersClass} from '../src/remotes/z80registers';
import {zSocket} from '../src/remotes/zesarux/zesaruxsocket';
import {Settings} from '../src/settings/settings';


/** A minimal ZEsarUX: a TCP server that speaks ZRCP.
 * Answers with the format of the real ZEsarUX: the text followed by a
 * newline and the prompt.
 */
class FakeZesarux {
	// All received commands in the right order. A blank (break) is stored as ''.
	public commands: string[] = [];

	// The emulated state.
	public regs = {PC: 0x8000, SP: 0x9000, AF: 0, BC: 0, HL: 0};
	public mmu = '80010005000200000004000500000001';
	public memory = new Uint8Array(0x10000);

	// Overrides the default responses. Key is the complete command or its first word.
	public responses = new Map<string, string>();

	// Called when a 'run' or 'cpu-step(-over)' starts. E.g. to change the registers.
	public onRun?: () => void;
	public onStep?: () => void;

	// True while a 'run' is executed.
	public running = false;

	protected server: Server;
	protected socket?: Socket;
	protected received = '';
	protected waiting: Array<{condition: () => boolean, resolve: () => void}> = [];


	/** Starts the server.
	 * @returns The used port.
	 */
	public async start(): Promise<number> {
		this.server = createServer(socket => {
			this.socket = socket;
			socket.setNoDelay(true);
			socket.on('error', () => {});
			socket.on('data', data => this.dataReceived(data.toString()));
			socket.write('Welcome to ZEsarUX remote command protocol (ZRCP)\nWrite help for available commands\n\ncommand> ');
		});
		await new Promise<void>(resolve => this.server.listen(0, '127.0.0.1', resolve));
		return (this.server.address() as AddressInfo).port;
	}


	/** Stops the server. */
	public async stop(): Promise<void> {
		this.socket?.destroy();
		await new Promise<void>(resolve => this.server.close(() => resolve()));
	}


	/** Waits until the condition is true. Is checked after each received data. */
	public async waitFor(condition: () => boolean): Promise<void> {
		if (condition())
			return;
		await new Promise<void>(resolve => this.waiting.push({condition, resolve}));
	}


	/** Ends the current 'run' because of a breakpoint.
	 * @param text E.g. "PC=8000H"
	 */
	public fireBreakpoint(text: string) {
		assert.ok(this.running, "Not running");
		this.endRun('Breakpoint fired: ' + text + '\n');
	}


	/** Returns the commands that start with the given text. */
	public getCommands(start: string): string[] {
		return this.commands.filter(cmd => cmd.startsWith(start));
	}


	protected endRun(text: string) {
		this.running = false;
		this.reply(text + '  8000 NOP');
	}


	protected reply(text: string) {
		this.socket!.write(text + '\ncommand@cpu-step> ');
	}


	protected dataReceived(data: string) {
		if (this.running) {
			// Any data stops a 'run'. The data itself is discarded.
			this.commands.push(data.trim());
			this.endRun('');
		}
		else {
			this.received += data;
			let k;
			while ((k = this.received.indexOf('\n')) >= 0) {
				const cmd = this.received.substring(0, k);
				this.received = this.received.substring(k + 1);
				this.commands.push(cmd);
				this.execute(cmd);
			}
		}
		// Check waiting conditions
		const fulfilled = this.waiting.filter(w => w.condition());
		this.waiting = this.waiting.filter(w => !fulfilled.includes(w));
		fulfilled.forEach(w => w.resolve());
	}


	protected execute(cmd: string) {
		const [name, ...args] = cmd.split(' ');
		const response = this.responses.get(cmd) ?? this.responses.get(name);
		if (response !== undefined) {
			this.reply(response);
			return;
		}
		switch (name) {
			case 'run':
				this.running = true;
				this.socket!.write('Running until a breakpoint, key press or data sent, menu opening or other event\n');
				this.onRun?.();
				break;
			case 'cpu-step':
			case 'cpu-step-over':
				this.onStep?.();
				this.reply('  8000 NOP');
				break;
			case 'quit':
				this.socket!.end();
				break;
			case 'get-version':
				this.reply('12.1');
				break;
			case 'get-current-machine':
				this.reply('Spectrum 48k');
				break;
			case 'get-registers':
				this.reply(this.getRegisters());
				break;
			case 'disassemble':
				this.reply('  8000 NOP');
				break;
			case 'cpu-history':
				this.reply((args[0] === 'get') ? 'ERROR. Index out of range' : '');
				break;
			case 'read-memory': {
				const addr = parseInt(args[0]);
				const data = this.memory.subarray(addr, addr + parseInt(args[1]));
				this.reply(Buffer.from(data).toString('hex').toUpperCase());
				break;
			}
			case 'write-memory-raw':
				this.memory.set(Buffer.from(args[1], 'hex'), parseInt(args[0]));
				this.reply('');
				break;
			default:
				this.reply('');
				break;
		}
	}


	protected getRegisters(): string {
		const hex = (value: number) => value.toString(16).padStart(4, '0');
		const {PC, SP, AF, BC, HL} = this.regs;
		return `PC=${hex(PC)} SP=${hex(SP)} AF=${hex(AF)} BC=${hex(BC)} HL=${hex(HL)} DE=5cdc IX=ff3c IY=5c3a AF'=0044 BC'=0000 HL'=2758 DE'=369b I=3f R=00  F=-Z-H-P-- F'=-Z---P-- MEMPTR=0000 IM1 IFF-- VPS: 0 MMU=${this.mmu}`;
	}
}


suite('ZesaruxRemote', () => {

	let zesarux: FakeZesarux;
	let remote: any;
	let warnings: string[];

	// The 48k long address for the RAM (bank 1).
	const RAM_BANK = 2 << 16;


	setup(async () => {
		zesarux = new FakeZesarux();
		const port = await zesarux.start();
		const cfg: any = {
			remoteType: 'zrcp',
			zrcp: {hostname: '127.0.0.1', port, loadDelay: 0},
			history: {reverseDebugInstructionCount: 0, spotCount: 0, codeCoverageEnabled: false}
		};
		const launch = Settings.Init(cfg);
		Settings.launch = launch;
		Z80RegistersClass.createRegisters(launch);
		Labels.readListFiles(cfg, new MemoryModelUnknown());	// To reset the labels
		RemoteFactory.createRemote(launch);
		remote = Remote;
		remote.topOfStack = 0x9010;
		warnings = [];
		remote.on('warning', msg => warnings.push(msg));
	});


	teardown(async () => {
		// Remote might have been disposed already
		zSocket?.removeAllListeners();
		zSocket?.on('error', () => {});
		zSocket?.destroy();
		await zesarux.stop();
		Remote?.dispose();
		CpuHistoryClass.removeCpuHistory();
	});


	/** Connects to the fake ZEsarUX and waits until everything is initialized. */
	async function connect(): Promise<void> {
		await new Promise<void>((resolve, reject) => {
			remote.once('initialized', resolve);
			remote.once('error', reject);
			remote.init();
		});
		await remote.getRegistersFromEmulator();
		zesarux.commands.length = 0;
	}


	/** Lets the next 'run' stop with a breakpoint at the given address. */
	function breakOnRun(pc: number, text = 'PC=8000H') {
		zesarux.onRun = () => {
			zesarux.regs.PC = pc;
			zesarux.fireBreakpoint(text);
		};
	}


	suite('connect', () => {
		test('initialization commands', async () => {
			const initialized = new Promise<void>(resolve => remote.once('initialized', resolve));
			await remote.init();
			await initialized;
			assert.ok(zesarux.commands.includes('hard-reset-cpu'));
			assert.ok(zesarux.commands.includes('enter-cpu-step'));
			assert.ok(zesarux.commands.includes('clear-membreakpoints'));
			assert.equal(zesarux.getCommands('disable-breakpoint ').length, 100);
			assert.deepEqual(warnings, []);
		});

		test('48k', async () => {
			await connect();
			assert.ok(remote.memoryModel instanceof MemoryModelZx48k);
			assert.equal(remote.getPCLong(), RAM_BANK + 0x8000);
		});

		test('128k', async () => {
			zesarux.responses.set('get-current-machine', 'Spectrum 128k');
			await connect();
			assert.ok(remote.memoryModel instanceof MemoryModelZx128k);
			assert.deepEqual(remote.getSlots(), [9, 5, 2, 0]);
		});

		test('ZX Next', async () => {
			zesarux.responses.set('get-current-machine', 'ZX Spectrum Next');
			zesarux.mmu = '80028003000a000b0004000500000001';
			await connect();
			assert.ok(remote.memoryModel instanceof MemoryModelZxNext);
			assert.deepEqual(remote.getSlots(), [0xFF, 0xFF, 10, 11, 4, 5, 0, 1]);
		});

		test('version too low', async () => {
			zesarux.responses.set('get-version', '10.2');
			await assert.rejects(connect(), /Need at least version 10\.3/);
		});

		test('disconnect', async () => {
			await connect();
			await remote.disconnect();
			assert.ok(zesarux.commands.includes('clear-membreakpoints'));
			assert.ok(zesarux.commands.includes('disable-breakpoints'));
			assert.ok(zesarux.commands.includes('exit-cpu-step'));
		});
	});


	suite('continue', () => {
		test('break reason', async () => {
			await connect();
			breakOnRun(0x8010, 'PC=8010H');
			const reason = await remote.continue();
			assert.equal(reason, 'Breakpoint fired: PC=8010H');
			assert.equal(remote.getPC(), 0x8010);
		});

		test('break reason is the unchanged ZEsarUX text', async () => {
			await connect();
			breakOnRun(0x8010, 'PC=8010H AND (PEEKW(HL)=1 OR peek(PEEKW(DE)+1)=2)');
			const reason = await remote.continue();
			assert.equal(reason, 'Breakpoint fired: PC=8010H AND (PEEKW(HL)=1 OR peek(PEEKW(DE)+1)=2)');
		});

		test('several times', async () => {
			await connect();
			for (let pc = 0x8010; pc < 0x8015; pc++) {
				breakOnRun(pc);
				await remote.continue();
				assert.equal(remote.getPC(), pc);
			}
			assert.equal(zesarux.getCommands('run').length, 5);
		});

		test('pause', async () => {
			await connect();
			const promise = remote.continue();
			await zesarux.waitFor(() => zesarux.running);
			await remote.pause();
			assert.equal(await promise, undefined);
			assert.deepEqual(zesarux.commands.slice(0, 2), ['run', '']);
		});

		test('set breakpoint while running', async () => {
			await connect();
			const promise = remote.continue();
			await zesarux.waitFor(() => zesarux.running);
			const bp = {bpId: 0, lineNr: 0, longAddress: RAM_BANK + 0x8020, condition: ''};
			await remote.setBreakpoint(bp);
			// 'run' is interrupted and restarted
			await zesarux.waitFor(() => zesarux.running);
			assert.deepEqual(zesarux.commands.slice(0, 2), ['run', '']);
			assert.equal(zesarux.commands[zesarux.commands.length - 1], 'run');
			assert.equal(zesarux.getCommands('set-breakpoint ').length, 1);
			// Now hit it
			zesarux.regs.PC = 0x8020;
			zesarux.fireBreakpoint('PC=8020H');
			assert.equal(await promise, 'Breakpoint fired: PC=8020H');
		});

		test('code coverage', async () => {
			Settings.launch.history.codeCoverageEnabled = true;
			await connect();
			zesarux.responses.set('cpu-code-coverage get', '8000 8001 ');
			const coverage: number[][] = [];
			remote.on('coverage', addrs => coverage.push([...addrs]));
			breakOnRun(0x8010);
			await remote.continue();
			assert.deepEqual(coverage, [[RAM_BANK + 0x8000, RAM_BANK + 0x8001]]);
		});
	});


	suite('assertion', () => {
		/** Sets one assertion at 0x8010, continues and stops there. */
		async function runToAssertion(condition: string): Promise<string> {
			await connect();
			remote.assertionBreakpoints = [{longAddress: RAM_BANK + 0x8010, condition, log: undefined}];
			await remote.enableAssertionBreakpoints(true);
			breakOnRun(0x8010, 'PC=8010H');
			return remote.continue();
		}

		test('failed', async () => {
			zesarux.regs.AF = 0x0500;
			const reason = await runToAssertion('!(A < 5)');
			assert.equal(reason, 'Assertion failed: 5 < 5');
			assert.deepEqual(zesarux.getCommands('set-breakpoint '), ['set-breakpoint 1 PC=08010h and (NOT(A < 5))']);
		});

		test('not failed (other breakpoint at same address)', async () => {
			zesarux.regs.AF = 0x0400;
			const reason = await runToAssertion('!(A < 5)');
			assert.equal(reason, 'Breakpoint fired: PC=8010H');
		});

		test('disable', async () => {
			await runToAssertion('!(A < 5)');
			await remote.enableAssertionBreakpoints(false);
			assert.deepEqual(zesarux.getCommands('disable-breakpoint '), ['disable-breakpoint 1']);
		});

		test('b@(...) failed', async () => {
			zesarux.regs.HL = 0x9000;
			zesarux.memory[0x9000] = 7;
			const reason = await runToAssertion('!(b@(HL) == 1)');
			assert.ok(reason.startsWith('Assertion failed: '), reason);
			assert.deepEqual(zesarux.getCommands('set-breakpoint '), ['set-breakpoint 1 PC=08010h and (NOT(PEEK(HL) = 1))']);
		});

		test('b@(...) not failed (other breakpoint at same address)', async () => {
			zesarux.regs.HL = 0x9000;
			zesarux.memory[0x9000] = 1;
			const reason = await runToAssertion('!(b@(HL) == 1)');
			assert.equal(reason, 'Breakpoint fired: PC=8010H');
		});

		test('w@(...) wraps around at 0xFFFF', async () => {
			zesarux.regs.HL = 0xFFFF;
			zesarux.memory[0xFFFF] = 0x34;
			zesarux.memory[0x0000] = 0x12;
			const reason = await runToAssertion('!(w@(HL) == 1234h)');
			assert.equal(reason, 'Breakpoint fired: PC=8010H');
		});
	});


	suite('step', () => {
		test('stepInto', async () => {
			await connect();
			zesarux.onStep = () => zesarux.regs.PC = 0x8001;
			assert.equal(await remote.stepInto(), undefined);
			assert.equal(remote.getPC(), 0x8001);
			assert.equal(zesarux.commands[0], 'cpu-step');
		});

		test('stepOver, normal instruction', async () => {
			await connect();
			zesarux.onStep = () => zesarux.regs.PC = 0x8001;
			assert.equal(await remote.stepOver(), undefined);
			assert.equal(remote.getPC(), 0x8001);
			assert.ok(zesarux.commands.includes('cpu-step'));
			assert.ok(!zesarux.commands.includes('run'));
		});

		test('stepOver, LDIR', async () => {
			await connect();
			zesarux.responses.set('disassemble', '  8000 LDIR');
			await remote.stepOver();
			assert.ok(zesarux.commands.includes('cpu-step-over'));
		});

		test('stepOver, CALL', async () => {
			await connect();
			zesarux.responses.set('disassemble', '  8000 CALL 9000');
			breakOnRun(0x8003, 'SP>=36864');
			assert.equal(await remote.stepOver(), undefined);
			assert.equal(remote.getPC(), 0x8003);
			assert.ok(zesarux.commands.includes('set-breakpoint 100 SP>=36864'));
			assert.ok(zesarux.commands.includes('disable-breakpoint 100'));
		});

		test('stepOver, CALL interrupted by breakpoint', async () => {
			await connect();
			zesarux.responses.set('disassemble', '  8000 CALL 9000');
			zesarux.onRun = () => {
				zesarux.regs.PC = 0x9000;
				zesarux.regs.SP = 0x8FFE;	// Inside the subroutine
				zesarux.fireBreakpoint('PC=9000H');
			};
			assert.equal(await remote.stepOver(), 'Breakpoint fired: PC=9000H');
			assert.ok(zesarux.commands.includes('disable-breakpoint 100'));
		});

		test('stepOut', async () => {
			await connect();
			// One pushed value, then the return address
			zesarux.responses.set('extended-stack', 'FFFFH push\n8123H call\n');
			zesarux.memory.set([0x23, 0x81], 0x9002);
			zesarux.onRun = () => {
				zesarux.regs.PC = 0x8123;
				zesarux.regs.SP = 0x9004;
				zesarux.fireBreakpoint('PC=PEEKW(SP-2) AND SP>=36868');
			};
			assert.equal(await remote.stepOut(), undefined);
			assert.equal(remote.getPC(), 0x8123);
			assert.ok(zesarux.commands.includes('set-breakpoint 100 PC=PEEKW(SP-2) AND SP>=36868'));
			assert.ok(zesarux.commands.includes('disable-breakpoint 100'));
		});

		test('stepOut, no caller', async () => {
			await connect();
			zesarux.responses.set('extended-stack', 'FFFFH push\n');
			assert.equal(await remote.stepOut(), 'Could not step out: no caller found.');
			assert.ok(!zesarux.commands.includes('run'));
		});
	});


	suite('breakpoints', () => {
		function createBp(longAddress: number, condition = '', hitCountCondition?: string): any {
			return {bpId: 0, lineNr: 0, longAddress, condition, hitCountCondition};
		}

		test('set and remove', async () => {
			await connect();
			const bp = createBp(RAM_BANK + 0x8000);
			assert.equal(await remote.setBreakpoint(bp), 1);
			assert.deepEqual(zesarux.commands, ['set-breakpointaction 1', 'set-breakpoint 1 PC=08000h', 'enable-breakpoint 1']);
			assert.equal(remote.getBreakpointsArray().length, 1);

			await remote.removeBreakpoint(bp);
			assert.equal(zesarux.commands[3], 'disable-breakpoint 1');
			assert.equal(remote.getBreakpointsArray().length, 0);

			// ID is used again
			assert.equal(await remote.setBreakpoint(createBp(RAM_BANK + 0x8001)), 1);
			assert.equal(await remote.setBreakpoint(createBp(RAM_BANK + 0x8002)), 2);
		});

		test('no free ID', async () => {
			await connect();
			for (let i = 1; i <= 99; i++)
				assert.equal(await remote.setBreakpoint(createBp(RAM_BANK + 0x8000 + i)), i);
			const bp = createBp(RAM_BANK + 0x9000);
			assert.equal(await remote.setBreakpoint(bp), 0);
			assert.equal(bp.longAddress, -1);
		});

		test('condition with memory access', async () => {
			await connect();
			await remote.setBreakpoint(createBp(RAM_BANK + 0x8000, 'A == 5 && b@(HL) != 0x1F'));
			assert.equal(zesarux.commands[1], 'set-breakpoint 1 PC=08000h and (A = 5  AND  PEEK(HL) <> 1FH)');
		});

		test('banks, 128k', async () => {
			zesarux.responses.set('get-current-machine', 'Spectrum 128k');
			await connect();
			await remote.setBreakpoint(createBp((4 << 16) + 0xC000));	// Bank 3
			await remote.setBreakpoint(createBp((10 << 16) + 0x0100));	// ROM 1
			await remote.setBreakpoint(createBp((3 << 16) + 0x8000));	// Fixed bank 2
			assert.deepEqual(zesarux.getCommands('set-breakpoint '), [
				'set-breakpoint 1 PC=0C000h and RAM=3',
				'set-breakpoint 2 PC=00100h and ROM=1',
				'set-breakpoint 3 PC=08000h'
			]);
		});

		test('banks, ZX Next', async () => {
			zesarux.responses.set('get-current-machine', 'ZX Spectrum Next');
			await connect();
			await remote.setBreakpoint(createBp((21 << 16) + 0xC000));	// Bank 20
			await remote.setBreakpoint(createBp((256 << 16) + 0x0100));	// ROM
			assert.deepEqual(zesarux.getCommands('set-breakpoint '), [
				'set-breakpoint 1 PC=0C000h and SEG6=20',
				'set-breakpoint 2 PC=00100h and SEG0>=32768'
			]);
		});

		test('hit count', async () => {
			await connect();
			await remote.setBreakpoint(createBp(RAM_BANK + 0x8000, '', '== 5'));
			assert.ok(zesarux.commands.includes('set-breakpointpasscount 1 5'));

			// Everything else than '==' is not supported
			const bp = createBp(RAM_BANK + 0x8000, '', '>= 5');
			assert.equal(await remote.setBreakpoint(bp), 0);
			assert.equal(bp.longAddress, -1);
			assert.equal(warnings.length, 1);
		});

		test('hit count, not supported by version', async () => {
			zesarux.responses.set('get-version', '10.3');
			await connect();
			assert.equal(await remote.setBreakpoint(createBp(RAM_BANK + 0x8000, '', '== 5')), 0);
			assert.equal(warnings.length, 1);
		});

		test('logpoint is not supported', async () => {
			await connect();
			const bp = {...createBp(RAM_BANK + 0x8000), log: 'text'};
			assert.equal(await remote.setBreakpoint(bp), 0);
			assert.equal(warnings.length, 1);
		});

		test('watchpoint', async () => {
			await connect();
			const wp = {longOr64kAddress: RAM_BANK + 0x8000, size: 2, access: 'rw', condition: ''};
			await remote.setWatchpoint(wp);
			await remote.removeWatchpoint(wp);
			await remote.setWatchpoint({...wp, access: 'r'});
			await remote.setWatchpoint({...wp, access: 'w'});
			assert.deepEqual(zesarux.commands, [
				'set-membreakpoint 8000h 3 2',
				'set-membreakpoint 8000h 0 2',
				'set-membreakpoint 8000h 1 2',
				'set-membreakpoint 8000h 2 2'
			]);
			await assert.rejects(remote.setWatchpoint({...wp, condition: 'A == 1'}));
		});
	});


	suite('memory and registers', () => {
		test('read and write memory', async () => {
			await connect();
			await remote.writeMemoryDump(0x8000, new Uint8Array([1, 2, 0xFF]));
			assert.deepEqual(zesarux.commands, ['write-memory-raw 32768 0102FF']);
			const data = await remote.readMemoryDump(0x8000, 4);
			assert.deepEqual([...data], [1, 2, 0xFF, 0]);
		});

		test('parallel reads', async () => {
			await connect();
			for (let i = 0; i < 20; i++)
				zesarux.memory[0x8000 + i] = i;
			const reads = Array.from({length: 20}, (_, i) => remote.readMemoryDump(0x8000 + i, 1));
			const result = await Promise.all(reads);
			assert.deepEqual(result.map(data => data[0]), Array.from({length: 20}, (_, i) => i));
		});

		test('setRegisterValue', async () => {
			await connect();
			await remote.setRegisterValue('BC', 0x1234);
			assert.deepEqual(zesarux.commands, ['set-register BC=4660', 'get-registers']);
		});
	});


	suite('convertCondition', () => {
		function convert(condition?: string): string {
			return remote.convertCondition(condition);
		}

		function setLabel(name: string, value: number) {
			(Labels as any).numberForLabel.set(name, value);
		}

		test('no condition', () => {
			assert.equal(convert(undefined), '');
			assert.equal(convert(''), '');
			assert.equal(convert('!(false)'), '');
		});

		test('operators', () => {
			assert.equal(convert('A == 1'), 'A = 1');
			assert.equal(convert('A != 1'), 'A <> 1');
			assert.equal(convert('A==1&&B==2'), 'A=1 AND B=2');
			assert.equal(convert('A==1||B==2'), 'A=1 OR B=2');
			assert.equal(convert('!(A==1)'), 'NOT(A=1)');
		});

		test('numbers', () => {
			assert.equal(convert('HL == 0x12bf'), 'HL = 12bfH');
		});

		test('labels', () => {
			setLabel('main.loop', 0x018010);
			assert.equal(convert('HL == main.loop'), 'HL = 32784');
			assert.equal(convert('HL == unknown'), 'HL = unknown');
		});

		test('ZEsarUX syntax is not changed', () => {
			assert.equal(convert('peek(HL)=5 AND A<>1'), 'peek(HL)=5 AND A<>1');
		});

		test('b@(...) and w@(...)', () => {
			assert.equal(convert('b@(HL) == 1'), 'PEEK(HL) = 1');
			assert.equal(convert('w@(HL+2) != 0x1234'), 'PEEKW(HL+2) <> 1234H');
			assert.equal(convert('b@(w@(HL)+1)==1'), 'PEEK(PEEKW(HL)+1)=1');
			assert.equal(convert('!(b@(HL)==1)'), 'NOT(PEEK(HL)=1)');
		});

		test('b@(...) and w@(...) with labels', () => {
			setLabel('my_label', 0x8010);
			setLabel('w', 0x1000);
			setLabel('b', 0x2000);
			setLabel('PEEK', 0x3000);
			setLabel('PEEKW', 0x4000);
			assert.equal(convert('b@(my_label+A) == 50'), 'PEEK(32784+A) = 50');
			assert.equal(convert('w@(my_label) == w'), 'PEEKW(32784) = 4096');
		});
	});
});
