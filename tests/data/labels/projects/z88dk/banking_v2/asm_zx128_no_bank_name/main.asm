; Like asm_zx128, but the section 'extra' has a 24 bit ORG and no bank (BANK_n
; or PAGE_n) in its name. The map file does not tell if $04 is a 16k bank or an
; 8k page. So DeZog shows a warning and ignores the bank, i.e. breakpoints and
; stepping do not work in _far.
SECTION CODE            ; No bank, 16 bit ORG: default mapping
org $8000
SECTION code_user

SECTION BANK_3_CODE     ; Bank in the name: works
org $C000
SECTION fn_code

SECTION extra           ; 24 bit ORG, no bank in the name: warning
org $04C000
SECTION far_code

SECTION code_user
PUBLIC _main
_main:
	; Page each bank in at $C000 (port $7FFD, ROM 1) and call its function
	ld bc,$7FFD
	ld a,$10+3
	out (c),a
	call _bank3_fn
	ld a,$10+4
	out (c),a
	call _far
	ld a,$10+0
	out (c),a
	ret

SECTION fn_code
PUBLIC _bank3_fn
_bank3_fn:
	nop
	ret

SECTION far_code
PUBLIC _far
_far:
	nop
	ret

; Start address and stack of the image, read by appmake from the map file
PUBLIC __crt_org_code, __register_sp
defc __crt_org_code = $8000
defc __register_sp = $7FF0
