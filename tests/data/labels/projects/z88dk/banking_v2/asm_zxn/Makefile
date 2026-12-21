# Variations can be tested from the command line, e.g.:
#   make ASMFLAGS="-mz80n -b -m -l -DFOO"
ASM      ?= z88dk-z80asm
ASMFLAGS ?= -mz80n -b -m -l
APPMAKE  ?= z88dk-appmake

all: main.nex

# NEX file. appmake takes the banks from the section names (BANK_n, PAGE_n) and
# the org and the stack from the map file (__crt_org_code, __register_sp).
# Note: main.map is tracked, i.e. it may exist without the .bin files. So it
# is not used as a prerequisite.
main.nex: main.asm
	$(ASM) $(ASMFLAGS) main.asm
	$(APPMAKE) +zxn --nex -b main -c main -o main.nex

# Removes the build products (the .lis and .map files are tracked)
clean:
	rm -f *.o *.bin *.lis main.nex main.map

.PHONY: all clean
