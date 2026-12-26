"""Nyomtatható jelölőlap (ArUco) generálása: board.json + board_a4.png + board_a4.pdf.

Koordináta-rendszer (mm): origó a lap közepén (a szabadon hagyott "tárgyhely" közepe),
X jobbra, Y felfelé (a lapon), Z a lapról a néző felé. A marker sarkok sorrendje az
OpenCV szerint: bal-felső, jobb-felső, jobb-alsó, bal-alsó (a lapra felülről nézve).
"""
import json, sys, os
import cv2, numpy as np
from PIL import Image, ImageDraw, ImageFont

OUT = sys.argv[1] if len(sys.argv) > 1 else "."
PX = 12.0                      # pixel / mm  (304.8 dpi)
SHEET_W, SHEET_H = 210.0, 297.0
COLS, ROWS = 7, 10
MARK, PITCH = 20.0, 26.0
HOLE_C = (2, 4)                # oszlopok (tól-ig) amik üresek
HOLE_R = (3, 6)                # sorok
DICT = cv2.aruco.DICT_4X4_100

grid_w = (COLS - 1) * PITCH + MARK
grid_h = (ROWS - 1) * PITCH + MARK
u_off = (SHEET_W - grid_w) / 2
v_off = (SHEET_H - grid_h) / 2
u0 = u_off + (HOLE_C[0] * PITCH + (HOLE_C[1] * PITCH + MARK)) / 2 - 0  # lap-közép (oszlop)
# a lyuk szabad területének közepe:
free_u0 = u_off + (HOLE_C[0] - 1) * PITCH + MARK
free_u1 = u_off + (HOLE_C[1] + 1) * PITCH
free_v0 = v_off + (HOLE_R[0] - 1) * PITCH + MARK
free_v1 = v_off + (HOLE_R[1] + 1) * PITCH
cu, cv_ = (free_u0 + free_u1) / 2, (free_v0 + free_v1) / 2

dic = cv2.aruco.getPredefinedDictionary(DICT)
img = np.full((int(SHEET_H * PX), int(SHEET_W * PX)), 255, np.uint8)
markers = []
mid = 0
for r in range(ROWS):
    for c in range(COLS):
        if HOLE_C[0] <= c <= HOLE_C[1] and HOLE_R[0] <= r <= HOLE_R[1]:
            continue
        u = u_off + c * PITCH
        v = v_off + r * PITCH
        side = int(round(MARK * PX))
        m = cv2.aruco.generateImageMarker(dic, mid, side, borderBits=1)
        x, y = int(round(u * PX)), int(round(v * PX))
        img[y:y + side, x:x + side] = m
        # világ-koordináták (mm): X=u-cu, Y=-(v-cv)
        corners = [(u, v), (u + MARK, v), (u + MARK, v + MARK), (u, v + MARK)]
        markers.append({"id": mid, "corners": [[round(a - cu, 3), round(-(b - cv_), 3), 0.0] for a, b in corners]})
        mid += 1

pil = Image.fromarray(img).convert("RGB")
d = ImageDraw.Draw(pil)
try:
    f1 = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 30)
    f2 = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 24)
except Exception:
    f1 = f2 = ImageFont.load_default()
d.text((u_off * PX, 4 * PX), "3D szkenner jelölőlap – NYOMTASD 100%-OS MÉRETBEN (A4, ne 'oldalhoz igazítva')", fill=(0, 0, 0), font=f2)
# 100 mm-es ellenőrző vonal alul
bx0 = int(u_off * PX); by = int((SHEET_H - 14) * PX)
d.line([(bx0, by), (bx0 + int(100 * PX), by)], fill=(0, 0, 0), width=6)
d.line([(bx0, by - 20), (bx0, by + 20)], fill=(0, 0, 0), width=6)
d.line([(bx0 + int(100 * PX), by - 20), (bx0 + int(100 * PX), by + 20)], fill=(0, 0, 0), width=6)
d.text((bx0 + int(105 * PX), by - 18), "ez a vonal pontosan 100 mm legyen", fill=(0, 0, 0), font=f2)
d.text((bx0, by + 24), "A tárgyat az üres téglalap közepére tedd (kb. 84 × 110 mm).", fill=(0, 0, 0), font=f2)
# a tárgyhely halvány keret
d.rectangle([free_u0 * PX, free_v0 * PX, free_u1 * PX, free_v1 * PX], outline=(170, 170, 170), width=3)

os.makedirs(OUT, exist_ok=True)
pil.save(os.path.join(OUT, "board_a4.png"))
pil.save(os.path.join(OUT, "board_a4.pdf"), resolution=PX * 25.4)
meta = {
    "dictionary": "DICT_4X4_100", "markerMm": MARK, "pitchMm": PITCH,
    "sheetMm": [SHEET_W, SHEET_H], "pxPerMm": PX,
    "freeAreaMm": [round(free_u1 - free_u0, 2), round(free_v1 - free_v0, 2)], "originUV": [cu, cv_],
    "markers": markers,
}
json.dump(meta, open(os.path.join(OUT, "board.json"), "w"))
print("markers:", len(markers), "free area mm:", meta["freeAreaMm"], "png:", pil.size)

# 4 px/mm-es szürke referencia a szegmentáláshoz (0 = érvénytelen, ezért az értékek 8..255)
ref = cv2.resize(img, (int(SHEET_W * 4), int(SHEET_H * 4)), interpolation=cv2.INTER_AREA)
ref = (8 + ref.astype(np.float32) * (247.0 / 255.0)).astype(np.uint8)
open(os.path.join(OUT, "board_ref.pgm"), "wb").write(b"P5 %d %d 255\n" % (ref.shape[1], ref.shape[0]) + ref.tobytes())
