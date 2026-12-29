// One UTF-8 line at a time. Stop *before* consuming a codepoint that belongs
// on the next line. A single wide glyph still makes progress in a narrow view.
#ifndef BOOT_WRAP_H
#define BOOT_WRAP_H

#include <stddef.h>
#include <string.h>
#include <raylib.h>

#define LINE_BYTES 512

static const char *next_line(Font font, float size, float width, const char *text,
                             char line[LINE_BYTES])
{
    size_t used = 0;
    float advance = 0;
    while (*text) {
        if (*text == '\n') {
            ++text;
            break;
        }
        int bytes;
        int cp = GetCodepointNext(text, &bytes);
        int index = GetGlyphIndex(font, cp);
        float dx = font.glyphs[index].advanceX;
        if (!dx) dx = font.recs[index].width;
        dx *= size / font.baseSize;
        if (used && (advance + dx > width || used + bytes >= LINE_BYTES)) break;
        memcpy(line + used, text, bytes);
        used += bytes;
        text += bytes;
        advance += dx;
    }
    line[used] = 0;
    return text;
}
#endif
