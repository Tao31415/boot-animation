// Exercise the plugin with actual raylib text metrics and a hidden GL context.
#include <assert.h>
#include <stdio.h>
#include <raylib.h>
#include <string.h>

static void checked_text(Font font, const char *text, Vector2 pos, float fs, float spacing, Color color)
{
    Vector2 size = MeasureTextEx(font, text, fs, spacing);
    assert(pos.x >= 0 && pos.y >= 0);
    assert(pos.x + size.x <= 1601 && pos.y + size.y <= 901);
    DrawTextEx(font, text, pos, fs, spacing, color);
}

#define DrawTextEx checked_text
#include "../plug.c"
#undef DrawTextEx

static void test_clock(void)
{
    plug_reset();
    advance(0);
    assert(p->frame_no == 0 && !plug_finished());
    for (int i = 0; i < FRAME_COUNT*42; i++) {
        assert(!plug_finished() && p->frame_no == i/42);
        advance(1.0f/60);
    }
    assert(plug_finished() && p->frame_no == FRAME_COUNT-1);
    advance(1);
    assert(p->frame_no == FRAME_COUNT-1);
    plug_reset();
    assert(p->frame_no == 0 && !p->finished && p->note_scroll == 0);
}

// Compare the bytes across each line boundary, including a single glyph
// wider than its viewport and strings exceeding the scratch buffer.
static void test_wrap(const char *text, float width)
{
    char buf[LINE_BYTES];
    while (*text) {
        const char *next = next_line(g_cjk, 20, width, text, buf);
        size_t n = strlen(buf);
        assert(next > text && !strncmp(text, buf, n));
        assert(next == text+n || (next == text+n+1 && text[n] == '\n'));
        assert((*next & 0xc0) != 0x80);
        text = next;
    }
}

static void check_field(const Frame *f, const char *name, const char *expected)
{
    for (int i = 0; i < f->reg_count; i++) {
        if (!strcmp(f->reg_names[i], name)) {
            assert(!strcmp(f->reg_values[i], expected));
            return;
        }
    }
    assert(0 && "missing register");
}

static void snapshot(RenderTexture2D target, const char *dir, int n)
{
    Image image = LoadImageFromTexture(target.texture);
    ImageFlipVertical(&image);
    assert(ExportImage(image, TextFormat("%s/native-%d.png", dir, n)));
    UnloadImage(image);
}

int main(int argc, char **argv)
{
    SetTraceLogLevel(LOG_WARNING);
    SetConfigFlags(FLAG_WINDOW_HIDDEN);
    InitWindow(1600, 900, "Boot player regression");
    assert(IsWindowReady());
    plug_init();
    assert(g_cjk.glyphCount == FRAME_CODEPOINT_COUNT);
    for (int i = 0; i < FRAME_CODEPOINT_COUNT; i++) {
        int cp = FRAME_CODEPOINTS[i];
        assert(g_cjk.glyphs[GetGlyphIndex(g_cjk, cp)].value == cp);
    }
    test_clock();
    test_wrap("0123456789", 30);
    test_wrap("换行测试\n\nA字B", 1);
    char large[3*LINE_BYTES];
    memset(large, 'x', sizeof(large)-1);
    large[sizeof(large)-1] = 0;
    test_wrap(large, 100000);
    check_field(&FRAMES[62], "BP", "0x013F");
    check_field(&FRAMES[315], "CR2", "0x10000000");
    check_field(&FRAMES[315], "ESP", "-");
    assert(!strcmp(FRAMES[315].task, "task[4] · PID 6"));
    assert(!strcmp(FRAMES[263].vga[8], "[/usr/root]# "));
    assert(!strcmp(FRAMES[280].vga[8], "[/usr/root]# hello"));
    assert(!strcmp(FRAMES[319].vga[9], "Hello, world!"));
    assert(FRAMES[319].vga_cursor_row == 10 && FRAMES[319].vga_cursor_col == 0);

    RenderTexture2D target = LoadRenderTexture(1600, 900);
    Env env = { .screen_width = 1600, .screen_height = 900, .rendering = true };
    int long_notes = 0, most_lines = 0;
    const int visible = (764 - 64) / NOTE_LINE_HEIGHT;
    for (int i = 0; i < FRAME_COUNT; ++i) {
        const Frame *f = &FRAMES[i];
        assert(f->no == i && f->reg_count <= FRAME_MAX_REGS);
        test_wrap(f->action, 850);
        test_wrap(f->what, 850);
        test_wrap(f->why, 850);
        test_wrap(f->cite, 850);
        p->frame_no = i;
        BeginTextureMode(target);
        plug_update(env);
        EndTextureMode();
        if (argc > 1 && (i == 0 || i == 265 || i == 315 || i == 319)) snapshot(target, argv[1], i);
        p->note_scroll = 10000;
        BeginTextureMode(target);
        draw_note((Rectangle){674,88,900,764}, 1, f, false);
        EndTextureMode();
        int rows = note_lines((Rectangle){674,88,900,764}, 1, f, 0, 0);
        assert(p->note_scroll == (rows > visible ? rows-visible : 0));
        if (rows > most_lines) most_lines = rows;
        if (p->note_scroll) long_notes++;
    }
    // Test overflow independently of the length of today's explanations.
    Rectangle compact = {0, 0, 420, 220};
    int count = note_lines(compact, 1, &FRAMES[265], 0, 0);
    int compact_lines = (220 - 64) / NOTE_LINE_HEIGHT;
    assert(count > compact_lines);
    p->note_scroll = 10000;
    BeginTextureMode(target);
    draw_note(compact, 1, &FRAMES[265], false);
    assert(p->note_scroll == count - compact_lines);
    draw_note(compact, 1, &FRAMES[265], true);
    assert(p->note_scroll == 0);
    EndTextureMode();
    printf("Notes: at most %d lines, compact view reached line %d\n", most_lines, count);
    plug_post_reload(plug_pre_reload());
    assert(p->frame_no == FRAME_COUNT-1);
    unload_assets();
    free(p);
    UnloadRenderTexture(target);
    CloseWindow();
    printf("RENDER OK: %d frames, %d scrollable notes, %d glyphs, %d ticks\n",
           FRAME_COUNT, long_notes, FRAME_CODEPOINT_COUNT, FRAME_COUNT*42);
    return 0;
}
