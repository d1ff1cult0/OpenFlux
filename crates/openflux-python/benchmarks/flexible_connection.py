"""Draws the figure of the guide on flexible connections; takes about three minutes.

    python crates/openflux-python/benchmarks/flexible_connection.py

The numbers come from the Python blocks of the guide itself. Needs simbench and matplotlib.
"""

import logging
import re
import warnings
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

GUIDES = Path(__file__).parents[3] / "content/learn/guides"

warnings.filterwarnings("ignore")
logging.disable(logging.CRITICAL)
fonts = ["Archivo", "Arial", "Liberation Sans", "DejaVu Sans"]
plt.rcParams.update({"font.family": "sans-serif", "font.sans-serif": fonts, "font.size": 11})
plt.rcParams.update({"svg.fonttype": "none", "svg.hashsalt": "openflux"})

guide = (GUIDES / "chapters/flexible-connection.md").read_text(encoding="utf-8")
names = {}
exec("\n".join(re.findall(r"^```python\n(.*?)^```", guide, re.M | re.S)), names)  # noqa: S102
sizes = range(1, 121)
lost = [names["year"](size)["lost %"] for size in sizes]
firm = names["limit"].min()

fig, ax = plt.subplots(figsize=(7.2, 3.7), layout="constrained")
ax.plot(sizes, lost, color="#0a3f3b", lw=2)
ax.axvline(firm, color="#b3261e", ls="--", lw=1.3)
ax.annotate(f"fits in every hour: {firm:.0f} MW", (firm, 27), xytext=(8, 0), textcoords="offset points", color="#b3261e")
for size, where in ((30, (22, -3)), (60, (8, -14)), (100, (6, -16))):
    ax.plot([size], [lost[size - 1]], "o", color="#0a3f3b", ms=6)
    ax.annotate(f"{size} MW: {lost[size - 1]:.1f} %", (size, lost[size - 1]), xytext=where, textcoords="offset points")
ax.set(xlim=(0, 120), ylim=(0, 32), xlabel="size of the wind farm (MW)", ylabel="energy lost (%)")
ax.spines[["top", "right"]].set_visible(False)
fig.savefig(GUIDES / "figures/flexible-connection.svg", metadata={"Date": None})
