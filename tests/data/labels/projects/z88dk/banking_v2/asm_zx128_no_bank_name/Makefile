# Variations can be tested from the command line, e.g.:
#   make ASMFLAGS="-b -m -l -DFOO"
ASM      ?= z88dk-z80asm
ASMFLAGS ?= -b -m -l
APPMAKE  ?= z88dk-appmake

all: main.sna

# 128K snapshot.
# appmake takes the banks from the section names (BANK_n), so it cannot place
# the section 'extra'. It gets a copy of the output (image.map, image*.bin) in
# which 'extra' ($04xxxx) is renamed to BANK_4.
# DeZog uses the original main.map.
# Note: main.map is tracked, i.e. it may exist without the .bin files. So it
# is not used as a prerequisite.
main.sna: main.asm
	$(ASM) $(ASMFLAGS) main.asm
	sed -e 's/, extra,/, BANK_4,/' -e 's/^__extra_/__BANK_4_/' main.map > image.map
	for f in main*.bin; do cp $$f image$${f#main}; done
	mv image_extra.bin image_BANK_4.bin
	$(APPMAKE) +zx --sna -b image -c image -o main.sna

# Removes the build products (the .lis and .map files are tracked)
clean:
	rm -f *.o *.bin main.sna image.map

.PHONY: all clean
