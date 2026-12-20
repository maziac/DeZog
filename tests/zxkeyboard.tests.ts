import * as assert from 'assert';
import {Z80Ports} from '../src/remotes/zsimulator/z80ports';
import {ZxKeyboard} from '../src/remotes/zsimulator/zxkeyboard';


suite('ZxKeyboard', () => {
	let ports: Z80Ports;
	let kbd: ZxKeyboard;

	// Rows and column bits of some keys
	const SHIFT = [0, 0b00001];
	const Z = [0, 0b00010];
	const X = [0, 0b00100];
	const A = [1, 0b00001];
	const Q = [2, 0b00001];
	const SPACE = [7, 0b00001];
	const PERIOD = [7, 0b00010];
	const M = [7, 0b00100];

	// Port addresses for the rows
	const ROW0 = 0xFEFE;
	const ROW1 = 0xFDFE;
	const ROW2 = 0xFBFE;
	const ROW7 = 0x7FFE;

	function press(...keys: number[][]) {
		for (const [row, bit] of keys)
			kbd.setKey(row, bit, true);
	}

	function release(...keys: number[][]) {
		for (const [row, bit] of keys)
			kbd.setKey(row, bit, false);
	}

	// Returns the 5 key bits of a port read.
	function read(port: number): number {
		return ports.read(port) & 0b1_1111;
	}

	setup(() => {
		ports = new Z80Ports('AND', 0xFF);
		kbd = new ZxKeyboard(ports);
	});


	test('No key pressed', () => {
		assert.equal(read(ROW0), 0b1_1111);
		assert.equal(read(0x00FE), 0b1_1111);
		assert.equal(ports.read(ROW0) & 0b1110_0000, 0b0100_0000);
	});

	test('Odd port address is ignored', () => {
		press(Z);
		assert.equal(ports.read(0xFEFF), 0xFF);
	});

	test('Single key', () => {
		press(Z);
		assert.equal(read(ROW0), 0b1_1101);
		assert.equal(read(ROW1), 0b1_1111);
		assert.equal(read(ROW7), 0b1_1111);
		release(Z);
		assert.equal(read(ROW0), 0b1_1111);
	});

	test('Several rows selected', () => {
		press(Z, Q);
		assert.equal(read(ROW0 & ROW2), 0b1_1100);
		assert.equal(read(0x00FE), 0b1_1100);
		assert.equal(read(ROW1), 0b1_1111);
	});

	test('Several keys in one row or column, no ghosting', () => {
		press(SHIFT, Z, X);
		assert.equal(read(ROW0), 0b1_1000);
		assert.equal(read(ROW7), 0b1_1111);

		release(SHIFT, Z, X);
		press(SHIFT, A, Q);	// Same column
		assert.equal(read(ROW0), 0b1_1110);
		assert.equal(read(ROW7), 0b1_1111);
	});

	test('Ghosting: SHIFT + . + Z shows SPACE', () => {
		press(SHIFT, PERIOD, Z);
		// Row 0 (SHIFT, Z): no ghost (row 7 has only "." in column 1)
		assert.equal(read(ROW0), 0b1_1100);
		// Row 7: "." plus ghost SPACE
		assert.equal(read(ROW7), 0b1_1100);
		// Other rows are not affected
		assert.equal(read(ROW1), 0b1_1111);
	});

	test('Ghosting: SHIFT + . + SPACE shows Z', () => {
		press(SHIFT, PERIOD, SPACE);
		assert.equal(read(ROW0), 0b1_1100);
		assert.equal(read(ROW7), 0b1_1100);
	});

	test('Ghosting over several steps', () => {
		// A -> column 0 -> SHIFT -> row 0 -> Z -> column 1 -> . -> row 7 -> M -> column 2
		press(A, SHIFT, Z, PERIOD, M);
		assert.equal(read(ROW1), 0b1_1000);
		assert.equal(read(ROW0), 0b1_1000);
		assert.equal(read(ROW7), 0b1_1000);
		assert.equal(read(ROW2), 0b1_1111);
	});
});
