"""Szintetikus felvételek: a tesztobjektum a jelölőlapon, N kameranézetből. Kimenet: out/synth/*.jpg + truth.json"""
import sys, os, json, time
import numpy as np, cv2
sys.path.insert(0, os.path.dirname(__file__))
import gtobj

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "out", "synth")
NV = int(sys.argv[2]) if len(sys.argv) > 2 else 40
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 7
W, H, F = 1280, 960, 1050.0
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(SEED)
board = json.load(open(os.path.join(ROOT, "docs", "board.json")))
CU, CV = board["originUV"]
PX = board["pxPerMm"]
sheet = cv2.imread(os.path.join(ROOT, "docs", "board_a4.png"), 0).astype(np.float32)
SW, SH = board["sheetMm"]
paper = 18.0 + sheet / 255.0 * 227.0

def lookat(C, T, roll):
    fwd = (T - C); fwd /= np.linalg.norm(fwd)
    right = np.cross(fwd, [0, 0, 1.0]); right /= np.linalg.norm(right)
    down = np.cross(fwd, right)
    c, s = np.cos(roll), np.sin(roll)
    right, down = c * right + s * down, -s * right + c * down
    R = np.stack([right, down, fwd])
    return R, -R @ C

def render(R, t):
    C = -R.T @ t
    xs, ys = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
    d_cam = np.stack([(xs - W / 2) / F, (ys - H / 2) / F, np.ones_like(xs)], -1).reshape(-1, 3)
    d = d_cam @ R  # = R^T d
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    img = np.zeros((H * W, 3), np.float32)
    # --- sík (asztal + lap)
    tp = np.full(len(d), np.inf, np.float32)
    ok = d[:, 2] < -1e-6
    tp[ok] = -C[2] / d[ok, 2]
    hit = C + d * tp[:, None]
    X, Y = hit[:, 0], hit[:, 1]
    u, v = X + CU, -Y + CV
    inside = ok & (u >= 0) & (u < SW) & (v >= 0) & (v < SH)
    table = np.zeros((len(d), 3), np.float32)
    wood = 0.5 + 0.5 * np.sin(0.09 * np.nan_to_num(X) + 3 * np.sin(0.035 * np.nan_to_num(Y)))
    table[:] = (np.stack([150 + 0 * wood, 108 + 0 * wood, 70 + 0 * wood], -1) * (0.85 + 0.3 * wood[:, None]))
    img[:] = table
    mx = (np.where(inside, u, 0) * PX).astype(np.float32).reshape(H, W)
    my = (np.where(inside, v, 0) * PX).astype(np.float32).reshape(H, W)
    pv = cv2.remap(paper, mx, my, cv2.INTER_LINEAR).reshape(-1)
    img[inside] = np.stack([pv[inside] * 1.0, pv[inside] * 0.985, pv[inside] * 0.95], -1)
    # lágy árnyék a tárgy körül a síkon
    near = ok & (np.hypot(X, Y) < 70)
    if near.any():
        P = np.stack([X[near], Y[near], np.full(near.sum(), 2.0)], -1)
        dd = np.maximum(gtobj.sdf(P), 0)
        img[near] *= (1 - 0.5 * np.exp(-dd / 7.0))[:, None]
    # --- tárgy (sphere tracing a befoglaló gömbön belül)
    objmask = np.zeros(len(d), bool)
    oc = C - gtobj.BOUND_C
    b = d @ oc
    cdisc = oc @ oc - gtobj.BOUND_R ** 2
    disc = b * b - cdisc
    cand = np.where(disc > 0)[0]
    if len(cand):
        t0 = -b[cand] - np.sqrt(disc[cand])
        t = np.maximum(t0, 0).astype(np.float64)
        dc = d[cand].astype(np.float64)
        alive = np.ones(len(cand), bool); hitm = np.zeros(len(cand), bool)
        for _ in range(70):
            idx = np.where(alive)[0]
            if not len(idx): break
            p = C + dc[idx] * t[idx, None]
            s = gtobj.sdf(p)
            h = s < 0.03
            hitm[idx[h]] = True
            alive[idx[h]] = False
            t[idx] += np.maximum(s, 0.02)
            alive[idx[t[idx] > t0[idx] + 2 * gtobj.BOUND_R]] = False
        hi = np.where(hitm & (t < tp[cand]))[0]
        if len(hi):
            p = C + dc[hi] * t[hi, None]
            e = 0.05
            g = np.stack([gtobj.sdf(p + np.array(a) * e) - gtobj.sdf(p - np.array(a) * e) for a in ((1, 0, 0), (0, 1, 0), (0, 0, 1))], -1)
            n = g / (np.linalg.norm(g, axis=1, keepdims=True) + 1e-9)
            L = np.array([0.4, 0.3, 0.86]); L /= np.linalg.norm(L)
            lam = np.clip(n @ L, 0, 1)
            col = gtobj.colors(p) * (0.42 + 0.58 * lam)[:, None] + 18 * lam[:, None] ** 20
            img[cand[hi]] = col
            objmask[cand[hi]] = True
    img = img.reshape(H, W, 3)
    return img, objmask.reshape(H, W)

frames = []
t_start = time.time()
for i in range(NV):
    az = np.deg2rad(i * 360.0 / NV + rng.uniform(-4, 4))
    el = np.deg2rad([28, 48, 68][i % 3] + rng.uniform(-4, 4))
    dist = rng.uniform(270, 340)
    T = np.array([0, 0, 16.0]) + rng.uniform(-4, 4, 3) * np.array([1, 1, 0.5])
    C = T + dist * np.array([np.cos(el) * np.cos(az), np.cos(el) * np.sin(az), np.sin(el)])
    R, t = lookat(C, T, np.deg2rad(rng.uniform(-4, 4)))
    img, om = render(R, t)
    img = cv2.GaussianBlur(img, (0, 0), 0.8) + rng.normal(0, 2.0, img.shape).astype(np.float32)
    img = np.clip(img, 0, 255).astype(np.uint8)[:, :, ::-1]
    name = f"f{i:03d}.jpg"
    cv2.imwrite(os.path.join(OUT, name), img, [cv2.IMWRITE_JPEG_QUALITY, 88])
    open(os.path.join(OUT, f'm{i:03d}.pgm'), 'wb').write(b'P5 %d %d 255\n' % (W, H) + (om.astype(np.uint8) * 255).tobytes())
    frames.append({"file": name, "R": R.reshape(-1).tolist(), "t": t.tolist(), "C": C.tolist()})
    print(f"{i+1}/{NV} {time.time()-t_start:.0f}s", end="\r", flush=True)
json.dump({"W": W, "H": H, "f": F, "frames": frames, "seed": SEED}, open(os.path.join(OUT, "truth.json"), "w"))
print("\nkész", OUT)
