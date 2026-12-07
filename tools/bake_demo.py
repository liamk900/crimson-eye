"""Bake the native eye's textures for the browser demo. Run with the project requirements."""
import json
from pathlib import Path
import sys

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from python_globe import Globe, IRIS_RADIUS, smoothstep
from python_scene import Scene

OUT = ROOT / "web" / "textures"
OUT.mkdir(parents=True, exist_ok=True)
globe, scene = Globe(), Scene()
blue = (ROOT / "github_blue_eye.py").is_file()


def save(name, image, options=()):
    if not cv2.imwrite(str(OUT / name), image, list(options)):
        raise OSError(OUT / name)


# Store the unlit globe in polar coordinates. The canvas renderer rotates
# this surface, shifts the pupil boundary, then adds view-dependent light.
h, w = 640, 1024
polar = np.linspace(0, np.pi, h, dtype=np.float32)[:, None]
turn = np.broadcast_to(np.arange(w, dtype=np.float32) / w, (h, w))
angle = (turn * 512).astype(np.intp)
radius = np.sin(polar) / (IRIS_RADIUS * globe.limb_shape[angle])
edge = .47 * globe.pupil_shape[angle]
fraction = np.clip((radius - edge) / (1 - edge), 0, 1)
detail = cv2.remap(globe.fibers, turn * 512, fraction * 127, cv2.INTER_LINEAR,
                   borderMode=cv2.BORDER_WRAP)
fiber, relief = detail.transpose(2, 0, 1)
iris = (1 - smoothstep(.991, 1.016, radius)) * (polar < np.pi / 2)
pupil = 1 - smoothstep(edge - .014, edge + .014, radius)
tone = (1.08 - .07 * fiber) * relief * (.78 + .22 * smoothstep(0, .12, fraction))
tone *= 1 - .97 * smoothstep(.944, .981, radius)
tone += (.008 - tone) * pupil
light = .99 + (tone - .99) * iris
ink = fiber
if blue:
    collar = np.exp(-((fraction - .27) / .20)**2)
    ink = np.clip(.23 + .36 * fraction + .55 * fiber - .24 * collar, 0, 1)
ink = ink + (.16 - ink) * pupil
tint = np.clip(np.rint((.025 + (ink - .025) * iris) * 23), 0, 23).astype(int)
# The middle bit of @'s first row is a solid stroke in the original tile ramp.
color = globe.tiles[47, tint, 0, 0, 2] * light[:, :, None]
vessels = cv2.resize(globe.vessels, (w, h), interpolation=cv2.INTER_AREA) / 255
dye = (.19, .62, .86) if blue else (.72, .90, .21)
color *= 1 - (vessels * (1 - iris))[:, :, None] * np.array(dye)
save("globe.png", np.uint8(np.clip(color, 0, 255)))

# The glyph strokes stay aligned to the screen, just as in the desktop renderer.
tiles = globe.tiles[47, 0, :, :, :, 1].astype(float)
strokes = np.uint8(255 * tiles / tiles.max())
mask = strokes[globe.glyph].transpose(0, 2, 1, 3).reshape(scene.skin.shape)
save("glyphs.png", mask)
for region, gain in scene.corner_shadows:
    for plate in (scene.rim, scene.closed):
        corner = plate[region]
        cv2.multiply(corner, gain, dst=corner, scale=1 / 255)
rim = cv2.cvtColor(scene.rim, cv2.COLOR_BGR2BGRA)
rim[:, :, 3] = 255 * scene.skin
save("rim.webp", rim, (cv2.IMWRITE_WEBP_QUALITY, 89))
save("closed.webp", scene.closed, (cv2.IMWRITE_WEBP_QUALITY, 89))
field = scene.field[:scene.field.shape[0] // 2, :scene.field.shape[1] // 2]
save("drift.webp", cv2.resize(field, None, fx=.5, fy=.5, interpolation=cv2.INTER_AREA),
     (cv2.IMWRITE_WEBP_QUALITY, 90))
samples = scene.lid_samples
bounds = np.column_stack((scene.x[samples], scene.top[samples], scene.bottom[samples]))
(OUT / "aperture.json").write_text(json.dumps(bounds.round(1).tolist(), separators=(",", ":")) + "\n",
                                   encoding="utf-8", newline="\n")
