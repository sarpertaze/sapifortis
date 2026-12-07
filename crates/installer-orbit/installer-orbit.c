#include <windows.h>
#include <commctrl.h>

// Unicode NSIS passes arguments on a GlobalAlloc-backed stack.
typedef struct nsis_stack {
    struct nsis_stack *next;
    wchar_t text[1];
} nsis_stack;

enum { FRAME_WIDTH = 288, FRAME_HEIGHT = 104, FRAME_COUNT = 42, FRAMES_PER_SECOND = 15 };
static const wchar_t active_property[] = L"SapifortisInstallerOrbit";

typedef struct orbit_state {
    HBITMAP sheet;
    UINT_PTR timer;
    ULONGLONG started;
    unsigned frame;
} orbit_state;

static nsis_stack *pop_argument(nsis_stack **stack) {
    nsis_stack *entry = *stack;
    if (entry) *stack = entry->next;
    return entry;
}

static void paint_frame(HWND window, HDC dc, const orbit_state *state) {
    RECT area;
    if (!dc || !GetClientRect(window, &area) || area.right < 2 || area.bottom < 2) return;

    SetDCBrushColor(dc, RGB(28, 22, 53));
    FillRect(dc, &area, (HBRUSH)GetStockObject(DC_BRUSH));
    int width = area.right;
    int height = MulDiv(width, FRAME_HEIGHT, FRAME_WIDTH);
    if (height > area.bottom) {
        height = area.bottom;
        width = MulDiv(height, FRAME_WIDTH, FRAME_HEIGHT);
    }

    HDC source = CreateCompatibleDC(dc);
    if (!source) return;
    HGDIOBJ old = SelectObject(source, state->sheet);
    int saved = SaveDC(dc);
    SetStretchBltMode(dc, HALFTONE);
    SetBrushOrgEx(dc, 0, 0, NULL);
    StretchBlt(dc, (area.right - width) / 2, (area.bottom - height) / 2, width, height,
        source, 0, (int)state->frame * FRAME_HEIGHT, FRAME_WIDTH, FRAME_HEIGHT, SRCCOPY);
    if (saved) RestoreDC(dc, saved);
    SelectObject(source, old);
    DeleteDC(source);
}

static LRESULT CALLBACK orbit_proc(HWND window, UINT message, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR data);

static void stop_playback(HWND window, orbit_state *state) {
    KillTimer(window, state->timer);
    RemoveWindowSubclass(window, orbit_proc, 1);
    RemovePropW(window, active_property);
    DeleteObject(state->sheet);
    HeapFree(GetProcessHeap(), 0, state);
}

static LRESULT CALLBACK orbit_proc(HWND window, UINT message, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR data) {
    (void)id;
    orbit_state *state = (orbit_state *)data;
    if (message == WM_TIMER && wp == state->timer) {
        unsigned frame = (unsigned)((GetTickCount64() - state->started) * FRAMES_PER_SECOND / 1000 % FRAME_COUNT);
        if (frame != state->frame) {
            state->frame = frame;
            InvalidateRect(window, NULL, FALSE);
        }
        return 0;
    }
    if (message == WM_PAINT) {
        PAINTSTRUCT paint;
        HDC dc = BeginPaint(window, &paint);
        paint_frame(window, dc, state);
        EndPaint(window, &paint);
        return 0;
    }
    if (message == WM_PRINTCLIENT || (message == WM_PRINT && (lp & PRF_CLIENT))) {
        paint_frame(window, (HDC)wp, state);
        return 0;
    }
    if (message == WM_ERASEBKGND) return 1;
    if (message == WM_NCDESTROY) stop_playback(window, state);
    return DefSubclassProc(window, message, wp, lp);
}

static BOOL attach(HWND header, const wchar_t *file) {
    BOOL motion = FALSE;
    if (!SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &motion, 0) || !motion) return FALSE;
    if (GetWindowThreadProcessId(header, NULL) != GetCurrentThreadId() || GetPropW(header, active_property)) return FALSE;

    HBITMAP sheet = LoadImageW(NULL, file, IMAGE_BITMAP, 0, 0, LR_LOADFROMFILE | LR_CREATEDIBSECTION);
    if (!sheet) return FALSE;
    BITMAP details;
    if (!GetObjectW(sheet, sizeof(details), &details) || details.bmWidth != FRAME_WIDTH ||
        details.bmHeight != FRAME_HEIGHT * FRAME_COUNT) {
        DeleteObject(sheet);
        return FALSE;
    }

    orbit_state *state = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(*state));
    if (!state) {
        DeleteObject(sheet);
        return FALSE;
    }
    state->sheet = sheet;
    state->started = GetTickCount64();
    state->timer = SetTimer(header, 9143, 1000 / FRAMES_PER_SECOND, NULL);
    if (!state->timer || !SetWindowSubclass(header, orbit_proc, 1, (DWORD_PTR)state) ||
        !SetPropW(header, active_property, state)) {
        stop_playback(header, state);
        return FALSE;
    }
    InvalidateRect(header, NULL, FALSE);
    return TRUE;
}

void __cdecl Start(HWND parent, int capacity, wchar_t *variables, nsis_stack **stack, void *extra) {
    (void)capacity;
    (void)variables;
    (void)extra;
    nsis_stack *file = pop_argument(stack);
    HWND header = GetDlgItem(parent, 1046);
    if (file) {
        if (header) attach(header, file->text);
        GlobalFree(file);
    }
}

void __cdecl Stop(HWND parent, int capacity, wchar_t *variables, nsis_stack **stack, void *extra) {
    (void)capacity;
    (void)variables;
    (void)stack;
    (void)extra;
    HWND header = GetDlgItem(parent, 1046);
    orbit_state *state = header ? GetPropW(header, active_property) : NULL;
    if (state) {
        stop_playback(header, state);
        InvalidateRect(header, NULL, TRUE);
    }
}
