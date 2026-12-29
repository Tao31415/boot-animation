// Linux 0.11 boot player. The engine owns pause, rate and export.
#include <math.h>
#include <stdlib.h>
#include <string.h>

#include <raylib.h>
#include "env.h"
#include "plug.h"
#include "frames.h"
#include "wrap.h"

#define PLUG(name, ret, ...) ret name(__VA_ARGS__);
LIST_OF_PLUGS
#undef PLUG

#ifndef FONT_CJK_PATH
#define FONT_CJK_PATH "./assets/fonts/NotoSansSC-subset.ttf"
#endif

#define TICK_SECONDS 0.7
#define BASE_FONT_SIZE 28
#define VGA_COLS 80
#define NOTE_LINE_HEIGHT 29

typedef struct {
    size_t size;
    int frame_no;
    double cursor;
    bool finished;
    int note_scroll;
} Plug;

static Plug *p = NULL;
static Font g_cjk;      // 中文（what/why/cite/阶段名）
static Font g_ascii;    // 等宽（VGA/寄存器/源码定位）

// ---- 字体资产：随库重载卸载/重建 ----
static void load_assets(void)
{
    // LoadFontEx(NULL, 0) loads only ASCII.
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
    p->note_scroll = 0;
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
    if (p->size != sizeof(*p)) {
        TraceLog(LOG_INFO, "boot-animation: migrating state %zu -> %zu bytes", p->size, sizeof(*p));
        p = (Plug*)realloc(p, sizeof(*p));
        if (!p) abort();
        p->size = sizeof(*p);
        plug_reset();
    }
    load_assets();
}

static const Color FG = {235, 235, 245, 255};
static const Color DIM = {171, 181, 198, 255};
static const Color BOOT_BLUE = {118, 184, 255, 255};
static const Color BOOT_GOLD = {255, 190, 103, 255};
static const Color BOOT_GREEN = {159, 234, 181, 255};

static void advance(float dt)
{
    if (p->finished || dt <= 0) return;
    p->cursor += dt;
    while (p->cursor >= TICK_SECONDS) {
        p->cursor -= TICK_SECONDS;
        if (p->frame_no == FRAME_COUNT - 1) {
            p->finished = true;
            break;
        }
        p->frame_no++;
        p->note_scroll = 0;
    }
}

static void label(Font font, const char *text, float x, float y, float size, Color color)
{
    DrawTextEx(font, text, (Vector2){x, y}, size, 0, color);
}

static void panel(Rectangle r, const char *title, float s, Color accent)
{
    DrawRectangleRec(r, (Color){25, 31, 42, 255});
    DrawRectangleRec((Rectangle){r.x, r.y, r.width, 3*s}, accent);
    label(g_cjk, title, r.x + 16*s, r.y + 12*s, 23*s, accent);
}

static void draw_registers(Rectangle r, float s, const Frame *f)
{
    panel(r, "源码与寄存器", s, BOOT_BLUE);
    float x = r.x + 16*s, y = r.y + 47*s;
    const char *src = f->src_end_line > f->src_line
        ? TextFormat("%s  L%d-%d", f->src_file, f->src_line, f->src_end_line)
        : TextFormat("%s  L%d", f->src_file, f->src_line);
    label(g_ascii, src, x, y, 21*s, FG);
    label(g_cjk, TextFormat("当前任务  %s", f->task), x, y + 28*s, 20*s, DIM);
    // Fill two columns, including CR0/CR3 and the page fault address CR2.
    int rows = (f->reg_count + 1) / 2;
    float step = fminf(24*s, (r.height - 115*s) / rows);
    for (int i = 0; i < f->reg_count; ++i) {
        const char *reg = TextFormat("%-6s  %s", f->reg_names[i], f->reg_values[i]);
        label(g_ascii, reg, x + (i / rows) * r.width / 2, y + 64*s + (i % rows)*step,
              fminf(19*s, step), strcmp(f->reg_values[i], "-") ? FG : DIM);
    }
}

// A common line grid lets the reader scroll to every line, including long
// citations. The line count depends on the viewport, not a character limit.
static int note_lines(Rectangle r, float s, const Frame *f, int first, int visible)
{
    const char *blocks[] = {f->action, strcmp(f->action, f->what) ? f->what : "",
                            "为什么", f->why, "出处", f->cite};
    const Color colors[] = {BOOT_GOLD, FG, BOOT_BLUE, FG, BOOT_BLUE, DIM};
    const float sizes[] = {26, 24, 24, 24, 24, 21};
    int row = 0;
    for (size_t i = 0; i < sizeof(blocks)/sizeof(*blocks); i++) {
        const char *text = blocks[i];
        if (!*text) continue;
        if (i == 2 || i == 4) row++;
        float size = sizes[i]*s;
        while (*text) {
            char line[LINE_BYTES];
            text = next_line(g_cjk, size, r.width - 40*s, text, line);
            if (row >= first && row < first + visible)
                label(g_cjk, line, r.x + 16*s, r.y + (50 + (row-first)*NOTE_LINE_HEIGHT)*s, size, colors[i]);
            row++;
        }
    }
    return row;
}

static void draw_note(Rectangle r, float s, const Frame *f, bool rendering)
{
    panel(r, TextFormat("第 %d 步   ·   %s", f->no, f->evidence), s, BOOT_GOLD);
    int visible = (int)((r.height - 64*s) / (NOTE_LINE_HEIGHT*s));
    if (visible < 1) return;
    int total = note_lines(r, s, f, 0, 0);
    int limit = total > visible ? total - visible : 0;
    if (!rendering) {
        p->note_scroll -= (int)roundf(GetMouseWheelMove()*3);
        if (IsKeyPressed(KEY_UP)) p->note_scroll--;
        if (IsKeyPressed(KEY_DOWN)) p->note_scroll++;
        if (IsKeyPressed(KEY_PAGE_UP)) p->note_scroll -= visible;
        if (IsKeyPressed(KEY_PAGE_DOWN)) p->note_scroll += visible;
    }
    if (p->note_scroll > limit) p->note_scroll = limit;
    if (p->note_scroll < 0 || rendering) p->note_scroll = 0;
    note_lines(r, s, f, p->note_scroll, visible);
    if (limit) {
        float height = r.height - 64*s;
        DrawRectangleRec((Rectangle){r.x + r.width - 10*s, r.y + 50*s + height*p->note_scroll/total,
                                     4*s, height*visible/total}, BOOT_GOLD);
        label(g_cjk, TextFormat("滚动阅读  %d–%d / %d", p->note_scroll + 1,
              p->note_scroll + visible, total), r.x + r.width - 205*s, r.y + 14*s, 18*s, DIM);
    }
}

static void draw_vga(Rectangle r, float s, const Frame *f)
{
    panel(r, "VGA   80 × 25", s, BOOT_GREEN);
    float x = r.x + 16*s, y = r.y + 44*s;
    float step = (r.height - 54*s) / FRAME_VGA_ROWS;
    float size = fminf(step*1.2f, (r.width - 32*s) / MeasureTextEx(g_ascii, "M", 1, 0).x / VGA_COLS);
    float cell = MeasureTextEx(g_ascii, "M", size, 0).x;
    for (int row = 0; row < FRAME_VGA_ROWS; row++)
        if (*f->vga[row]) label(g_ascii, f->vga[row], x, y + row*step, size, BOOT_GREEN);
    int row = f->vga_cursor_row, col = f->vga_cursor_col;
    if (row >= 0 && row < FRAME_VGA_ROWS && col >= 0 && col < VGA_COLS)
        DrawRectangleRec((Rectangle){x + col*cell, y + row*step, cell, size}, BOOT_GREEN);
}

void plug_update(Env env)
{
    float w = env.screen_width, h = env.screen_height;
    if (w <= 0 || h <= 0) return;
    const Frame *f = &FRAMES[p->frame_no];
    float s = fminf(w / 1600, h / 900);
    float margin = 26*s, gap = 16*s;
    float top = 88*s, height = h - top - 48*s, left = w*0.395f;
    float middle = 360*s;
    ClearBackground((Color){13, 18, 26, 255});
    label(g_cjk, TextFormat("Linux 0.11   /   %s", f->phase_label), margin, 15*s, 31*s, FG);
    label(g_ascii, TextFormat("STEP %03d / %d    %s", f->no, FRAME_COUNT-1, f->mode),
          margin, 53*s, 20*s, DIM);
    DrawRectangleRec((Rectangle){margin, top - 9*s, (w-2*margin)*(f->no+1)/FRAME_COUNT, 2*s}, BOOT_BLUE);

    draw_registers((Rectangle){margin, top, left, middle}, s, f);
    draw_note((Rectangle){margin + left + gap, top, w - 2*margin - left - gap, height}, s, f, env.rendering);
    draw_vga((Rectangle){margin, top + middle + gap, left, height - middle - gap}, s, f);
    label(g_cjk, "空格 暂停   /   ↑ ↓ 滚动说明   /   Q 重置   /   R 渲染   /   H 热重载   /   , . 调速   /   0 恢复原速",
          margin, h - 35*s, 19*s, DIM);
    // Render t=0 first. In export mode, 320 × 0.7 s × 60 Hz = 13440 images.
    advance(env.delta_time);
}

bool plug_finished(void)
{
    return p->finished;
}
