"""Ismert alakú tesztobjektum (játékautó-szerű), SDF + színek. Egységek: mm, a lapon (z=0) áll."""
import numpy as np
ROT = np.deg2rad(25.0)
_c, _s = np.cos(ROT), np.sin(ROT)
RZ_INV = np.array([[_c, _s, 0], [-_s, _c, 0], [0, 0, 1]])  # világ -> lokális

def _rbox(p, c, h, r):
    q = np.abs(p - c) - (np.asarray(h) - r)
    return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(np.max(q, axis=-1), 0) - r

def _cylY(p, c, r, hw):
    q = p - c
    return np.maximum(np.hypot(q[..., 0], q[..., 2]) - r, np.abs(q[..., 1]) - hw)

def parts(P):
    """Minden alkotóelem előjeles távolsága; P: (n,3) világkoordináta. Visszatér (n,k)."""
    p = P @ RZ_INV.T
    ds = [_rbox(p, np.array([0, 0, 14.0]), [30, 13, 8], 4.0),        # karosszéria
          _rbox(p, np.array([-4, 0, 26.0]), [14, 10, 6], 3.0)]       # fülke
    for sx in (-19, 19):
        for sy in (-15, 15):
            ds.append(_cylY(p, np.array([sx, sy, 7.0]), 7.0, 3.0))   # kerekek
    return np.stack(ds, axis=-1), p

def sdf(P):
    return parts(P)[0].min(axis=-1)

def colors(P):
    d, p = parts(P)
    k = d.argmin(axis=-1)
    col = np.empty((len(P), 3), np.float32)
    col[:] = (200, 30, 30)                                   # piros karosszéria
    col[k == 1] = (30, 60, 170)                              # kék fülke
    col[k >= 2] = (25, 25, 25)                               # fekete kerék
    stripe = (k == 0) & (np.abs(p[:, 1]) < 4.0) & (p[:, 2] > 18)
    col[stripe] = (245, 235, 60)                             # sárga csík
    return col  # RGB

BOUND_C = np.array([0, 0, 20.0]); BOUND_R = 52.0
