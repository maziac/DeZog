import {Z80Ports} from "./z80ports";


/** ZX Interface 2 joysticks simulation.
 * The real Interface 2 is not connected to the keyboard matrix. Its joystick
 * IC (MT62001) drives D0-D4 on the data bus itself. Therefore the joysticks
 * cause no ghosting with the keyboard keys.
 * The joysticks are read with an IN where A0 is low and exactly one of A11
 * and A12 is low:
 * - Joystick 1: A12 low, e.g. port 0xEFFE, bits xxxLRDUF (like keys 6-0).
 * - Joystick 2: A11 low, e.g. port 0xF7FE, bits xxxFUDRL (like keys 1-5).
 * If both, A11 and A12, are low no joystick is read.
 * The keyboard can still pull the bits low, i.e. the values are ANDed
 * (port in mode 'AND').
 * See:
 * http://www.fruitcake.plus.com/Sinclair/Interface2/Interface/Interface2_Circuitry.htm
 * https://k1.spdns.de/Vintage/Sinclair/82/Peripherals/IF2%20Cartridge%20Interfaces/Sinclair%20Interface%202/Tech%20Specs/
 */
export class ZxInterface2Joysticks {

	// The joystick values, each low bit is an activated direction/fire button.
	// Index 0: Joystick 1, index 1: Joystick 2.
	protected joysticks = new Uint8Array([0xFF, 0xFF]);


	/** Constructor.
	 */
	constructor(ports: Z80Ports) {
		// Register the joystick ports
		ports.registerGenericInPortFunction((port: number) => this.readPort(port));
	}


	/** Returns the value of the read port.
	 * @param port The port to read.
	 * @returns The joystick value (D0-D4, D5-D7 are 1) or undefined
	 * if the port is not decoded by the Interface 2.
	 */
	protected readPort(port: number): number | undefined {
		if (port & 0x01)
			return undefined;	// A0 high
		const a11Low = (port & 0x0800) === 0;
		const a12Low = (port & 0x1000) === 0;
		if (a12Low && !a11Low)
			return this.joysticks[0] | 0b1110_0000;
		if (a11Low && !a12Low)
			return this.joysticks[1] | 0b1110_0000;
		return undefined;
	}


	/** Sets a direction/fire button of a joystick.
	 * @param joystick 1 or 2.
	 * @param bit The bit of the direction/fire button, active high.
	 * Joystick 1: xxxLRDUF, joystick 2: xxxFUDRL.
	 * @param pressed True, if the button is pressed.
	 */
	public setButton(joystick: number, bit: number, pressed: boolean) {
		const index = joystick - 1;
		const oldValue = this.joysticks[index];
		this.joysticks[index] = pressed ? (oldValue & ~bit) : (oldValue | bit);
	}
}
