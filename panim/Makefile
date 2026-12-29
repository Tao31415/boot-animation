# ============================================================================
# Linux 0.11 启动动画 —— panim 版（MVP 三面板步进播放器）
# ----------------------------------------------------------------------------
# 数据来自 tools/gen-frames.mjs 烘焙的 src/frames.h（JS 帧表 + buildState 是唯一真源）。
# 不改上游 panim；复用 src/gui 已构建的 raylib 6.2 arm64 dylib，不装额外工具。
#
# 目标:
#   make / make build   编译引擎 + 插件到 bin/ 与 tmp/
#   make gen            重新从 JS 帧表生成 src/frames.h（改帧后必跑）
#   make run            启动交互预览
#   make test           非交互冒烟测试
#   make clean
# ============================================================================

UNAME_S := $(shell uname -s)
ROOT   := $(CURDIR)
REPO   := $(ROOT)/../../..
PANIM  := $(REPO)/opensource/tsoding/panim
PANIM_INC := $(PANIM)/panim

BIN := $(ROOT)/bin
TMP := $(ROOT)/tmp

CC ?= cc

ifeq ($(UNAME_S),Darwin)
  RAYLIB_ROOT := $(ROOT)/../../gui/third_party/raylib
  RL_INC      := $(RAYLIB_ROOT)/include
  RL_LIBDIR   := $(RAYLIB_ROOT)/lib
  RL_LINK     := -L$(RL_LIBDIR) -lraylib -Wl,-rpath,$(RL_LIBDIR)
  RL_SYSLIBS  :=
  PLUG_EXT    := dylib
  PLATFORM_CFLAGS := -include signal.h
else
  VENDOR := $(PANIM)/thirdparty/raylib-5.0_linux_amd64
  RL_INC     := -I$(VENDOR)/include
  RL_LIBDIR  := $(VENDOR)/lib
  RL_LINK    := -L$(RL_LIBDIR) -l:libraylib.so -Wl,-rpath,$(RL_LIBDIR)
  RL_SYSLIBS := -lm -ldl -lpthread
  PLUG_EXT   := so
  PLATFORM_CFLAGS :=
endif

ifeq ($(UNAME_S),Darwin)
  RAYLIB_INC_FLAG := -I$(RL_INC)
else
  RAYLIB_INC_FLAG := $(RL_INC)
endif

# 中文字体在本子项目内（绝对路径注入，避免依赖 cwd）
FONT_MACRO := -DFONT_CJK_PATH='"$(ROOT)/assets/fonts/NotoSansSC-subset.ttf"'

CFLAGS := -Wall -Wextra -Wno-unused-function -Wno-missing-field-initializers -g \
          $(RAYLIB_INC_FLAG) -I$(PANIM_INC) -I$(PANIM) -I$(ROOT)/src \
          $(PLATFORM_CFLAGS) $(FONT_MACRO)
LIBS   := $(RL_LINK) $(RL_SYSLIBS) -lm

ENGINE := $(BIN)/panim
PLUG   := $(TMP)/libbootanim.$(PLUG_EXT)
FRAMES := $(ROOT)/src/frames.h
RENDER_TEST := $(TMP)/render-test
PLUGIN_SOURCES := $(ROOT)/plug.c $(FRAMES) $(ROOT)/src/wrap.h

.PHONY: all build engine plug gen check-gen run test test-render clean help info

all: build

build: engine plug

info:
	@echo "platform : $(UNAME_S)"
	@echo "panim    : $(PANIM)"
	@echo "raylib   : $(RL_INC)  [lib: $(RL_LIBDIR)]"
	@echo "font     : $(ROOT)/assets/fonts/NotoSansSC-subset.ttf"
	@echo "plug ext : $(PLUG_EXT)"

# 改 js/steps/*.js 后重跑：node 把帧表烘焙成 C 数据
gen:
	node $(ROOT)/tools/gen-frames.mjs

$(BIN) $(TMP):
	mkdir -p $@

engine: $(ENGINE)
$(ENGINE): $(PANIM)/panim/panim.c $(PANIM)/panim/ffmpeg_linux.c | $(BIN)
	$(CC) $(CFLAGS) $^ -o $@ $(LIBS)
	@echo "  -> $@"

plug: $(PLUG)
$(PLUG): $(PLUGIN_SOURCES) | $(TMP)
	$(CC) $(CFLAGS) -fPIC -shared $< -o $@ $(LIBS)
	@echo "  -> $@"

# 引擎用 ./assets/... 相对路径读字体，cwd 必须在 panim 根目录
run: build
	cd $(PANIM) && $(ENGINE) $(PLUG)

check-gen:
	node $(ROOT)/tools/gen-frames.mjs --check

$(RENDER_TEST): $(ROOT)/tests/render.c $(PLUGIN_SOURCES) | $(TMP)
	$(CC) $(CFLAGS) $< -o $@ $(LIBS)

test-render: $(RENDER_TEST)
	cd $(PANIM) && $(RENDER_TEST) $(if $(SCREENSHOTS),$(TMP))

test: check-gen build test-render
	@bash $(ROOT)/tests/smoke.sh "$(ROOT)" "$(PANIM)" "$(ENGINE)" "$(PLUG)"

clean:
	rm -rf $(BIN) $(TMP)
	mkdir -p $(BIN) $(TMP)

help:
	@sed -n '1,22p' $(ROOT)/Makefile
