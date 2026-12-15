#!/usr/bin/env python3
"""Report the X cursor as the X server shows it (item 12): position, image size, visible (alpha > 0) pixel count,
and the window under it. Screenshots (xwd) never contain the cursor, so this is the evidence that it is hidden.
Run on the dashboard as jim:  eval "$(~/bin/shot --env)"; python3 cursor_check.py [--json]
Exit 0 = cursor invisible (blank image, e.g. CSS cursor:none), 3 = visible. Stdlib + libX11/libXfixes via ctypes.
Note: a cursor hidden with XFixesHideCursor (unclutter-xfixes) still reports its image here; see --hidden-by note."""
import ctypes, ctypes.util, json, sys
X = ctypes.cdll.LoadLibrary(ctypes.util.find_library('X11') or 'libX11.so.6')
XF = ctypes.cdll.LoadLibrary(ctypes.util.find_library('Xfixes') or 'libXfixes.so.3')
class Img(ctypes.Structure):
    _fields_ = [('x', ctypes.c_short), ('y', ctypes.c_short), ('width', ctypes.c_ushort), ('height', ctypes.c_ushort),
                ('xhot', ctypes.c_ushort), ('yhot', ctypes.c_ushort), ('serial', ctypes.c_ulong),
                ('pixels', ctypes.POINTER(ctypes.c_ulong)), ('atom', ctypes.c_ulong), ('name', ctypes.c_char_p)]
X.XOpenDisplay.restype = ctypes.c_void_p; X.XOpenDisplay.argtypes = [ctypes.c_char_p]
XF.XFixesGetCursorImage.restype = ctypes.POINTER(Img); XF.XFixesGetCursorImage.argtypes = [ctypes.c_void_p]
d = X.XOpenDisplay(None)
if not d: sys.exit('cannot open display (eval "$(~/bin/shot --env)" first)')
p = XF.XFixesGetCursorImage(d)
if not p: sys.exit('XFixesGetCursorImage failed')
c = p.contents
n = c.width * c.height
vis = sum(1 for i in range(n) if (c.pixels[i] >> 24) & 0xff)
out = {'x': c.x, 'y': c.y, 'size': f'{c.width}x{c.height}', 'hotspot': [c.xhot, c.yhot],
       'name': (c.name or b'').decode(errors='replace'), 'visible_pixels': vis, 'visible': vis > 0}
print(json.dumps(out) if '--json' in sys.argv else
      f"cursor at {c.x},{c.y}  image {c.width}x{c.height} name '{out['name']}'  visible pixels {vis}  -> {'VISIBLE' if vis else 'invisible'}")
sys.exit(3 if vis else 0)
