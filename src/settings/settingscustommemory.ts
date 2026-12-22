/**
 * In JSON config numbers can be decimal or hex strings (NNNNh or 0xNNNN format).
 */
export type HexNumber = number | string;


/**
 * The user can define a custom memory with banks and slots.
 * The slots can have individual sizes.
 * The custom defined memory is used in zsim and in revEng (at least if mame gdbstub
 * cannot return the memory model).
 */
export interface CustomMemoryType {

	// The slots definitions.
	slots: CustomMemorySlot[];

	/**
	 * Optional memory management unit (bank switcher) accessed via single I/O port.
	 * A string that contains js code.
	 * It should evaluate 'portValue' and calculate the bank number from it.
	 * E.g. this could involve masking some bits of 'portValue' and maybe adding
	 * an offset.
	 * E.g. "
	 * if(port == 0x7FFD)
	 * 		slotC000 = portValue & 0x07
	 * "
	 * E.g. 'portValue & 0x07' would mask all other than the last 3 bits
	 * which form the bank number.
	 * This is for sole use in zsim.
	 */
	ioMmu?: string | string[];
}


/**
 * Custom layout of a memory slot.
 */
export interface CustomMemorySlot {
	// The name of the slot. Required in ioMmu to assign a different bank to the slot.
	// Only required for bank switching slots.
	name?: string;

	// Array of two elements: first and last address of the slot (inclusive).
	range: [HexNumber, HexNumber];

	// A list of banks that can be associated with the slot.
	banks: CustomMemoryBank[];

	// If several banks are used, the initial paged in bank can be selected.
	// If empty, the first bank from the list will be used.
	initialBank?: number;
}


/**
 * Custom layout of a bank.
 */
export interface CustomMemoryBank {
	// The name of the bank, can include the index variable.
	// Used in the VARIABLE pane. E.g. "ROM0"
	// E.g. 'BANK3' or 'ROM0'.
	// If not given the default is BANKn e.g. "BANK7".
	name?: string;

	// The name of the bank, can include the index variable.
	// Used in the disassembly. E.g. '3' or 'R0'.
	// If not given the default is n e.g. "3".
	shortName?: string;

	/** Either one number = index number of the bank or
	 * array of two elements: first and last index of the banks (inclusive).
	 */
	index: number | [number, number];

	/** Optional. If specified, set the slot as ROM.
	 * Indicates that memory can't be written by the Z80.
	 */
	rom?: boolean;

	/** Optional. If specified, set the slot as ROM.
	 * Use the file content as (initial) content of the bank.
	 * File content should be in raw format (i.e. `.rom` and `.bin` extensions) or Intel HEX 8-bit format (`.hex` extensions).
	 * If the data is loaded otherwise ("loadObj") it is possible to set this simply to true
	 * to indicate that memory can't be written by the Z80.
	 */
	filePath?: string;

	/** Optional offset of the file content
	 */
	fileOffset?: HexNumber;

	// Optional default byte fill value. If not set; RAM/ROM uses 0, UNUSED uses 0xFF
	defaultFill?: number;

	// The bank size. Normally it is derived from the slot
	// size but can be overridden if necessary.
	// E.g. used for the 16k ROM banks in ZXNext that are
	// divided into 2x 8k slots/areas.
	bankSize?: number;

	// Optional offset into the bank at which the slot starts.
	// Used for banks (ROM or RAM) that span several slots, e.g. the
	// 16k ZXNext ROM bank that spans 2x 8k slots.
	bankOffset?: number;
}
