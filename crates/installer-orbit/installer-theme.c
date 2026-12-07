#include <windows.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <strsafe.h>

#define MIDNIGHT_BACKGROUND RGB(28, 22, 53)
#define MIDNIGHT_SURFACE RGB(45, 36, 76)
#define MIDNIGHT_EDGE RGB(99, 82, 147)
#define MIDNIGHT_TEXT RGB(255, 255, 255)
#define MIDNIGHT_ACCENT RGB(157, 214, 249)

enum { THEME_SUBCLASS = 2, THEME_REFRESH_TIMER = 9144, THEME_OPACITY = 240 };
static const wchar_t themed_control[] = L"SapifortisMidnightControl";

typedef struct theme_state {
    HWND window;
    HBRUSH background;
    HBRUSH surface;
    HFONT font;
    HFONT heading;
    unsigned dialogs;
} theme_state;

static int scale(HWND window, int value) {
    UINT dpi = GetDpiForWindow(window);
    return MulDiv(value, dpi ? (int)dpi : 96, 96);
}

static void rounded(HDC dc, RECT rect, int diameter, COLORREF fill, COLORREF edge) {
    HPEN pen = CreatePen(PS_SOLID, 1, edge);
    if (!pen) return;
    COLORREF old_color = SetDCBrushColor(dc, fill);
    HGDIOBJ old_brush = SelectObject(dc, GetStockObject(DC_BRUSH));
    HGDIOBJ old_pen = SelectObject(dc, pen);
    RoundRect(dc, rect.left, rect.top, rect.right, rect.bottom, diameter, diameter);
    SelectObject(dc, old_pen);
    SelectObject(dc, old_brush);
    SetDCBrushColor(dc, old_color);
    DeleteObject(pen);
}

static void button(const DRAWITEMSTRUCT *item, const theme_state *state) {
    RECT rect = item->rcItem;
    FillRect(item->hDC, &rect, state->background);
    InflateRect(&rect, -1, -1);
    BOOL disabled = (item->itemState & (ODS_DISABLED | ODS_GRAYED)) != 0;
    BOOL primary = item->CtlID == IDOK && !disabled;
    BOOL focused = (item->itemState & ODS_FOCUS) != 0;
    COLORREF fill = primary ? RGB(73, 58, 117) : disabled ? RGB(39, 32, 65) : MIDNIGHT_SURFACE;
    if (item->itemState & ODS_SELECTED) fill = primary ? RGB(84, 68, 134) : RGB(63, 51, 101);
    COLORREF edge = primary || focused ? MIDNIGHT_ACCENT : MIDNIGHT_EDGE;
    rounded(item->hDC, rect, scale(item->hwndItem, 10), fill, edge);
    if (focused) {
        RECT focus = rect;
        InflateRect(&focus, -3, -3);
        rounded(item->hDC, focus, scale(item->hwndItem, 7), fill,
            MIDNIGHT_TEXT);
    }

    wchar_t label[128];
    GetWindowTextW(item->hwndItem, label, ARRAYSIZE(label));
    int saved = SaveDC(item->hDC);
    SetBkMode(item->hDC, TRANSPARENT);
    SetTextColor(item->hDC, MIDNIGHT_TEXT);
    if (state->font) SelectObject(item->hDC, state->font);
    UINT flags = DT_CENTER | DT_VCENTER | DT_SINGLELINE;
    if (item->itemState & ODS_NOACCEL) flags |= DT_HIDEPREFIX;
    DrawTextW(item->hDC, label, -1, &rect, flags);
    if (saved) RestoreDC(item->hDC, saved);
}

static void progress(HWND window, HDC dc, const theme_state *state) {
    RECT rect;
    if (!dc || !GetClientRect(window, &rect)) return;
    FillRect(dc, &rect, state->background);
    PBRANGE range = {0};
    SendMessageW(window, PBM_GETRANGE, 0, (LPARAM)&range);
    int position = (int)SendMessageW(window, PBM_GETPOS, 0, 0);
    int percent = range.iHigh > range.iLow ? MulDiv(position - range.iLow, 100, range.iHigh - range.iLow) : 0;
    if (percent < 0) percent = 0;
    if (percent > 100) percent = 100;

    RECT track = rect;
    track.right -= scale(window, 43);
    InflateRect(&track, -1, -2);
    if (track.right <= track.left || track.bottom <= track.top) return;
    int diameter = track.bottom - track.top;
    rounded(dc, track, diameter, MIDNIGHT_SURFACE, MIDNIGHT_EDGE);
    if (percent > 0) {
        track.right = track.left + MulDiv(track.right - track.left, percent, 100);
        rounded(dc, track, diameter, MIDNIGHT_ACCENT, MIDNIGHT_ACCENT);
    }

    wchar_t label[8];
    StringCchPrintfW(label, ARRAYSIZE(label), L"%d%%", percent);
    int saved = SaveDC(dc);
    SetBkMode(dc, TRANSPARENT);
    SetTextColor(dc, MIDNIGHT_TEXT);
    if (state->font) SelectObject(dc, state->font);
    DrawTextW(dc, label, -1, &rect, DT_RIGHT | DT_VCENTER | DT_SINGLELINE);
    if (saved) RestoreDC(dc, saved);
}

static LRESULT CALLBACK progress_proc(HWND window, UINT message, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR data) {
    const theme_state *state = (const theme_state *)data;
    if (message == WM_PAINT) {
        PAINTSTRUCT paint;
        HDC dc = BeginPaint(window, &paint);
        progress(window, dc, state);
        EndPaint(window, &paint);
        return 0;
    }
    if ((message == WM_PRINTCLIENT || (message == WM_PRINT && (lp & PRF_CLIENT))) &&
        (!(lp & PRF_CHECKVISIBLE) || IsWindowVisible(window))) {
        progress(window, (HDC)wp, state);
        return 0;
    }
    if (message == WM_ERASEBKGND) return 1;
    if (message == WM_NCDESTROY) RemoveWindowSubclass(window, progress_proc, id);
    LRESULT result = DefSubclassProc(window, message, wp, lp);
    if (message == PBM_SETPOS || message == PBM_DELTAPOS || message == PBM_STEPIT ||
        message == PBM_SETRANGE || message == PBM_SETRANGE32) InvalidateRect(window, NULL, FALSE);
    return result;
}

static void label(HWND window, HDC dc, const theme_state *state, BOOL checkbox, BOOL divider) {
    RECT rect;
    if (!dc || !GetClientRect(window, &rect)) return;
    FillRect(dc, &rect, state->background);
    if (divider) {
        rect.top += (rect.bottom - rect.top) / 2;
        rect.bottom = rect.top + 1;
        HBRUSH brush = CreateSolidBrush(MIDNIGHT_EDGE);
        if (brush) {
            FillRect(dc, &rect, brush);
            DeleteObject(brush);
        }
        return;
    }
    wchar_t text[1024];
    if (!GetWindowTextW(window, text, ARRAYSIZE(text))) return;
    DWORD type = (DWORD)GetWindowLongPtrW(window, GWL_STYLE);
    UINT flags = DT_NOPREFIX;
    if (checkbox) {
        int side = scale(window, 12);
        RECT square = {0, (rect.bottom - side) / 2, side, (rect.bottom + side) / 2};
        BOOL checked = SendMessageW(window, BM_GETCHECK, 0, 0) == BST_CHECKED;
        rounded(dc, square, scale(window, 4), checked ? MIDNIGHT_ACCENT : MIDNIGHT_SURFACE, MIDNIGHT_ACCENT);
        if (checked) {
            HPEN pen = CreatePen(PS_SOLID, scale(window, 1), MIDNIGHT_BACKGROUND);
            if (pen) {
                HGDIOBJ previous = SelectObject(dc, pen);
                MoveToEx(dc, square.left + side / 5, square.top + side / 2, NULL);
                LineTo(dc, square.left + side / 2, square.bottom - side / 4);
                LineTo(dc, square.right - side / 5, square.top + side / 4);
                SelectObject(dc, previous);
                DeleteObject(pen);
            }
        }
        rect.left += scale(window, 19);
        flags |= DT_SINGLELINE | DT_VCENTER;
    } else {
        DWORD alignment = type & SS_TYPEMASK;
        if (alignment == SS_CENTER) flags |= DT_CENTER;
        if (alignment == SS_RIGHT) flags |= DT_RIGHT;
        if (alignment == SS_SIMPLE || alignment == SS_LEFTNOWORDWRAP) flags |= DT_SINGLELINE;
        else flags |= DT_WORDBREAK;
    }

    int saved = SaveDC(dc);
    SetBkMode(dc, TRANSPARENT);
    SetTextColor(dc, MIDNIGHT_TEXT);
    HFONT font = (HFONT)SendMessageW(window, WM_GETFONT, 0, 0);
    if (font) SelectObject(dc, font);
    DrawTextW(dc, text, -1, &rect, flags);
    if (checkbox && GetFocus() == window) {
        RECT focus = rect;
        DrawTextW(dc, text, -1, &focus, DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX);
        focus.top = rect.top + (rect.bottom - rect.top - (focus.bottom - focus.top)) / 2;
        focus.bottom = rect.bottom;
        InflateRect(&focus, 2, 0);
        DrawFocusRect(dc, &focus);
    }
    if (saved) RestoreDC(dc, saved);
}

static LRESULT CALLBACK label_proc(HWND window, UINT message, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR data) {
    const theme_state *state = (const theme_state *)data;
    if (message == WM_PAINT) {
        PAINTSTRUCT paint;
        HDC dc = BeginPaint(window, &paint);
        label(window, dc, state, id == 3, id == 4);
        EndPaint(window, &paint);
        return 0;
    }
    if ((message == WM_PRINTCLIENT || (message == WM_PRINT && (lp & PRF_CLIENT))) &&
        (!(lp & PRF_CHECKVISIBLE) || IsWindowVisible(window))) {
        label(window, (HDC)wp, state, id == 3, id == 4);
        return 0;
    }
    if (message == WM_ERASEBKGND) return 1;
    if (message == WM_NCDESTROY) RemoveWindowSubclass(window, label_proc, id);
    LRESULT result = DefSubclassProc(window, message, wp, lp);
    if (message == WM_SETFOCUS || message == WM_KILLFOCUS || message == BM_SETCHECK)
        InvalidateRect(window, NULL, FALSE);
    return result;
}

static LRESULT CALLBACK dialog_proc(HWND window, UINT message, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR data);

static BOOL CALLBACK style_control(HWND control, LPARAM data) {
    theme_state *state = (theme_state *)data;
    wchar_t name[48];
    if (!GetClassNameW(control, name, ARRAYSIZE(name))) return TRUE;
    if (!GetPropW(control, themed_control)) {
        if (!lstrcmpiW(name, L"#32770")) {
            if (SetWindowSubclass(control, dialog_proc, THEME_SUBCLASS, (DWORD_PTR)state)) state->dialogs++;
        } else if (!lstrcmpiW(name, WC_LISTVIEWW)) {
            ListView_SetBkColor(control, MIDNIGHT_SURFACE);
            ListView_SetTextBkColor(control, MIDNIGHT_SURFACE);
            ListView_SetTextColor(control, MIDNIGHT_TEXT);
            if (state->font) SendMessageW(control, WM_SETFONT, (WPARAM)state->font, TRUE);
        } else if (!lstrcmpiW(name, PROGRESS_CLASSW)) {
            SetWindowSubclass(control, progress_proc, THEME_SUBCLASS, (DWORD_PTR)state);
        } else if (!lstrcmpiW(name, L"Static")) {
            int id = GetDlgCtrlID(control);
            if (GetParent(control) == state->window) {
                HFONT font = id == 1037 ? state->heading : id == 1038 ? state->font : NULL;
                if (font) SendMessageW(control, WM_SETFONT, (WPARAM)font, TRUE);
                if (id == 1035 || id == 1045) SetWindowSubclass(control, label_proc, 4, (DWORD_PTR)state);
            } else {
                DWORD style = (DWORD)GetWindowLongPtrW(control, GWL_STYLE) & SS_TYPEMASK;
                HFONT font = (HFONT)SendMessageW(control, WM_GETFONT, 0, 0);
                LOGFONTW attributes;
                if (state->font && (style == SS_LEFT || style == SS_CENTER || style == SS_RIGHT) &&
                    (!font || (GetObjectW(font, sizeof(attributes), &attributes) && attributes.lfWeight < FW_SEMIBOLD)))
                    SendMessageW(control, WM_SETFONT, (WPARAM)state->font, TRUE);
            }
        } else if (!lstrcmpiW(name, L"Button")) {
            DWORD style = (DWORD)GetWindowLongPtrW(control, GWL_STYLE) & BS_TYPEMASK;
            if (style == BS_AUTOCHECKBOX || style == BS_CHECKBOX) {
                if (state->font) SendMessageW(control, WM_SETFONT, (WPARAM)state->font, TRUE);
                SetWindowSubclass(control, label_proc, 3, (DWORD_PTR)state);
            }
        }
        SetPropW(control, themed_control, (HANDLE)1);
        InvalidateRect(control, NULL, TRUE);
    }
    if (!lstrcmpiW(name, L"Button") && GetParent(control) == state->window) {
        int id = GetDlgCtrlID(control);
        if (id >= IDOK && id <= 3 && (GetWindowLongPtrW(control, GWL_STYLE) & BS_TYPEMASK) != BS_OWNERDRAW)
            SendMessageW(control, BM_SETSTYLE, BS_OWNERDRAW, TRUE);
    }
    return TRUE;
}

static LRESULT CALLBACK dialog_proc(HWND window, UINT message, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR data) {
    theme_state *state = (theme_state *)data;
    if (message == WM_TIMER && window == state->window && wp == THEME_REFRESH_TIMER) {
        EnumChildWindows(window, style_control, (LPARAM)state);
        return 0;
    }
    if (message == WM_ERASEBKGND) {
        RECT rect;
        if (GetClientRect(window, &rect)) FillRect((HDC)wp, &rect, state->background);
        return 1;
    }
    if (message >= WM_CTLCOLOREDIT && message <= WM_CTLCOLORSTATIC) {
        HDC dc = (HDC)wp;
        BOOL inset = message == WM_CTLCOLOREDIT || message == WM_CTLCOLORLISTBOX;
        SetTextColor(dc, MIDNIGHT_TEXT);
        SetBkColor(dc, inset ? MIDNIGHT_SURFACE : MIDNIGHT_BACKGROUND);
        SetBkMode(dc, inset ? OPAQUE : TRANSPARENT);
        return (LRESULT)(inset ? state->surface : state->background);
    }
    if (message == WM_DRAWITEM && lp) {
        const DRAWITEMSTRUCT *item = (const DRAWITEMSTRUCT *)lp;
        if (item->CtlType == ODT_BUTTON && item->CtlID >= IDOK && item->CtlID <= 3) {
            button(item, state);
            return TRUE;
        }
    }
    if (message == WM_NCDESTROY) {
        if (window == state->window) KillTimer(window, THEME_REFRESH_TIMER);
        RemoveWindowSubclass(window, dialog_proc, id);
        LRESULT result = DefSubclassProc(window, message, wp, lp);
        if (--state->dialogs == 0) {
            DeleteObject(state->font);
            DeleteObject(state->heading);
            DeleteObject(state->background);
            DeleteObject(state->surface);
            HeapFree(GetProcessHeap(), 0, state);
        }
        return result;
    }
    return DefSubclassProc(window, message, wp, lp);
}

void __cdecl Midnight(HWND parent, int capacity, wchar_t *variables, void *stack, void *extra) {
    (void)capacity;
    (void)variables;
    (void)stack;
    (void)extra;
    HIGHCONTRASTW contrast = {0};
    contrast.cbSize = sizeof(contrast);
    if (!parent) return;
    theme_state *existing = GetPropW(parent, themed_control);
    if (existing) {
        EnumChildWindows(parent, style_control, (LPARAM)existing);
        RedrawWindow(parent, NULL, NULL, RDW_ALLCHILDREN | RDW_INVALIDATE | RDW_ERASE);
        return;
    }
    if (!SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof(contrast), &contrast, 0) ||
        (contrast.dwFlags & HCF_HIGHCONTRASTON)) return;

    theme_state *state = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(*state));
    if (!state) return;
    state->window = parent;
    state->dialogs = 1;
    state->background = CreateSolidBrush(MIDNIGHT_BACKGROUND);
    state->surface = CreateSolidBrush(MIDNIGHT_SURFACE);
    if (!state->background || !state->surface ||
        !SetWindowSubclass(parent, dialog_proc, THEME_SUBCLASS, (DWORD_PTR)state)) {
        DeleteObject(state->background);
        DeleteObject(state->surface);
        HeapFree(GetProcessHeap(), 0, state);
        return;
    }
    state->font = CreateFontW(-scale(parent, 14), 0, 0, 0, FW_MEDIUM, FALSE, FALSE, FALSE,
        DEFAULT_CHARSET, 0, 0, ANTIALIASED_QUALITY, 0, L"Segoe UI");
    state->heading = CreateFontW(-scale(parent, 15), 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE,
        DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
    SetPropW(parent, themed_control, state);

    BOOL dark = TRUE;
    COLORREF caption = MIDNIGHT_BACKGROUND, caption_text = MIDNIGHT_TEXT, border = MIDNIGHT_EDGE;
    DWM_WINDOW_CORNER_PREFERENCE corners = DWMWCP_ROUND;
    DwmSetWindowAttribute(parent, DWMWA_USE_IMMERSIVE_DARK_MODE, &dark, sizeof(dark));
    DwmSetWindowAttribute(parent, DWMWA_CAPTION_COLOR, &caption, sizeof(caption));
    DwmSetWindowAttribute(parent, DWMWA_TEXT_COLOR, &caption_text, sizeof(caption_text));
    DwmSetWindowAttribute(parent, DWMWA_BORDER_COLOR, &border, sizeof(border));
    DwmSetWindowAttribute(parent, DWMWA_WINDOW_CORNER_PREFERENCE, &corners, sizeof(corners));
    LONG_PTR style = GetWindowLongPtrW(parent, GWL_EXSTYLE);
    SetWindowLongPtrW(parent, GWL_EXSTYLE, style | WS_EX_LAYERED);
    if (!SetLayeredWindowAttributes(parent, 0, THEME_OPACITY, LWA_ALPHA)) SetWindowLongPtrW(parent, GWL_EXSTYLE, style);

    EnumChildWindows(parent, style_control, (LPARAM)state);
    SetTimer(parent, THEME_REFRESH_TIMER, 100, NULL);
    InvalidateRect(parent, NULL, TRUE);
}
