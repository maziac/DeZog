import * as assert from 'assert';
import {Z80Ports} from '../src/remotes/zsimulator/z80ports';
import {ZxInterface2Joysticks} from '../src/remotes/zsimulator/zxinterface2joysticks';
import {ZxKeyboard} from '../src/remotes/zsimulator/zxkeyboard';


suite('ZxInterface2Joysticks', () => {
	let ports: Z80Ports;
	let if2: ZxInterface2Joysticks;

	const JOY1 = 0xEFFE;	// A12 low
	const JOY2 = 0xF7FE;	// A11 low
	const FIRE1 = 0b00001;	// Joystick 1: xxxLRDUF
	const LEFT1 = 0b10000;
	const LEFT2 = 0b00001;	// Joystick 2: xxxFUDRL
	const FIRE2 = 0b10000;

	// Returns the 5 joystick bits of a port read.
	function read(port: number): number {
		return ports.read(port) & 0b1_1111;
	}

	setup(() => {
		ports = new Z80Ports('AND', 0xFF);
		if2 = new ZxInterface2Joysticks(ports);
	});


	suite('without keyboard', () => {

		test('Nothing pressed', () => {
			assert.equal(ports.read(JOY1), 0xFF);
			assert.equal(ports.read(JOY2), 0xFF);
		});

		test('Joystick 1 on port 0xEFFE', () => {
			if2.setButton(1, FIRE1 | LEFT1, true);
			assert.equal(ports.read(JOY1), 0b1110_1110);
			assert.equal(read(JOY2), 0b1_1111);
			if2.setButton(1, FIRE1, false);
			assert.equal(read(JOY1), 0b0_1111);
		});

		test('Joystick 2 on port 0xF7FE', () => {
			if2.setButton(2, LEFT2 | FIRE2, true);
			assert.equal(read(JOY2), 0b0_1110);
			assert.equal(read(JOY1), 0b1_1111);
		});

		test('Any port with exactly one of A11, A12 low', () => {
			if2.setButton(1, FIRE1, true);
			if2.setButton(2, FIRE2, true);
			assert.equal(read(0xE8FE), 0b1_1110);	// A12 low, A11 high
			assert.equal(read(0xF0FE), 0b0_1111);	// A11 low, A12 high
		});

		test('Not read if A11 and A12 are low', () => {
			if2.setButton(1, FIRE1, true);
			if2.setButton(2, FIRE2, true);
			assert.equal(read(0xE7FE), 0b1_1111);
			assert.equal(read(0x00FE), 0b1_1111);
		});

		test('Not read if A11 and A12 are high', () => {
			if2.setButton(1, FIRE1, true);
			if2.setButton(2, FIRE2, true);
			assert.equal(read(0xFEFE), 0b1_1111);
			assert.equal(read(0x7FFE), 0b1_1111);
		});

		test('Not read on odd port', () => {
			if2.setButton(1, FIRE1, true);
			assert.equal(ports.read(0xEFFF), 0xFF);
		});
	});


	suite('with keyboard', () => {
		let kbd: ZxKeyboard;

		setup(() => {
			kbd = new ZxKeyboard(ports);
		});

		test('ANDed with the keyboard', () => {
			if2.setButton(1, FIRE1, true);
			kbd.setKey(4, 0b00010, true);	// Key 9
			assert.equal(read(JOY1), 0b1_1100);
		});

		test('No ghosting with the keyboard', () => {
			// Joystick 1 fire (like key 0) plus keys 9 and 2.
			// If fire were key 0, row 3 (keys 1-5) would show key 1 as ghost.
			if2.setButton(1, FIRE1, true);
			kbd.setKey(4, 0b00010, true);	// Key 9
			kbd.setKey(3, 0b00010, true);	// Key 2
			assert.equal(read(JOY2), 0b1_1101);
		});

		test('Keyboard alone with A11 and A12 low', () => {
			if2.setButton(1, FIRE1, true);
			kbd.setKey(3, 0b00001, true);	// Key 1
			assert.equal(read(0xE7FE), 0b1_1110);
		});
	});
});
