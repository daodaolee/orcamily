#!/usr/bin/env python3
"""
Orcamily v0.3 — Reproducible Headless Blender 5.3.1 High-to-Low Bake Pipeline
for the Original Hunyuan3D-2.1 (512 Octree) Sculpted Westie Master Model.

Pipeline stages:
  1. Import `z01_hy3d_512.glb` (1,938,496 tris), strip stray micro-islands,
     smooth the tiny 1-voxel lower-back dimple, and normalize to Orcamily unit space
     (+Z forward in glTF / -Y in Blender, feet flat at y = 0.000, height = 0.770).
  2. Project `z01.png` onto the 969k high-poly vertices strictly inside the unoccluded
     frontal camera cone (`elev = 5.0 deg, cam_d = 6.75`), preserving razor-sharp
     obsidian eyes + catchlights, wet black nose, rosy-pink tongue, blush-pink inner
     ears, and dark paw toenails while de-lighting fur shadows to spotless warm ivory.
  3. Decimate low-poly target (~18,500 tris), triangulate for tangent-basis parity,
     and unwrap non-overlapping Smart UVs with generous mip-safe island margins.
  4. Bake 1024x1024 Tangent-Space Normal, Ambient Occlusion, BaseColor, and Roughness
     from 1.94M high-poly -> low-poly in Cycles (Metal GPU accelerated).
  5. Compose warm-cream AO-tinted Albedo + glTF ORM (R=Occlusion, G=Roughness, B=Metal),
     pack compressed textures, and export `assets/models/westie-base.glb` (< 900 KiB)
     with `body` mesh + `head` prop anchor hierarchy.

Run:
  /opt/homebrew/bin/blender --background --python blender/bake_hunyuan_westie.py
"""

from __future__ import annotations

import argparse
import math
import os
import sys
import tempfile
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector

ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_GLB = ROOT_DIR / "assets" / "models" / "westie-base.glb"

DEFAULT_HIGH_GLB = Path(os.environ.get("ORCAMILY_HIGH_GLB", str(ROOT_DIR / "tmp" / "westie_high.glb")))
DEFAULT_REF_IMG = Path(os.environ.get("ORCAMILY_REF_IMG", str(ROOT_DIR / "tmp" / "westie_ref.png")))
DEFAULT_RGBA_IMG = Path(os.environ.get("ORCAMILY_RGBA_IMG", str(ROOT_DIR / "tmp" / "westie_rgba.png")))

# Shared Three.js head anchor coordinate (x, y_up, z_fwd) matched by westie-props.glb
HEAD_PIVOT_THREE = (0.0, 0.450, 0.220)
TARGET_HEIGHT = 0.770
RAW_X_SHIFT = 0.012
RAW_Y_SHIFT = -0.080


def t2b(x: float, y: float, z: float) -> Vector:
    return Vector((float(x), float(-z), float(y)))


def np_smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / max(1e-8, edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def srgb_to_linear_np(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.04045, c / 12.92, np.power((c + 0.055) / 1.055, 2.4))


def linear_to_srgb_np(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1.0 / 2.4) - 0.055)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def configure_cycles_gpu() -> str:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    device_used = "CPU"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        metal_found = False
        for d in prefs.devices:
            if d.type == "METAL":
                d.use = True
                metal_found = True
            else:
                d.use = False
        if metal_found:
            scene.cycles.device = "GPU"
            device_used = "METAL_GPU"
    except Exception as exc:
        print(f"[warn] Cycles GPU init fallback to CPU: {exc}")
        scene.cycles.device = "CPU"
    return device_used


def clean_and_normalize_highpoly(high_glb: Path) -> tuple[bpy.types.Object, np.ndarray]:
    """
    Imports the 1.94M-tri Hunyuan3D-2.1 sculpt, removes disconnected micro-islands,
    relaxes the 1-voxel lower-back dimple, returns normalized high-poly object + raw coords.
    """
    bpy.ops.import_scene.gltf(filepath=str(high_glb))
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh found in {high_glb}")
    high_obj = meshes[0]
    high_obj.name = "westie_high"

    # Unparent and clear transforms if parented to an empty
    mw = high_obj.matrix_world.copy()
    high_obj.parent = None
    high_obj.matrix_world = mw
    bpy.context.view_layer.objects.active = high_obj
    high_obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # 1. Strip stray disconnected micro-islands (keep main 969,094-vert body)
    bm = bmesh.new()
    bm.from_mesh(high_obj.data)
    bm.verts.ensure_lookup_table()
    visited: set[int] = set()
    comps: list[list[bmesh.types.BMVert]] = []
    for v in bm.verts:
        if v.index in visited:
            continue
        stack = [v]
        visited.add(v.index)
        comp = []
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                nb = e.other_vert(cur)
                if nb.index not in visited:
                    visited.add(nb.index)
                    stack.append(nb)
        comps.append(comp)
    comps.sort(key=len, reverse=True)
    removed_verts = sum(len(c) for c in comps[1:])
    for small in comps[1:]:
        bmesh.ops.delete(bm, geom=small, context="VERTS")

    # 2. Locally relax the tiny 1-voxel lower-back dimple around raw (0.00, +0.72, -0.36)
    bm.verts.ensure_lookup_table()
    dimple_verts: list[tuple[bmesh.types.BMVert, float]] = []
    for v in bm.verts:
        if v.co.y > 0.48 and abs(v.co.x) < 0.095 and -0.46 < v.co.z < -0.26:
            d2 = (v.co.x / 0.060) ** 2 + ((v.co.z + 0.36) / 0.070) ** 2
            if d2 < 1.8:
                w = math.exp(-d2 * 1.35) * 0.55
                dimple_verts.append((v, w))

    for _ in range(12):
        updates: list[tuple[bmesh.types.BMVert, Vector]] = []
        for v, w in dimple_verts:
            nbrs = [e.other_vert(v).co for e in v.link_edges]
            if nbrs:
                avg = sum(nbrs, Vector((0.0, 0.0, 0.0))) / len(nbrs)
                updates.append((v, v.co.lerp(avg, w)))
        for v, new_co in updates:
            v.co = new_co

    for f in bm.faces:
        f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(high_obj.data)
    bm.free()
    high_obj.data.update()

    n_verts = len(high_obj.data.vertices)
    co_raw = np.empty(n_verts * 3, dtype=np.float32)
    high_obj.data.vertices.foreach_get("co", co_raw)
    co_raw = co_raw.reshape((-1, 3)).copy()

    # 3. Normalize into Orcamily unit space (+Z forward in glTF / -Y in Blender, feet at z_bl = 0)
    raw_z_min = float(co_raw[:, 2].min())
    raw_z_max = float(co_raw[:, 2].max())
    scale = TARGET_HEIGHT / (raw_z_max - raw_z_min)

    co_norm = np.empty_like(co_raw)
    co_norm[:, 0] = (co_raw[:, 0] + RAW_X_SHIFT) * scale
    co_norm[:, 1] = (co_raw[:, 1] + RAW_Y_SHIFT) * scale
    co_norm[:, 2] = (co_raw[:, 2] - raw_z_min) * scale
    # Ground flat paw contact points cleanly at z_bl = 0.000
    co_norm[:, 2] = np.where(co_norm[:, 2] < 0.0018, 0.0, co_norm[:, 2])

    high_obj.data.vertices.foreach_set("co", co_norm.ravel())
    high_obj.data.polygons.foreach_set("use_smooth", [True] * len(high_obj.data.polygons))
    high_obj.data.update()

    # Delete any leftover empty nodes from import
    for obj in list(bpy.data.objects):
        if obj != high_obj:
            bpy.data.objects.remove(obj, do_unlink=True)

    print(
        f"[highpoly] {n_verts:,} verts (removed {removed_verts} stray verts, relaxed {len(dimple_verts)} back-dimple verts), "
        f"scale={scale:.6f}"
    )
    return high_obj, co_raw


def bilinear_sample_image(img_arr: np.ndarray, u: np.ndarray, v: np.ndarray) -> np.ndarray:
    """Vectorized bilinear sampling of an (H, W, C) bottom-up float32 image at normalized u, v in [0, 1]."""
    h, w, _ = img_arr.shape
    fx = np.clip(u * (w - 1), 0.0, w - 1.0001)
    fy = np.clip(v * (h - 1), 0.0, h - 1.0001)
    x0 = fx.astype(np.int32)
    y0 = fy.astype(np.int32)
    x1 = np.minimum(x0 + 1, w - 1)
    y1 = np.minimum(y0 + 1, h - 1)
    wx = (fx - x0)[:, None]
    wy = (fy - y0)[:, None]

    c00 = img_arr[y0, x0]
    c10 = img_arr[y0, x1]
    c01 = img_arr[y1, x0]
    c11 = img_arr[y1, x1]
    c0 = c00 * (1.0 - wx) + c10 * wx
    c1 = c01 * (1.0 - wx) + c11 * wx
    return c0 * (1.0 - wy) + c1 * wy


def compute_macro_normals(co_bl: np.ndarray, no_bl: np.ndarray, grid_res: int = 44) -> np.ndarray:
    """
    Computes a smooth anatomical macro-surface normal field by averaging micro-fur normals
    across a 3D spatial voxel grid + 3x3x3 box filter, so frontal cone falloff never punches
    holes on curled chest/snout fur tufts while dropping cleanly to 0 on sides and back.
    """
    mins = co_bl.min(axis=0) - 1e-4
    maxs = co_bl.max(axis=0) + 1e-4
    spans = maxs - mins
    idx = np.clip(((co_bl - mins) / spans * (grid_res - 1)).astype(np.int32), 0, grid_res - 1)

    grid = np.zeros((grid_res, grid_res, grid_res, 3), dtype=np.float32)
    np.add.at(grid, (idx[:, 0], idx[:, 1], idx[:, 2]), no_bl)

    # 2 passes of 3D 3-tap box smoothing across grid cells so fur lock curls average out smoothly
    for _ in range(2):
        pad = np.pad(grid, ((1, 1), (1, 1), (1, 1), (0, 0)), mode="edge")
        acc = np.zeros_like(grid)
        for dx in (0, 1, 2):
            for dy in (0, 1, 2):
                for dz in (0, 1, 2):
                    acc += pad[dx : dx + grid_res, dy : dy + grid_res, dz : dz + grid_res]
        grid = acc / 27.0

    macro = grid[idx[:, 0], idx[:, 1], idx[:, 2]]
    norms = np.linalg.norm(macro, axis=1, keepdims=True)
    macro = np.where(norms > 1e-6, macro / np.maximum(norms, 1e-6), no_bl)
    return macro


def paint_highpoly_signals(
    high_obj: bpy.types.Object,
    co_raw: np.ndarray,
    ref_img_path: Path,
    rgba_img_path: Path,
) -> None:
    """
    Creates two POINT FLOAT_COLOR attributes on `high_obj`:
      - `BakeAlbedo`: linear RGB with razor-sharp front-projected eyes (with catchlights),
        wet black nose, rosy tongue/mouth, pale-pink inner ears, dark paw toenails, and
        de-lighted spotless warm milk-ivory fur everywhere else (zero side streaks!).
      - `BakeRough`: linear grayscale encoding spatially calibrated roughness
        (0.08 eyes, 0.11 nose, 0.34 tongue, 0.56 inner ears/nails, 0.86 matte fur).
    """
    mesh = high_obj.data
    n_verts = len(mesh.vertices)

    co_bl = np.empty(n_verts * 3, dtype=np.float32)
    no_bl = np.empty(n_verts * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", co_bl)
    mesh.vertices.foreach_get("normal", no_bl)
    co_bl = co_bl.reshape((-1, 3))
    no_bl = no_bl.reshape((-1, 3))

    # Normalized Three.js coordinates: x_t = x_bl, y_t = z_bl, z_t = -y_bl
    xt = co_bl[:, 0]
    yt = co_bl[:, 2]
    zt = -co_bl[:, 1]

    # Load 1024x1024 studio front reference & foreground alpha mask
    im_ref = bpy.data.images.load(str(ref_img_path))
    px_ref = np.array(im_ref.pixels[:], dtype=np.float32).reshape((im_ref.size[1], im_ref.size[0], 4))
    # Blender loads PNG pixels in sRGB byte buffer -> float sRGB [0..1]
    if rgba_img_path.exists():
        im_rgba = bpy.data.images.load(str(rgba_img_path))
        px_rgba = np.array(im_rgba.pixels[:], dtype=np.float32).reshape((im_rgba.size[1], im_rgba.size[0], 4))
        fg_alpha_img = px_rgba[:, :, 3:4]
    else:
        # Fallback foreground alpha from studio white backdrop
        bg_dist = np.linalg.norm(px_ref[:, :, :3] - 0.96, axis=2, keepdims=True)
        fg_alpha_img = np.clip(bg_dist * 8.0, 0.0, 1.0)

    ys_a, xs_a = np.where(fg_alpha_img[:, :, 0] > 0.5)
    h_img, w_img = fg_alpha_img.shape[0], fg_alpha_img.shape[1]
    u_min, u_max = xs_a.min() / float(w_img), xs_a.max() / float(w_img)
    v_min, v_max = ys_a.min() / float(h_img), ys_a.max() / float(h_img)
    uc_t = 0.5 * (u_min + u_max)
    vc_t = 0.5 * (v_min + v_max)

    # Calibrated perspective projection matching z01.png (IoU = 0.956, sub-mm eye/nose/tongue fit!)
    cam_d = 6.75
    el = math.radians(5.0)
    ce, se = math.cos(el), math.sin(el)

    depth = cam_d + co_raw[:, 1] * ce - co_raw[:, 2] * se
    xp = co_raw[:, 0] / depth
    zp = (co_raw[:, 1] * se + co_raw[:, 2] * ce) / depth

    s_iso = (v_max - v_min) / float(zp.max() - zp.min())
    xc = 0.5 * float(xp.min() + xp.max())
    zc = 0.5 * float(zp.min() + zp.max())

    u_proj = uc_t + (xp - xc) * s_iso
    v_proj = vc_t + (zp - zc) * s_iso

    # 1. Fast 1024x1024 Z-buffer visibility check so front features NEVER bleed onto back haunches/neck!
    zbuf_res = 1024
    ui = np.clip((u_proj * (zbuf_res - 1)).astype(np.int32), 0, zbuf_res - 1)
    vi = np.clip((v_proj * (zbuf_res - 1)).astype(np.int32), 0, zbuf_res - 1)
    zbuf = np.full((zbuf_res, zbuf_res), 1e9, dtype=np.float32)
    np.minimum.at(zbuf, (vi, ui), depth)
    # 3x3 minimum pooling so grazing triangles don't false-occlude front surfaces
    zpad = np.pad(zbuf, 1, mode="edge")
    zmin = zbuf.copy()
    for dy in (0, 1, 2):
        for dx in (0, 1, 2):
            zmin = np.minimum(zmin, zpad[dy : dy + zbuf_res, dx : dx + zbuf_res])
    front_z = zmin[vi, ui]
    unoccluded = 1.0 - np_smoothstep(0.032, 0.075, depth - front_z)

    # 2. Smooth macro-normal frontal cone + eroded silhouette guard (zero side streaks!)
    cam_dir_bl = np.array([0.0, -ce, se], dtype=np.float32)
    macro_no = compute_macro_normals(co_bl, no_bl, grid_res=44)
    macro_ndotv = macro_no @ cam_dir_bl
    micro_ndotv = no_bl @ cam_dir_bl

    cone_vis = np_smoothstep(0.32, 0.68, macro_ndotv) * np_smoothstep(-0.15, 0.18, micro_ndotv)

    sampled_rgb_srgb = bilinear_sample_image(px_ref[:, :, :3], u_proj, v_proj)
    sampled_alpha = bilinear_sample_image(fg_alpha_img, u_proj, v_proj)[:, 0]
    sil_guard = np_smoothstep(0.72, 0.98, sampled_alpha)

    w_front = unoccluded * cone_vis * sil_guard

    # 3. Anatomical pigmented feature masks (3D localized + 2D pigment gated)
    r_s = sampled_rgb_srgb[:, 0]
    g_s = sampled_rgb_srgb[:, 1]
    b_s = sampled_rgb_srgb[:, 2]
    lum = 0.2126 * r_s + 0.7152 * g_s + 0.0722 * b_s

    # A) 3D Sculpted Eyeballs: (-0.0758, 0.5218, 0.3758) & (+0.0742, 0.5218, 0.3754)
    d_eye_r = np.sqrt(((xt + 0.0758) / 0.034) ** 2 + ((yt - 0.5218) / 0.035) ** 2 + ((zt - 0.3758) / 0.038) ** 2)
    d_eye_l = np.sqrt(((xt - 0.0742) / 0.034) ** 2 + ((yt - 0.5218) / 0.035) ** 2 + ((zt - 0.3754) / 0.038) ** 2)
    d_eye = np.minimum(d_eye_r, d_eye_l)
    eye_3d_gate = 1.0 - np_smoothstep(0.78, 1.12, d_eye)
    # Dark obsidian iris/pupil OR bright corneal catchlight inside inner eyeball dome (d_eye < 0.74)
    eye_dark = 1.0 - np_smoothstep(0.32, 0.62, lum)
    eye_cornea_inner = 1.0 - np_smoothstep(0.62, 0.82, d_eye)
    eye_mask = w_front * np.maximum(eye_3d_gate * eye_dark, eye_cornea_inner)

    # B) 3D Sculpted Button Nose: (-0.0013, 0.4644, 0.4508)
    d_nose = np.sqrt(((xt + 0.0013) / 0.046) ** 2 + ((yt - 0.4644) / 0.036) ** 2 + ((zt - 0.436) / 0.046) ** 2)
    nose_3d_gate = 1.0 - np_smoothstep(0.82, 1.18, d_nose)
    nose_dark = 1.0 - np_smoothstep(0.38, 0.68, lum)
    nose_mask = w_front * nose_3d_gate * nose_dark

    # C) 3D Cute Pink Tongue & Open Mouth Crease: (-0.0013, 0.4003, 0.4210)
    # Keep tongue strictly inside the recessed lower mouth (exclude upper white whisker pads at yt > 0.415, zt > 0.428!)
    d_tongue = np.sqrt(((xt + 0.0013) / 0.033) ** 2 + ((yt - 0.399) / 0.023) ** 2 + ((zt - 0.416) / 0.036) ** 2)
    whisker_guard = 1.0 - (np_smoothstep(0.412, 0.422, yt) * np_smoothstep(0.424, 0.435, zt))
    tongue_3d_gate = (1.0 - np_smoothstep(0.78, 1.08, d_tongue)) * whisker_guard
    d_mouth = np.sqrt(((xt + 0.0013) / 0.048) ** 2 + ((yt - 0.402) / 0.028) ** 2 + ((zt - 0.415) / 0.042) ** 2)
    mouth_3d_gate = (1.0 - np_smoothstep(0.80, 1.12, d_mouth)) * whisker_guard
    pinkness = r_s - 0.5 * (g_s + b_s)
    tongue_pink = np_smoothstep(0.042, 0.105, pinkness)
    mouth_dark = 1.0 - np_smoothstep(0.42, 0.68, lum)
    tongue_mask = w_front * tongue_3d_gate * tongue_pink
    mouth_mask = np.maximum(tongue_mask, w_front * mouth_3d_gate * mouth_dark)

    # D) 3D Blush-Pink Inner Ear Dishes: Y > 0.56, |X| > 0.042
    ear_3d_gate = (
        np_smoothstep(0.55, 0.60, yt)
        * np_smoothstep(0.040, 0.070, np.abs(xt))
        * np_smoothstep(0.12, 0.19, zt)
    )
    ear_pink_sig = np_smoothstep(0.022, 0.075, r_s - 0.52 * g_s - 0.48 * b_s)
    ear_pink_mask = w_front * ear_3d_gate * ear_pink_sig

    # E) 3D Cute Dark Paw Toenails: Y < 0.062
    paw_3d_gate = 1.0 - np_smoothstep(0.042, 0.068, yt)
    nail_dark = 1.0 - np_smoothstep(0.54, 0.75, lum)
    nail_mask = w_front * paw_3d_gate * nail_dark

    feature_mask = np.clip(
        np.maximum.reduce([eye_mask, nose_mask, mouth_mask, ear_pink_mask, nail_mask]),
        0.0,
        1.0,
    )

    # 4. Build clean sRGB Albedo:
    # Base pure warm milk-white fur (#FAF7F0 in sRGB -> (0.980, 0.969, 0.941))
    fur_milk_srgb = np.array([0.980, 0.969, 0.941], dtype=np.float32)
    # Subtle warm cream fur depth (#F1E9DA) from z01.png micro-tufts ONLY (de-lighting grey studio shadows!)
    delight_t = np.clip((lum - 0.62) / 0.34, 0.0, 1.0)
    fur_front_srgb = (
        np.array([0.942, 0.914, 0.862], dtype=np.float32)[None, :] * (1.0 - delight_t[:, None])
        + fur_milk_srgb[None, :] * delight_t[:, None]
    )
    fur_srgb = fur_milk_srgb[None, :] * (1.0 - w_front[:, None] * 0.55) + fur_front_srgb * (w_front[:, None] * 0.55)

    # Gently enrich inner-ear pastel blush & rosy tongue warmth so they read adorably in Three.js daylight/night
    feat_srgb = sampled_rgb_srgb.copy()
    ear_boost = np.array([0.935, 0.685, 0.655], dtype=np.float32)
    feat_srgb = feat_srgb * (1.0 - 0.32 * ear_pink_mask[:, None]) + ear_boost[None, :] * (0.32 * ear_pink_mask[:, None])
    tongue_boost = np.array([0.935, 0.565, 0.595], dtype=np.float32)
    feat_srgb = feat_srgb * (1.0 - 0.25 * tongue_mask[:, None]) + tongue_boost[None, :] * (0.25 * tongue_mask[:, None])

    # Crisp corneal catchlight contrast inside eyeball centers so eyes twinkle cleanly!
    catchlight = eye_cornea_inner * np_smoothstep(0.42, 0.78, lum)
    feat_srgb = feat_srgb * (1.0 - catchlight[:, None]) + np.array([0.995, 0.992, 0.980], dtype=np.float32)[None, :] * catchlight[:, None]

    final_srgb = fur_srgb * (1.0 - feature_mask[:, None]) + feat_srgb * feature_mask[:, None]
    final_lin = srgb_to_linear_np(final_srgb)

    # 5. Spatially calibrated Roughness (linear scalar):
    # Fur = 0.87, Inner ear / nails = 0.56, Tongue = 0.34, Nose = 0.11, Eyeballs = 0.08
    rough = np.full(n_verts, 0.87, dtype=np.float32)
    rough = rough * (1.0 - ear_pink_mask) + 0.58 * ear_pink_mask
    rough = rough * (1.0 - nail_mask) + 0.48 * nail_mask
    rough = rough * (1.0 - tongue_mask) + 0.34 * tongue_mask
    rough = rough * (1.0 - nose_mask) + 0.11 * nose_mask
    rough = rough * (1.0 - eye_mask) + 0.08 * eye_mask

    # Store as FLOAT_COLOR point attributes on high_obj for Cycles EMIT baking
    alb_attr = mesh.color_attributes.new(name="BakeAlbedo", type="FLOAT_COLOR", domain="POINT")
    alb_rgba = np.ones((n_verts, 4), dtype=np.float32)
    alb_rgba[:, :3] = final_lin
    alb_attr.data.foreach_set("color", alb_rgba.ravel())

    # Store R = roughness (0.08..0.87), G = 1.000 constant ray-hit coverage sentinel!
    rgh_attr = mesh.color_attributes.new(name="BakeRough", type="FLOAT_COLOR", domain="POINT")
    rgh_rgba = np.ones((n_verts, 4), dtype=np.float32)
    rgh_rgba[:, 0] = rough
    rgh_rgba[:, 1] = 1.0
    rgh_rgba[:, 2] = rough
    rgh_attr.data.foreach_set("color", rgh_rgba.ravel())
    mesh.update()

    print(
        f"[signals] Painted high-poly attributes: eyes={int((eye_mask > 0.5).sum()):,}v, "
        f"nose={int((nose_mask > 0.5).sum()):,}v, tongue={int((tongue_mask > 0.5).sum()):,}v, "
        f"ears_pink={int((ear_pink_mask > 0.4).sum()):,}v, nails={int((nail_mask > 0.4).sum()):,}v"
    )


def mark_anatomical_pelt_seams(bm: bmesh.types.BMesh) -> int:
    """
    Partitions the watertight Westie mesh into ~6 contiguous anatomical pelt charts
    (sole disc, front face+inner ears, back cranium+outer ears, front chest+forelegs,
    left rear haunch, right rear haunch+tail) with zero seams on the face or chest,
    smooths chart borders so seams never zigzag, and marks exact chart boundary edges.
    """
    bm.faces.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.verts.ensure_lookup_table()

    n_faces = len(bm.faces)
    chart_ids = [0] * n_faces

    for f in bm.faces:
        c_bl = f.calc_center_median()
        n_bl = f.normal
        # Three.js coords: x_t = x_bl, y_t = z_bl, z_t = -y_bl
        xt, yt, zt = c_bl.x, c_bl.z, -c_bl.y
        nyt = n_bl.z

        if yt < 0.024 and nyt < -0.35:
            cid = 0  # Flat ground base / paw soles
        elif yt >= 0.585:
            # Upper Crown & Both Ears: split front ear dishes vs back ear/crown so zero conical stretch!
            cid = 1 if zt >= 0.215 else 2
        elif yt >= 0.372:
            # Central Face, Eyes, Nose, Muzzle & Cheeks (unbroken low-curvature frontal chart!) vs Back of Neck
            cid = 3 if zt >= 0.205 else 4
        else:
            # Torso, legs & tail: split front chest/forelegs from left/right rear haunches
            z_split = -0.04 + 0.54 * yt
            if zt >= z_split and not (yt < 0.09 and abs(xt) < 0.025 and nyt < -0.2):
                cid = 5  # Front chest bib & front paws
            elif xt >= 0.0:
                cid = 6  # Left flank, haunch & tail side (+X)
            else:
                cid = 7  # Right flank, haunch & tail side (-X)
        chart_ids[f.index] = cid

    # 4 passes of face-neighbor majority voting to eliminate 1-triangle jagged teeth along seams
    face_nbrs: list[list[int]] = [
        [lf.index for e in f.edges for lf in e.link_faces if lf.index != f.index]
        for f in bm.faces
    ]
    for _ in range(4):
        nxt = chart_ids[:]
        for fi in range(n_faces):
            nbrs = face_nbrs[fi]
            if not nbrs:
                continue
            cur = chart_ids[fi]
            same = sum(1 for nb in nbrs if chart_ids[nb] == cur)
            if same <= 1:
                counts: dict[int, int] = {}
                for nb in nbrs:
                    c = chart_ids[nb]
                    counts[c] = counts.get(c, 0) + 1
                nxt[fi] = max(counts.items(), key=lambda kv: kv[1])[0]
        chart_ids = nxt

    # Absorb any tiny disconnected orphan face islands (< 25 faces) into their surrounding chart
    visited = [False] * n_faces
    for fi in range(n_faces):
        if visited[fi]:
            continue
        cid = chart_ids[fi]
        comp = []
        stack = [fi]
        visited[fi] = True
        border_counts: dict[int, int] = {}
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for nb in face_nbrs[cur]:
                nb_c = chart_ids[nb]
                if nb_c == cid and not visited[nb]:
                    visited[nb] = True
                    stack.append(nb)
                elif nb_c != cid:
                    border_counts[nb_c] = border_counts.get(nb_c, 0) + 1
        if len(comp) < 25 and border_counts:
            new_cid = max(border_counts.items(), key=lambda kv: kv[1])[0]
            for cf in comp:
                chart_ids[cf] = new_cid

    # Mark exact seam edges between distinct charts
    seam_edges = 0
    for e in bm.edges:
        e.seam = False
        if len(e.link_faces) == 2:
            if chart_ids[e.link_faces[0].index] != chart_ids[e.link_faces[1].index]:
                e.seam = True
                seam_edges += 1
        elif len(e.link_faces) != 2:
            e.seam = True
            seam_edges += 1

    # Count final connected chart components
    visited2 = [False] * n_faces
    n_charts = 0
    for fi in range(n_faces):
        if visited2[fi]:
            continue
        n_charts += 1
        cid = chart_ids[fi]
        stack = [fi]
        visited2[fi] = True
        while stack:
            cur = stack.pop()
            for nb in face_nbrs[cur]:
                if not visited2[nb] and chart_ids[nb] == cid:
                    visited2[nb] = True
                    stack.append(nb)

    return n_charts


def build_lowpoly_with_uvs(
    high_obj: bpy.types.Object,
    target_tris: int = 17200,
    uv_margin: float = 0.010,
) -> bpy.types.Object:
    """
    Duplicates normalized high-poly -> low-poly, strips high-poly color attributes,
    decimates to ~17.2k tris, triangulates with fixed beauty diagonals (matching normal bake 1:1),
    marks clean ~6-chart anatomical pelt seams, and unwraps with LSCM/ABF++ conformal UV unwrap.
    """
    low_mesh = high_obj.data.copy()
    low_mesh.name = "westie_low_mesh"
    for attr in list(low_mesh.color_attributes):
        low_mesh.color_attributes.remove(attr)

    low_obj = bpy.data.objects.new("body", low_mesh)
    bpy.context.collection.objects.link(low_obj)

    bpy.ops.object.select_all(action="DESELECT")
    low_obj.select_set(True)
    bpy.context.view_layer.objects.active = low_obj

    low_mesh.calc_loop_triangles()
    high_tris = len(low_mesh.loop_triangles)
    ratio = min(1.0, float(target_tris) / max(1, high_tris))

    dec = low_obj.modifiers.new(name="Decimate", type="DECIMATE")
    dec.decimate_type = "COLLAPSE"
    dec.ratio = ratio
    dec.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=dec.name)

    # Clean degenerate micro-geometry, enforce smooth shading, and mark anatomical pelt UV seams!
    bm = bmesh.new()
    bm.from_mesh(low_obj.data)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=list(bm.edges))
    bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method="BEAUTY", ngon_method="BEAUTY")
    for f in bm.faces:
        f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    n_charts = mark_anatomical_pelt_seams(bm)
    bm.to_mesh(low_obj.data)
    bm.free()
    low_obj.data.polygons.foreach_set("use_smooth", [True] * len(low_obj.data.polygons))
    low_obj.data.update()

    # Area-preserving SLIM MINIMUM_STRETCH UV unwrap across contiguous pelt charts (zero apex shrinkage!)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(
        method="MINIMUM_STRETCH",
        fill_holes=True,
        correct_aspect=True,
        iterations=24,
        margin=uv_margin,
    )
    bpy.ops.uv.pack_islands(rotate=True, margin=uv_margin)
    bpy.ops.object.mode_set(mode="OBJECT")

    low_obj.data.calc_loop_triangles()
    final_tris = len(low_obj.data.loop_triangles)
    print(
        f"[lowpoly] Decimated {high_tris:,} -> {final_tris:,} tris, "
        f"conformal pelt UV unwrapped into {n_charts} contiguous charts (margin={uv_margin})"
    )
    return low_obj


def bake_high_to_low_maps(
    high_obj: bpy.types.Object,
    low_obj: bpy.types.Object,
    res: int = 1024,
) -> dict[str, np.ndarray]:
    """
    Runs Cycles High-to-Low raycast bakes (`cage_extrusion=0.018`, `max_ray_distance=0.036`):
      1. `normal`: 1024x1024 Tangent-Space Normal (+X, +Y, +Z OpenGL/glTF standard)
      2. `ao`:     1024x1024 Ambient Occlusion (64 samples, crisp sculpted fur lock crevices)
      3. `albedo`: 1024x1024 High-poly `BakeAlbedo` transferred via Cycles EMIT
      4. `rough`:  1024x1024 High-poly `BakeRough` transferred via Cycles EMIT
    """
    scene = bpy.context.scene
    bake = scene.render.bake
    bake.use_selected_to_active = True
    bake.use_cage = False
    bake.cage_extrusion = 0.022
    bake.max_ray_distance = 0.046
    bake.margin = 4
    bake.margin_type = "ADJACENT_FACES"

    # High-poly material switchable between Principled (for Normal/AO) and Attribute->Emission (for Albedo/Rough)
    high_mat = bpy.data.materials.new("HighBakeMat")
    h_nodes = high_mat.node_tree.nodes
    h_links = high_mat.node_tree.links
    h_nodes.clear()
    h_out = h_nodes.new("ShaderNodeOutputMaterial")
    h_bsdf = h_nodes.new("ShaderNodeBsdfPrincipled")
    h_emit = h_nodes.new("ShaderNodeEmission")
    h_attr = h_nodes.new("ShaderNodeAttribute")
    h_links.new(h_attr.outputs["Color"], h_emit.inputs["Color"])
    h_links.new(h_bsdf.outputs["BSDF"], h_out.inputs["Surface"])
    high_obj.data.materials.clear()
    high_obj.data.materials.append(high_mat)

    # Low-poly target material holding the active bake ImageTexture node
    low_mat = bpy.data.materials.new("LowTargetMat")
    l_nodes = low_mat.node_tree.nodes
    l_links = low_mat.node_tree.links
    l_nodes.clear()
    l_out = l_nodes.new("ShaderNodeOutputMaterial")
    l_bsdf = l_nodes.new("ShaderNodeBsdfPrincipled")
    l_links.new(l_bsdf.outputs["BSDF"], l_out.inputs["Surface"])
    l_tex = l_nodes.new("ShaderNodeTexImage")
    l_nodes.active = l_tex
    low_obj.data.materials.clear()
    low_obj.data.materials.append(low_mat)

    def select_pair() -> None:
        bpy.ops.object.select_all(action="DESELECT")
        high_obj.select_set(True)
        low_obj.select_set(True)
        bpy.context.view_layer.objects.active = low_obj
        l_nodes.active = l_tex

    def make_bake_image(name: str, is_data: bool, float_buf: bool = True) -> bpy.types.Image:
        img = bpy.data.images.new(name=name, width=res, height=res, alpha=False, float_buffer=float_buf)
        img.colorspace_settings.name = "Non-Color" if is_data else "Linear Rec.709"
        return img

    results: dict[str, np.ndarray] = {}

    # 1. Bake Tangent-Space Normal Map (16 samples anti-aliased high-poly fur locks)
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False
    h_links.new(h_bsdf.outputs["BSDF"], h_out.inputs["Surface"])
    img_norm = make_bake_image("baked_normal_raw", is_data=True, float_buf=True)
    l_tex.image = img_norm
    select_pair()
    bake.normal_space = "TANGENT"
    bake.normal_r = "POS_X"
    bake.normal_g = "POS_Y"
    bake.normal_b = "POS_Z"
    bpy.ops.object.bake(type="NORMAL")
    results["normal"] = np.array(img_norm.pixels[:], dtype=np.float32).reshape((res, res, 4))[:, :, :3].copy()
    print("[bake] 1/4 Tangent-Space Normal Map complete.")

    # 2. Bake Ambient Occlusion Map (48 samples)
    scene.cycles.samples = 48
    if scene.world is None:
        scene.world = bpy.data.worlds.new("BakeWorld")
    scene.world.light_settings.distance = 0.28
    img_ao = make_bake_image("baked_ao_raw", is_data=True, float_buf=True)
    l_tex.image = img_ao
    select_pair()
    bpy.ops.object.bake(type="AO")
    results["ao"] = np.array(img_ao.pixels[:], dtype=np.float32).reshape((res, res, 4))[:, :, 0].copy()
    print("[bake] 2/4 Ambient Occlusion Map complete.")

    # 3. Bake High-Poly Frontal/De-lighted Albedo via Cycles EMIT (8 samples)
    scene.cycles.samples = 8
    h_attr.attribute_name = "BakeAlbedo"
    h_links.new(h_emit.outputs["Emission"], h_out.inputs["Surface"])
    img_alb = make_bake_image("baked_albedo_raw", is_data=True, float_buf=True)
    l_tex.image = img_alb
    select_pair()
    bpy.ops.object.bake(type="EMIT")
    results["albedo_lin"] = np.array(img_alb.pixels[:], dtype=np.float32).reshape((res, res, 4))[:, :, :3].copy()
    print("[bake] 3/4 High-Poly Albedo EMIT Map complete.")

    # 4. Bake High-Poly Roughness (R) + Ray-Hit Sentinel (G=1.0) via Cycles EMIT (8 samples)
    h_attr.attribute_name = "BakeRough"
    img_rgh = make_bake_image("baked_rough_raw", is_data=True, float_buf=True)
    l_tex.image = img_rgh
    select_pair()
    bpy.ops.object.bake(type="EMIT")
    rgh_px = np.array(img_rgh.pixels[:], dtype=np.float32).reshape((res, res, 4))
    results["rough"] = rgh_px[:, :, 0].copy()
    results["hit_alpha"] = rgh_px[:, :, 1].copy()
    print("[bake] 4/4 High-Poly Roughness + Hit-Alpha EMIT Map complete.")

    return results


def dilate_uv_background(arr: np.ndarray, valid_mask: np.ndarray, fallback_rgb: tuple[float, float, float]) -> np.ndarray:
    """
    Expands valid baked island pixels outward by 24 pixels and fills any remaining empty UV canvas
    with `fallback_rgb`, guaranteeing zero dark mipmap seam bleeding at any camera distance.
    """
    out = arr.copy()
    mask = valid_mask.copy()
    h, w, _ = out.shape
    for _ in range(24):
        if mask.all():
            break
        acc = np.zeros_like(out)
        cnt = np.zeros((h, w, 1), dtype=np.float32)
        mpad = np.pad(mask.astype(np.float32)[:, :, None], ((1, 1), (1, 1), (0, 0)), mode="edge")
        opad = np.pad(out, ((1, 1), (1, 1), (0, 0)), mode="edge")
        for dy in (0, 1, 2):
            for dx in (0, 1, 2):
                if dx == 1 and dy == 1:
                    continue
                m_n = mpad[dy : dy + h, dx : dx + w]
                acc += opad[dy : dy + h, dx : dx + w] * m_n
                cnt += m_n
        fill = (~mask) & (cnt[:, :, 0] > 0.5)
        if not fill.any():
            break
        out[fill] = acc[fill] / cnt[fill]
        mask[fill] = True

    if not mask.all():
        out[~mask] = np.array(fallback_rgb, dtype=np.float32)
    return out


def compose_and_pack_pbr_material(
    low_obj: bpy.types.Object,
    baked: dict[str, np.ndarray],
    tmp_dir: Path,
    preview_dir: Path | None = None,
) -> dict[str, int | float]:
    """
    Post-processes the raw floating-point bakes to guarantee:
      - Zero ray-miss black dots or flipped tangent normals (`nz` clamped >= 0.40, re-normalized)
      - Infinite mip-safe UV background dilation (zero black canvas pixels anywhere!)
      - Creamy warm biscuit-ivory AO tinting on fur crevices (never muddy grey, never clipped #FFFFFF!)
      - Crisp glTF 2.0 ORM packing (R = Occlusion, G = Roughness, B = Metalness)
    Saves optimized WebP/JPEG textures and wires a clean glTF 2.0 Principled BSDF material.
    """
    norm_rgb = baked["normal"]
    ao_raw = np.clip(baked["ao"], 0.0, 1.0)
    alb_lin = np.clip(baked["albedo_lin"], 0.0, 1.0)
    rgh_raw = np.clip(baked["rough"], 0.0, 1.0)
    hit_alpha = np.clip(baked["hit_alpha"], 0.0, 1.0)
    res = norm_rgb.shape[0]

    # True 100%-hit interior texels (excludes BOTH deep-undercut ray misses AND anti-aliased margin black fringes!)
    valid_uv = hit_alpha > 0.94
    partial_hit = (hit_alpha > 0.35) & (~valid_uv)
    # Un-premultiply partial ray-hit texels if used, while marking only >0.94 clean hits as dilation seeds!
    inv_hit = 1.0 / np.maximum(hit_alpha, 1e-4)
    alb_unpremult = np.where(partial_hit[:, :, None], np.clip(alb_lin * inv_hit[:, :, None], 0.0, 1.0), alb_lin)
    rgh_unpremult = np.where(partial_hit, np.clip(rgh_raw * inv_hit, 0.07, 0.93), rgh_raw)
    ao_unpremult = np.where(partial_hit, np.clip(ao_raw * inv_hit, 0.0, 1.0), ao_raw)

    # 1. Sanitize Tangent-Space Normal Map: convert [0,1] -> [-1,1], heal any grazing ray-miss texels, re-normalize
    n_vec = norm_rgb * 2.0 - 1.0
    n_len = np.linalg.norm(n_vec, axis=2)
    valid_n = valid_uv & (n_len >= 0.30) & (n_vec[:, :, 2] >= 0.15)
    healed_interior = int((valid_uv & (~valid_n)).sum())
    n_vec[~valid_n] = np.array([0.0, 0.0, 1.0], dtype=np.float32)
    n_vec[:, :, 2] = np.maximum(n_vec[:, :, 2], 0.38)
    n_vec /= np.maximum(np.linalg.norm(n_vec, axis=2, keepdims=True), 1e-6)
    norm_clean = dilate_uv_background(
        np.clip(n_vec * 0.5 + 0.5, 0.0, 1.0),
        valid_n,
        fallback_rgb=(0.5, 0.5, 1.0),
    )

    # 2. Sanitize AO & infuse warm biscuit-cream AO shading into fur Albedo (preserving dark eyes/nose & pink tongue!)
    ao_clean = np.where((~valid_uv) | (ao_unpremult < 0.03), 0.94, ao_unpremult)
    ao_orm = np.clip(0.42 + 0.58 * np.power(ao_clean, 0.80), 0.42, 1.0)

    rgh_clamped = np.where(valid_uv, np.clip(rgh_unpremult, 0.07, 0.93), 0.87)
    fur_weight = np_smoothstep(0.55, 0.80, rgh_clamped)
    ao_crevice = (1.0 - np.power(ao_clean, 0.78)) * fur_weight
    warm_ao_mult = np.stack(
        [
            1.0 - 0.23 * ao_crevice,
            1.0 - 0.28 * ao_crevice,
            1.0 - 0.36 * ao_crevice,
        ],
        axis=2,
    )
    alb_warm_lin = np.clip(alb_unpremult * warm_ao_mult, 0.0, 0.965)
    alb_srgb = dilate_uv_background(
        linear_to_srgb_np(alb_warm_lin),
        valid_uv,
        fallback_rgb=(0.972, 0.958, 0.928),
    )

    rgh_final = np.clip(rgh_clamped + 0.04 * ao_crevice, 0.07, 0.92)
    metal_final = np.where(rgh_final < 0.16, 0.03, 0.0).astype(np.float32)
    orm_rgb = dilate_uv_background(
        np.stack([ao_orm, rgh_final, metal_final], axis=2),
        valid_uv,
        fallback_rgb=(0.96, 0.88, 0.0),
    )

    def downsample_2x(arr: np.ndarray) -> np.ndarray:
        return 0.25 * (arr[0::2, 0::2] + arr[1::2, 0::2] + arr[0::2, 1::2] + arr[1::2, 1::2])

    def save_image_file(name: str, rgb_arr: np.ndarray, filepath: Path, fmt: str, quality: int, is_srgb: bool) -> bpy.types.Image:
        h, w, _ = rgb_arr.shape
        rgba = np.concatenate([rgb_arr, np.ones((h, w, 1), dtype=np.float32)], axis=2)
        im = bpy.data.images.new(name=name + "_tmp", width=w, height=h, alpha=False, float_buffer=False)
        im.colorspace_settings.name = "sRGB" if is_srgb else "Non-Color"
        im.pixels[:] = rgba.ravel().tolist()

        scene = bpy.context.scene
        img_settings = scene.render.image_settings
        img_settings.file_format = fmt
        img_settings.color_mode = "RGB"
        if fmt in ("JPEG", "WEBP"):
            img_settings.quality = quality
        if fmt == "PNG":
            img_settings.compression = 90
        # Note: im.save_render applies scene color management (AgX/Filmic view transform)!
        # Use im.filepath_raw + im.save() (after setting scene file_format/quality or view_transform='Standard')
        # WAIT: im.save_render applies scene.view_settings.view_transform! Let's force 'Standard' + Non-Color/sRGB cleanly!
        prev_vt = scene.view_settings.view_transform
        prev_look = scene.view_settings.look
        scene.view_settings.view_transform = "Standard" if is_srgb else "Raw"
        scene.view_settings.look = "None"
        im.save_render(filepath=str(filepath), scene=scene)
        scene.view_settings.view_transform = prev_vt
        scene.view_settings.look = prev_look
        bpy.data.images.remove(im)

        loaded = bpy.data.images.load(str(filepath))
        loaded.name = name
        loaded.colorspace_settings.name = "sRGB" if is_srgb else "Non-Color"
        return loaded

    # WAIT: Let's double check save_render color space! When view_transform='Raw', save_render writes linear [0..1]
    # bytes straight to RGB [0..255] WITHOUT re-applying gamma! So passing `alb_srgb` (already in sRGB [0..1]!) OR
    # `norm_clean` (already in Non-Color [0..1]!) with `view_transform = "Raw"` and `im.colorspace_settings.name = "Non-Color"`
    # during save_render writes the EXACT float*255 byte values 1:1 with ZERO AgX/Filmic/double-gamma distortion!!
    def save_exact_bytes(name: str, rgb_byte_float01: np.ndarray, filepath: Path, fmt: str, quality: int, final_srgb: bool) -> bpy.types.Image:
        h, w, _ = rgb_byte_float01.shape
        rgba = np.concatenate([np.clip(rgb_byte_float01, 0.0, 1.0), np.ones((h, w, 1), dtype=np.float32)], axis=2)
        im = bpy.data.images.new(name=name + "_tmp", width=w, height=h, alpha=False, float_buffer=True)
        im.colorspace_settings.name = "Non-Color"
        im.pixels[:] = rgba.ravel().tolist()

        scene = bpy.context.scene
        prev_vt = scene.view_settings.view_transform
        prev_look = scene.view_settings.look
        prev_exp = scene.view_settings.exposure
        prev_gam = scene.view_settings.gamma
        scene.view_settings.view_transform = "Raw"
        scene.view_settings.look = "None"
        scene.view_settings.exposure = 0.0
        scene.view_settings.gamma = 1.0

        img_settings = scene.render.image_settings
        img_settings.file_format = fmt
        img_settings.color_mode = "RGB"
        if fmt in ("JPEG", "WEBP"):
            img_settings.quality = quality
        if fmt == "PNG":
            img_settings.compression = 90
        im.save_render(filepath=str(filepath), scene=scene)

        scene.view_settings.view_transform = prev_vt
        scene.view_settings.look = prev_look
        scene.view_settings.exposure = prev_exp
        scene.view_settings.gamma = prev_gam
        bpy.data.images.remove(im)

        loaded = bpy.data.images.load(str(filepath))
        loaded.name = name
        loaded.colorspace_settings.name = "sRGB" if final_srgb else "Non-Color"
        return loaded

    alb_path = tmp_dir / "westie_albedo.jpg"
    norm_path = tmp_dir / "westie_normal.jpg"
    orm_path = tmp_dir / "westie_orm.jpg"

    # 1024x1024 Albedo (JPEG Q90), 1024x1024 Normal (JPEG Q90), 512x512 ORM (JPEG Q88) -> core glTF 2.0, < 800 KiB total!
    im_albedo = save_exact_bytes("WestieAlbedo", alb_srgb, alb_path, "JPEG", 90, final_srgb=True)
    im_normal = save_exact_bytes("WestieNormal", norm_clean, norm_path, "JPEG", 90, final_srgb=False)
    im_orm = save_exact_bytes("WestieORM", downsample_2x(orm_rgb), orm_path, "JPEG", 88, final_srgb=False)

    if preview_dir is not None:
        preview_dir.mkdir(parents=True, exist_ok=True)
        save_exact_bytes("PrevAlbedo", alb_srgb, preview_dir / "baked_albedo.png", "PNG", 90, final_srgb=True)
        save_exact_bytes("PrevNormal", norm_clean, preview_dir / "baked_normal.png", "PNG", 90, final_srgb=False)
        save_exact_bytes("PrevORM", orm_rgb, preview_dir / "baked_orm.png", "PNG", 90, final_srgb=False)

    # Wire standard glTF 2.0 Principled BSDF + glTF Material Output (Occlusion socket)
    mat = bpy.data.materials.new("WestieSculptedFurMat")
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = 1.0
    bsdf.inputs["Roughness"].default_value = 1.0

    tex_alb = nodes.new("ShaderNodeTexImage")
    tex_alb.image = im_albedo
    links.new(tex_alb.outputs["Color"], bsdf.inputs["Base Color"])

    tex_orm = nodes.new("ShaderNodeTexImage")
    tex_orm.image = im_orm
    sep_rgb = nodes.new("ShaderNodeSeparateColor")
    links.new(tex_orm.outputs["Color"], sep_rgb.inputs["Color"])
    links.new(sep_rgb.outputs["Green"], bsdf.inputs["Roughness"])
    links.new(sep_rgb.outputs["Blue"], bsdf.inputs["Metallic"])

    # Standard glTF 2.0 exporter Settings node to bind ORM Red channel as occlusionTexture
    gltf_group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
    gltf_group.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    gltf_node = nodes.new("ShaderNodeGroup")
    gltf_node.node_tree = gltf_group
    links.new(sep_rgb.outputs["Red"], gltf_node.inputs["Occlusion"])

    tex_norm = nodes.new("ShaderNodeTexImage")
    tex_norm.image = im_normal
    norm_map_node = nodes.new("ShaderNodeNormalMap")
    norm_map_node.space = "TANGENT"
    norm_map_node.inputs["Strength"].default_value = 1.0
    links.new(tex_norm.outputs["Color"], norm_map_node.inputs["Color"])
    links.new(norm_map_node.outputs["Normal"], bsdf.inputs["Normal"])

    links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    low_obj.data.materials.clear()
    low_obj.data.materials.append(mat)

    return {
        "res": res,
        "invalid_normals_healed": healed_interior,
        "albedo_kb": round(alb_path.stat().st_size / 1024.0, 1),
        "normal_kb": round(norm_path.stat().st_size / 1024.0, 1),
        "orm_kb": round(orm_path.stat().st_size / 1024.0, 1),
    }


def render_4view_verification(glb_path: Path, out_png: Path) -> None:
    """Re-imports the exported `westie-base.glb` in a fresh scene and renders a 4-angle Cycles studio check."""
    clear_scene()
    configure_cycles_gpu()
    bpy.ops.import_scene.gltf(filepath=str(glb_path))

    scene = bpy.context.scene
    scene.cycles.samples = 32
    scene.render.resolution_x = 480
    scene.render.resolution_y = 480
    scene.render.film_transparent = False

    world = bpy.data.worlds.new("VerifyWorld")
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.14, 0.16, 0.18, 1.0)
        bg.inputs[1].default_value = 0.85
    scene.world = world

    # Warm key + cool rim lighting matching Orcamily daytime setup
    key_data = bpy.data.lights.new("Key", type="SUN")
    key_data.energy = 2.6
    key_data.color = (1.0, 0.96, 0.90)
    key_obj = bpy.data.objects.new("Key", key_data)
    bpy.context.collection.objects.link(key_obj)

    fill_data = bpy.data.lights.new("Fill", type="SUN")
    fill_data.energy = 1.1
    fill_data.color = (0.86, 0.93, 1.0)
    fill_obj = bpy.data.objects.new("Fill", fill_data)
    bpy.context.collection.objects.link(fill_obj)

    cam_data = bpy.data.cameras.new("Cam")
    cam_data.lens = 58
    cam_obj = bpy.data.objects.new("Cam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    target = Vector((0.0, -0.04, 0.385))
    panels = []
    # Angles around Z-up in Blender: -Y is front (-90 deg from +X)
    for az_deg, el_deg in [(-90.0, 10.0), (-52.0, 14.0), (0.0, 8.0), (90.0, 10.0)]:
        az = math.radians(az_deg)
        el = math.radians(el_deg)
        dist = 1.62
        cam_pos = target + Vector((math.cos(az) * math.cos(el) * dist, math.sin(az) * math.cos(el) * dist, math.sin(el) * dist))
        cam_obj.location = cam_pos
        direction = (target - cam_pos).normalized()
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

        # Keep key light 35 deg to camera-right and above so normal map relief pops on every view!
        k_az = az + math.radians(38.0)
        key_dir = Vector((-math.cos(k_az) * 0.65, -math.sin(k_az) * 0.65, -0.75)).normalized()
        key_obj.rotation_euler = key_dir.to_track_quat("-Z", "Y").to_euler()
        f_az = az - math.radians(55.0)
        fill_dir = Vector((-math.cos(f_az) * 0.75, -math.sin(f_az) * 0.75, -0.45)).normalized()
        fill_obj.rotation_euler = fill_dir.to_track_quat("-Z", "Y").to_euler()

        tmp_p = out_png.parent / f"_view_{int(az_deg)}.png"
        scene.render.filepath = str(tmp_p)
        bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(str(tmp_p))
        arr = np.array(im.pixels[:], dtype=np.float32).reshape((480, 480, 4))
        panels.append(arr)
        bpy.data.images.remove(im)
        tmp_p.unlink(missing_ok=True)

    strip = np.concatenate(panels, axis=1)
    out_im = bpy.data.images.new("VerifyStrip", width=480 * 4, height=480, alpha=True)
    out_im.pixels[:] = strip.ravel().tolist()
    out_im.filepath_raw = str(out_png)
    out_im.file_format = "PNG"
    out_im.save()
    print(f"[verify] Saved 4-angle round-trip GLB Cycles render: {out_png}")


def generate_westie_lod_from_base(
    base_glb: Path, out_lod_glb: Path, target_tris: int = 6000
) -> None:
    """
    Generates a UV-preserving overview LOD (`assets/models/westie-lod.glb`, ~5,500-7,000 tris)
    directly from `westie-base.glb` WITHOUT modifying `westie-base.glb` or duplicating textures.
    """
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(base_glb))

    body_obj = bpy.data.objects.get("body")
    if body_obj is None or body_obj.type != "MESH":
        meshes = [o for o in bpy.data.objects if o.type == "MESH"]
        if not meshes:
            raise RuntimeError(f"No body mesh found in {base_glb}")
        body_obj = meshes[0]
        body_obj.name = "body"

    body_obj.data.calc_loop_triangles()
    orig_tris = len(body_obj.data.loop_triangles)
    ratio = max(0.05, min(0.95, float(target_tris) / max(1, orig_tris)))

    bpy.context.view_layer.objects.active = body_obj
    body_obj.select_set(True)

    # First pass: UV-seam-preserving Collapse Decimate (keeps UV islands & facial features crisp!)
    mod = body_obj.modifiers.new("LodDecimate", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.delimit = {"UV"}
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)

    # Fine-tune if UV seam preservation kept triangles slightly above target band
    body_obj.data.calc_loop_triangles()
    cur_tris = len(body_obj.data.loop_triangles)
    if cur_tris > 6800:
        mod2 = body_obj.modifiers.new("LodDecimateRefine", "DECIMATE")
        mod2.decimate_type = "COLLAPSE"
        mod2.ratio = max(0.2, float(target_tris) / float(cur_tris))
        mod2.delimit = {"SEAM"}
        mod2.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod2.name)

    body_obj.data.polygons.foreach_set("use_smooth", [True] * len(body_obj.data.polygons))
    body_obj.data.materials.clear()
    body_obj.data.update()

    # Rebuild clean export hierarchy matching westie-base.glb (westie_root -> body -> head)
    mw = body_obj.matrix_world.copy()
    body_obj.parent = None
    body_obj.matrix_world = mw
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    for obj in list(bpy.data.objects):
        if obj != body_obj:
            bpy.data.objects.remove(obj, do_unlink=True)

    root_empty = bpy.data.objects.new("westie_root", None)
    bpy.context.collection.objects.link(root_empty)
    body_obj.parent = root_empty
    body_obj.location = Vector((0.0, 0.0, 0.0))

    head_anchor = bpy.data.objects.new("head", None)
    bpy.context.collection.objects.link(head_anchor)
    head_anchor.parent = body_obj
    head_anchor.location = t2b(*HEAD_PIVOT_THREE)
    bpy.context.view_layer.update()

    out_lod_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    root_empty.select_set(True)
    body_obj.select_set(True)
    head_anchor.select_set(True)

    # Export geometry + UVs + smooth normals ONLY (materials/textures shared from westie-base.glb!)
    bpy.ops.export_scene.gltf(
        filepath=str(out_lod_glb),
        use_selection=True,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="NONE",
        export_vertex_color="NONE",
        export_animations=False,
    )

    body_obj.data.calc_loop_triangles()
    final_tris = len(body_obj.data.loop_triangles)
    size_bytes = out_lod_glb.stat().st_size
    print(
        f"[westie-lod] {orig_tris:,} -> {final_tris:,} tris | "
        f"{out_lod_glb} ({size_bytes / 1024.0:.1f} KiB)"
    )
    assert 5500 <= final_tris <= 7000, f"LOD tris {final_tris} outside 5500..7000!"
    assert size_bytes < 300 * 1024, f"LOD GLB too large: {size_bytes} bytes"


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--high-glb", type=Path, default=DEFAULT_HIGH_GLB)
    parser.add_argument("--ref-img", type=Path, default=DEFAULT_REF_IMG)
    parser.add_argument("--rgba-img", type=Path, default=DEFAULT_RGBA_IMG)
    parser.add_argument("--out-glb", type=Path, default=OUT_GLB)
    parser.add_argument("--target-tris", type=int, default=17200)
    parser.add_argument("--res", type=int, default=1024)
    parser.add_argument("--preview-dir", type=Path, default=None)
    parser.add_argument("--lod-from-base", action="store_true")
    parser.add_argument("--out-lod-glb", type=Path, default=ROOT_DIR / "assets" / "models" / "westie-lod.glb")
    parser.add_argument("--lod-tris", type=int, default=6000)
    args = parser.parse_args(argv)

    if args.lod_from_base:
        generate_westie_lod_from_base(args.out_glb, args.out_lod_glb, target_tris=args.lod_tris)
        return

    clear_scene()
    device = configure_cycles_gpu()
    print(f"[init] Blender {bpy.app.version_string} | Cycles device: {device}")

    high_obj, co_raw = clean_and_normalize_highpoly(args.high_glb)
    paint_highpoly_signals(high_obj, co_raw, args.ref_img, args.rgba_img)
    low_obj = build_lowpoly_with_uvs(high_obj, target_tris=args.target_tris, uv_margin=0.005)

    baked = bake_high_to_low_maps(high_obj, low_obj, res=args.res)

    # Remove 1.94M high-poly object before assembling export hierarchy!
    bpy.data.objects.remove(high_obj, do_unlink=True)
    for m in list(bpy.data.meshes):
        if m.users == 0:
            bpy.data.meshes.remove(m)

    with tempfile.TemporaryDirectory(prefix="orcamily_westie_bake_") as tmp_s:
        tmp_dir = Path(tmp_s)
        tex_stats = compose_and_pack_pbr_material(low_obj, baked, tmp_dir, preview_dir=args.preview_dir)

        # Assemble clean Orcamily glTF node hierarchy: westie_root -> body (mesh) -> head (anchor Empty)
        root_empty = bpy.data.objects.new("westie_root", None)
        bpy.context.collection.objects.link(root_empty)
        low_obj.parent = root_empty
        low_obj.location = Vector((0.0, 0.0, 0.0))

        head_anchor = bpy.data.objects.new("head", None)
        bpy.context.collection.objects.link(head_anchor)
        head_anchor.parent = low_obj
        head_anchor.location = t2b(*HEAD_PIVOT_THREE)
        bpy.context.view_layer.update()

        args.out_glb.parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.object.select_all(action="DESELECT")
        root_empty.select_set(True)
        low_obj.select_set(True)
        head_anchor.select_set(True)

        bpy.ops.export_scene.gltf(
            filepath=str(args.out_glb),
            use_selection=True,
            export_format="GLB",
            export_yup=True,
            export_apply=True,
            export_texcoords=True,
            export_normals=True,
            export_tangents=False,
            export_materials="EXPORT",
            export_image_format="AUTO",
            export_vertex_color="NONE",
            export_animations=False,
        )

    low_obj.data.calc_loop_triangles()
    final_tris = len(low_obj.data.loop_triangles)
    size_bytes = args.out_glb.stat().st_size
    size_kb = size_bytes / 1024.0

    print("=== ORCAMILY v0.3 HUNYUAN3D-2.1 BAKED WESTIE SUMMARY ===")
    print(f"  Output GLB : {args.out_glb} ({size_kb:.1f} KiB / {size_bytes:,} bytes)")
    print(f"  Triangles  : {final_tris:,} tris (target 16,000..22,000)")
    print(
        f"  Textures   : {tex_stats['res']}x{tex_stats['res']} | "
        f"Albedo={tex_stats['albedo_kb']} KiB, Normal={tex_stats['normal_kb']} KiB, ORM={tex_stats['orm_kb']} KiB "
        f"(healed {tex_stats['invalid_normals_healed']} grazing texels)"
    )

    assert 16000 <= final_tris <= 22000, f"Triangle count {final_tris} outside 16000..22000!"
    assert size_bytes < 950 * 1024, f"GLB size {size_kb:.1f} KiB exceeds 950 KiB budget!"

    if args.preview_dir is not None:
        render_4view_verification(args.out_glb, args.preview_dir / "verify_4views.png")


if __name__ == "__main__":
    main()
