"""A rekonstrukció összevetése az ismert tesztobjektummal: térfogat-IoU, felület-eltérés (mm)."""
import sys, os, json, numpy as np
sys.path.insert(0, os.path.dirname(__file__))
import gtobj
run = sys.argv[1] if len(sys.argv) > 1 else "out/run"
g = json.load(open(f"{run}/grid.json")); nx, ny, nz, dx = g["nx"], g["ny"], g["nz"], g["dx"]; mn = g["min"]
field = np.fromfile(f"{run}/field.bin", np.float32).reshape(nz, ny, nx)
X, Y, Z = np.meshgrid(mn[0] + dx * np.arange(nx), mn[1] + dx * np.arange(ny), mn[2] + dx * np.arange(nz), indexing="ij")
P = np.stack([X, Y, Z], -1).reshape(-1, 3)
inner = np.zeros((nx, ny, nz), bool); inner[1:-1, 1:-1, 1:-2] = True
gt = (gtobj.sdf(P).reshape(nx, ny, nz) < 0) & (Z >= 0)
rec = np.transpose(field, (2, 1, 0)) > 0
m = inner
inter = (gt & rec & m).sum(); uni = ((gt | rec) & m).sum()
print(f"térfogat-IoU: {inter/uni:.3f}  (igazi {gt[m].sum()*dx**3:.0f} mm3, rekonstruált {rec[m].sum()*dx**3:.0f} mm3)")
# háló-csúcsok távolsága az igazi felülettől
V = []
for line in open(f"{run}/model.obj"):
    if line.startswith("v "): V.append([float(x) for x in line.split()[1:4]])
V = np.array(V); d = np.abs(gtobj.sdf(V))
print(f"felület-eltérés mm: átlag {d.mean():.2f}, medián {np.median(d):.2f}, 90% {np.percentile(d,90):.2f}, max {d.max():.2f}")
# a vizuális burok elvi korlátja: a tényleges alak és a mért különbsége hol van
miss = (gt & ~rec & m).sum()*dx**3; extra = (rec & ~gt & m).sum()*dx**3
print(f"hiányzó térfogat {miss:.0f} mm3, felesleges térfogat {extra:.0f} mm3")
