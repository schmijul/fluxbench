# Local trusted fixture only. Does not fetch or install any dependencies.
SIM ?= icarus
TOPLEVEL_LANG = verilog
VERILOG_SOURCES = $(CURDIR)/iq_half.sv
COCOTB_TOPLEVEL = iq_half
COCOTB_TEST_MODULES = test_iq_half
VECTOR_DIR ?= $(CURDIR)/vectors
export VECTOR_DIR
include $(shell cocotb-config --makefiles)/Makefile.sim
