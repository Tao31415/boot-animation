// Linux 0.11 启动过程动画 —— panim 版（MVP：数据驱动的三面板步进播放器）
//
// 数据来源：src/frames.h 由 tools/gen-frames.mjs 从 JS 帧表 + buildState() 烘焙而来，
// JS 版仍是唯一真源；本插件只做"按时间步进 + 画三块面板"。
//
// zero-assumption：
// - 一帧 = 一个完整世界状态（源码定位、寄存器、VGA 屏幕、文字说明）。
// - 不插值、不做动画补间：每 0.7 秒整帧切到下一帧，等价于 JS 版的 TICK_MS。
// - 三个面板：左=源码/寄存器，右=说明(what/why/cite)，下=VGA 屏幕。

#include <stdlib.h>
#include <string.h>

#include <raylib.h>
#include "env.h"
#include "plug.h"
#include "frames.h"

#define PLUG(name, ret, ...) ret name(__VA_ARGS__);
LIST_OF_PLUGS
#undef PLUG

#ifndef FONT_CJK_PATH
#define FONT_CJK_PATH "./assets/fonts/NotoSansTC-Regular.ttf"
#endif

#define TICK_SECONDS 0.7f
#define BASE_FONT_SIZE 28
#define VGA_COLS 80

typedef struct {
    size_t size;
    int frame_no;
    float cursor;       // 当前帧已停留秒数
    bool paused;
    float speed;        // 0.5 / 1 / 2 / 4
    bool finished;
} Plug;

static Plug *p = NULL;
static Font g_cjk;      // 中文（what/why/cite/阶段名）
static Font g_ascii;    // 等宽（VGA/寄存器/源码定位）

// ---- 字体资产：随库重载卸载/重建 ----
static void load_assets(void)
{
    // 只加载实际用到的 1112 个码点：LoadFontEx(NULL, 0) 只装 ASCII，中文会变 ????
    g_cjk = LoadFontEx(FONT_CJK_PATH, BASE_FONT_SIZE * 2,
                       FRAME_CODEPOINTS, FRAME_CODEPOINT_COUNT);
    GenTextureMipmaps(&g_cjk.texture);
    SetTextureFilter(g_cjk.texture, TEXTURE_FILTER_BILINEAR);

    g_ascii = LoadFontEx("./assets/fonts/iosevka-regular.ttf", BASE_FONT_SIZE, NULL, 0);
    GenTextureMipmaps(&g_ascii.texture);
    SetTextureFilter(g_ascii.texture, TEXTURE_FILTER_BILINEAR);
}

static void unload_assets(void)
{
    UnloadFont(g_cjk);
    UnloadFont(g_ascii);
}

void plug_reset(void)
{
    p->frame_no = 0;
    p->cursor = 0.0f;
    p->paused = false;
    p->speed = 1.0f;
    p->finished = false;
}

void plug_init(void)
{
    p = (Plug*)malloc(sizeof(*p));
    if (!p) abort();
    memset(p, 0, sizeof(*p));
    p->size = sizeof(*p);
    load_assets();
    plug_reset();
}

void *plug_pre_reload(void)
{
    unload_assets();
    return p;
}

void plug_post_reload(void *state)
{
    p = (Plug*)state;
    if (p->size < sizeof(*p)) {
        TraceLog(LOG_INFO, "boot-animation: migrating state %zu -> %zu bytes", p->size, sizeof(*p));
        p = (Plug*)realloc(p, sizeof(*p));
        p->size = sizeof(*p);
    }
    load_assets();
}

// ---- 文本折行：按 UTF-8 码点测量宽度，超宽就换行（中文按字断行即可）----
static int utf8_len(unsigned char c)
{
    if (c < 0x80) return 1;
    if ((c & 0xE0) == 0xC0) return 2;
    if ((c & 0xF0) == 0xE0) return 3;
    if ((c & 0xF8) == 0xF0) return 4;
    return 1;
}

// 返回绘制的行数。逐码点往 buf 里攒，攒到超过 max_w 就吐出一行。
static int draw_wrapped(Font font, const char *text, float x, float y,
                        float max_w, float fs, float line_h, Color color, int max_lines)
{
    if (!text || !*text) return 0;
    char buf[512];
    size_t used = 0;
    int lines = 0;
    const char *ptr = text;

    while (*ptr && lines < max_lines) {
        if (*ptr == '\n') {
            if (used) {
                buf[used] = '\0';
                DrawTextEx(font, buf, (Vector2){x, y + lines * line_h}, fs, 0, color);
                lines++;
                used = 0;
            }
            ptr++;
            continue;
        }
        int clen = utf8_len((unsigned char)*ptr);
        if ((size_t)clen > strlen(ptr)) clen = 1;
        if (used + (size_t)clen >= sizeof(buf) - 1) {
            buf[used] = '\0';
            DrawTextEx(font, buf, (Vector2){x, y + lines * line_h}, fs, 0, color);
            lines++;
            used = 0;
            if (lines >= max_lines) break;
        }
        memcpy(buf + used, ptr, (size_t)clen);
        used += (size_t)clen;
        buf[used] = '\0';
        if (MeasureTextEx(font, buf, fs, 0).x > max_w) {
            used -= (size_t)clen;              // 当前码点放到下一行
            buf[used] = '\0';
            if (used) {
                DrawTextEx(font, buf, (Vector2){x, y + lines * line_h}, fs, 0, color);
                lines++;
            }
            used = 0;
            if (lines >= max_lines) break;
        }
        ptr += clen;
    }
    if (used && lines < max_lines) {
        buf[used] = '\0';
        DrawTextEx(font, buf, (Vector2){x, y + lines * line_h}, fs, 0, color);
        lines++;
    }
    return lines;
}

static void panel(const char *title, float x, float y, float w, float h, Color accent)
{
    DrawRectangleRec((Rectangle){x, y, w, h}, (Color){26, 26, 34, 255});
    DrawRectangleLinesEx((Rectangle){x, y, w, h}, 1.0f, (Color){60, 60, 74, 255});
    DrawRectangle((int)x, (int)y, (int)w, 3, accent);
    DrawTextEx(g_cjk, title, (Vector2){x + 12, y + 10}, 22, 0, (Color){235, 235, 245, 255});
}

void plug_update(Env env)
{
    const Frame *f = &FRAMES[p->frame_no];

    // ---- 1. 时间步进 ----
    if (!p->paused && !p->finished) {
        p->cursor += env.delta_time * p->speed;
        while (p->cursor >= TICK_SECONDS) {
            p->cursor -= TICK_SECONDS;
            if (p->frame_no + 1 >= FRAME_COUNT) {
                p->frame_no = FRAME_COUNT - 1;
                p->cursor = TICK_SECONDS;
                p->finished = true;
                break;
            }
            p->frame_no++;
            f = &FRAMES[p->frame_no];
        }
    }

    // ---- 2. 绘制 ----
    float W = env.screen_width, H = env.screen_height;
    float s = H / 900.0f;                 // 以 900 高为基准等比缩放
    float m = W * 0.02f;
    ClearBackground((Color){16, 16, 22, 255});

    const Color FG = {235, 235, 245, 255};
    const Color DIM = {160, 160, 178, 255};
    const Color ACCENT = {92, 168, 255, 255};

    // 顶栏
    DrawTextEx(g_cjk, "Linux 0.11 启动过程动画（panim 版 · MVP 三面板）",
               (Vector2){m, H * 0.02f}, 28 * s, 0, FG);
    DrawTextEx(g_ascii, TextFormat("step %d / %d   phase: %s   mode: %s   speed: %.1fx",
                                   p->frame_no, FRAME_COUNT - 1, f->phase, f->mode, p->speed),
               (Vector2){m, H * 0.02f + 34 * s}, 18 * s, 0, DIM);

    float top = H * 0.12f;
    float left_w = W * 0.36f;
    float right_x = m + left_w + W * 0.02f;
    float right_w = W - right_x - m;
    float middle_h = H * 0.50f;

    // 左：源码定位 + 寄存器
    panel("源码定位 / 寄存器", m, top, left_w, middle_h, ACCENT);
    float lx = m + 12, ly = top + 44 * s;
    DrawTextEx(g_ascii, TextFormat("%s : %d%s%s",
                                   f->src_file && *f->src_file ? f->src_file : "(none)",
                                   f->src_line,
                                   f->src_end_line > f->src_line ? "-" : "",
                                   f->src_end_line > f->src_line ? TextFormat("%d", f->src_end_line) : ""),
               (Vector2){lx, ly}, 18 * s, 0, ACCENT);
    ly += 34 * s;
    DrawTextEx(g_cjk, "当前阶段", (Vector2){lx, ly}, 18 * s, 0, DIM);
    ly += 26 * s;
    DrawTextEx(g_cjk, f->phase_label, (Vector2){lx, ly}, 24 * s, 0, FG);
    ly += 40 * s;
    DrawTextEx(g_cjk, "寄存器", (Vector2){lx, ly}, 18 * s, 0, DIM);
    ly += 26 * s;
    for (int i = 0; i < f->reg_count && i < FRAME_MAX_REGS; ++i) {
        DrawTextEx(g_ascii, TextFormat("%-6s = %s", f->reg_names[i], f->reg_values[i]),
                   (Vector2){lx, ly}, 17 * s, 0, FG);
        ly += 22 * s;
        if (ly > top + middle_h - 24 * s) break;
    }

    // 右：说明（what / why / cite），中文自动折行
    panel("发生了什么 / 为什么", right_x, top, right_w, middle_h, (Color){255, 180, 92, 255});
    float rx = right_x + 12, ry = top + 44 * s;
    float rw = right_w - 24;
    ry += draw_wrapped(g_cjk, f->what, rx, ry, rw, 20 * s, 28 * s, FG, 6) * 28 * s;
    ry += 12 * s;
    DrawTextEx(g_cjk, "为什么", (Vector2){rx, ry}, 18 * s, 0, (Color){255, 180, 92, 255});
    ry += 26 * s;
    ry += draw_wrapped(g_cjk, f->why, rx, ry, rw, 17 * s, 24 * s, FG, 10) * 24 * s;
    if (f->cite && *f->cite) {
        ry += 8 * s;
        draw_wrapped(g_cjk, f->cite, rx, ry, rw, 14 * s, 20 * s, DIM, 2);
    }

    // 下：VGA 屏幕（25 行 × 80 列，等宽 ASCII）
    float vga_y = top + middle_h + H * 0.03f;
    float vga_h = H - vga_y - H * 0.06f;
    float vga_x = m, vga_w = W - 2 * m;
    panel("VGA 屏幕（文本模式）", vga_x, vga_y, vga_w, vga_h, (Color){110, 230, 140, 255});
    DrawRectangle((int)(vga_x + 1), (int)(vga_y + 38 * s),
                  (int)(vga_w - 2), (int)(vga_h - 39 * s), (Color){8, 8, 10, 255});
    float cell_w = MeasureTextEx(g_ascii, "M", 15 * s, 0).x;
    float line_h = 18 * s;
    float tx = vga_x + 12, ty = vga_y + 42 * s;
    for (int r = 0; r < FRAME_VGA_ROWS; ++r) {
        const char *line = f->vga[r];
        if (line && *line) DrawTextEx(g_ascii, line, (Vector2){tx, ty + r * line_h}, 15 * s, 0, (Color){190, 255, 190, 255});
        if (r > 0 && ty + r * line_h > vga_y + vga_h - line_h) break;
    }
    // 光标块
    int cr = f->vga_cursor_row, cc = f->vga_cursor_col;
    if (cr >= 0 && cr < FRAME_VGA_ROWS && cc >= 0 && cc < VGA_COLS) {
        DrawRectangle((int)(tx + cc * cell_w), (int)(ty + cr * line_h),
                      (int)cell_w, (int)(line_h * 0.9f), (Color){190, 255, 190, 200});
    }

    // 底部提示
    DrawTextEx(g_cjk, "SPACE 暂停 | Q 重置 | R 渲染 mp4 | H 热重载 | , . 调速",
               (Vector2){m, H * 0.965f}, 16 * s, 0, DIM);
}

bool plug_finished(void)
{
    return p->finished;
}
