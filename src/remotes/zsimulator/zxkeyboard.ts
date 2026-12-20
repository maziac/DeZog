import {Z80Ports} from "./z80ports";


/** ZX81 keyboard simulation.
 */
export class ZxKeyboard {

	// The keyboard values, each low bit is an activated key.
	protected keyboardMatrix = new Uint8Array([0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);


	/** Constructor.
	 */
	constructor(ports: Z80Ports) {
		// Register the keyboard ports
		ports.registerGenericInPortFunction((port: number) => this.readPort(port));
	}


	/** Returns the value of the read port.
	 * @param port The port to read.
	 */
	protected readPort(port: number): number {
		// Every even port address will do.
		if (port & 0x01)
			return undefined as any;
		// Even port address: In the high byte of the port, every low
		// bit activates another part of the keyboard.
		const value = this.readMatrix((port >> 8) ^ 0xFF);	// Invert: HIGH = active

		// Note: The other bits:
		// Bit 5: Not used
		// Bit 6: Display refresh rate (0=60Hz, 1=50Hz)
		// Bit 7: Cassette input (0=normal, 1=pulse)
		return (value & 0b0001_1111) | 0b0100_0000;
	}


	/** Reads the keyboard matrix for the selected rows.
	 * Rows (high byte of the port address):
	 * 0: SHIFT, Z, X, C, V
	 * 1: A, S, D, F, G
	 * 2: Q, W, E, R, T
	 * 3: 1, 2, 3, 4, 5
	 * 4: 0, 9, 8, 7, 6
	 * 5: P, O, I, U, Y
	 * 6: ENTER, L, K, J, H
	 * 7: SPACE, . (SYM), M, N, B
	 * The keyboard matrix has no diodes at the keys. I.e. a pressed key
	 * connects its row and column. A selected (low) row pulls down the
	 * columns of its pressed keys, these columns pull down the (unselected)
	 * rows of their pressed keys, and so on.
	 * This results in "ghosting": if 3 keys at 3 corners of a rectangle
	 * in the matrix are pressed, the key at the 4th corner appears pressed, too.
	 * E.g. SHIFT + Z + SPACE also shows ". (SYM)" as pressed.
	 * @param selectedRows The selected rows, each bit (active high) is one row.
	 * @returns The 5 column bits (active low, i.e. 0 = pressed), bits 5-7 are 1.
	 */
	protected readMatrix(selectedRows: number): number {
		let rows = selectedRows & 0xFF;
		let columns = 0;	// Pulled down columns, active high
		let prevRows;
		do {
			prevRows = rows;
			// Columns pulled down by the connected rows
			for (let row = 0; row < 8; row++) {
				if (rows & (1 << row))
					columns |= ~this.keyboardMatrix[row] & 0b1_1111;
			}
			// Rows pulled down by the columns
			for (let row = 0; row < 8; row++) {
				if (~this.keyboardMatrix[row] & columns)
					rows |= 1 << row;
			}
		} while (rows !== prevRows);
		return ~columns & 0xFF;
	}


	/** Sets a key in the keyboard matrix.
	 * @param row The row of the key.
	 * @param bit The bit that correspondents to the column, active high.
	 * @param pressed True, if the key is pressed.
	 */
	public setKey(row: number, bit: number, pressed: boolean) {
		const oldValue = this.keyboardMatrix[row];
		this.keyboardMatrix[row] = pressed ? (oldValue & ~bit) : (oldValue | bit);
	}
}
