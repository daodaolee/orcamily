#!/usr/bin/env python3
"""
Orcamily v0.4 Lane B — Sculpted Center/Mid 3 Courtyard Buildings Pipeline (Blender 5.3.1).

Generates `assets/models/buildings-mid.glb` (< 600 KiB) containing 3 handcrafted,
low-poly sculpted architectural landmarks sharing `BuildingMat` (matte vertex-color,
roughness ~0.78) and `WindowGlass` (soft celadon base + warm amber #FFD599 emissive):

  1. `bldg_bot`    — beacon-plaza: Central Lookout Tower / Observatory
                     (warm cream octagonal stone base, cantilevered timber balcony,
                      teal-green hipped octagonal roof + ridge finial, recessed arched door
                      + stone steps, miniature brass telescope on balcony)
  2. `bldg_bot-3`  — printshop: Editorial Pavilion / Gazette Kiosk
                     (tiled overhanging pitched roof, warm lantern transom, recessed doorway
                      + timber porch, striped awning + charming miniature noticeboard frame)
  3. `bldg_bot-11` — glass-pavilion: Minimalist Monochrome Gallery Studio
                     (crisp off-white & charcoal cantilevered volumes, deep recessed wide
                      glass facade, slim dark gallery sign bar, clean plinth steps)

Coordinate Contract:
  - Authoring in Three.js space (X right, Y up, +Z front door) mapped via `t2b()` to
    Blender Z-up (-Y front) so glTF `export_yup=True` lands every building centered at
    `(0, 0, 0)`, grounded at `y = 0` with plinth skirt down to `y = -0.22`, front door `+Z`.

Run:
  /opt/homebrew/bin/blender --background --python blender/buildings_mid.py
"""

from __future__ import annotations

import json
import math
import os
import struct
import sys
from pathlib import Path
from typing import Iterable, Sequence

import bmesh
import bpy
from mathutils import Euler, Vector
from mathutils.bvhtree import BVHTree

ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT_DIR / "assets" / "models"
OUT_GLB = OUT_DIR / "buildings-mid.glb"
PREVIEW_PNG = Path(os.environ.get("ORCAMILY_MID_PREVIEW", str(ROOT_DIR / "tmp" / "mid-preview.png")))

MAX_GLB_BYTES = 600 * 1024


# ---------------------------------------------------------------------------
# Coordinate & Color Utilities (Three.js Y-up, +Z front -> Blender Z-up, -Y front)
# ---------------------------------------------------------------------------

def t2b(x: float, y: float, z: float) -> Vector:
    return Vector((float(x), float(-z), float(y)))


def b2t(v: Vector) -> Vector:
    return Vector((float(v.x), float(v.z), float(-v.y)))


def srgb_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(hex_val: int, shade: float = 1.0, alpha: float = 1.0) -> tuple[float, float, float, float]:
    r = ((hex_val >> 16) & 0xFF) / 255.0
    g = ((hex_val >> 8) & 0xFF) / 255.0
    b = (hex_val & 0xFF) / 255.0
    return (
        max(0.0, min(1.0, srgb_to_linear(r) * shade)),
        max(0.0, min(1.0, srgb_to_linear(g) * shade)),
        max(0.0, min(1.0, srgb_to_linear(b) * shade)),
        max(0.0, min(1.0, alpha)),
    )


def clear_scene() -> None:
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for col in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for block in list(col):
            if block.users == 0:
                col.remove(block)


# ---------------------------------------------------------------------------
# Shared GLB Contract Materials: `BuildingMat` & `WindowGlass`
# ---------------------------------------------------------------------------

def make_building_material() -> bpy.types.Material:
    mat = bpy.data.materials.new(name="BuildingMat")
    mat.use_backface_culling = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new(type="ShaderNodeOutputMaterial")
    bsdf = nodes.new(type="ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.78
    bsdf.inputs["Metallic"].default_value = 0.04

    vc_node = nodes.new(type="ShaderNodeVertexColor")
    vc_node.layer_name = "Col"

    links.new(vc_node.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])
    return mat


def make_window_glass_material() -> bpy.types.Material:
    """
    Shared emissive recessed glass material (`WindowGlass`):
    - Soft celadon base (`#BEDFD5`) for refined daytime architectural look
    - Warm amber `#FFD599` emissive factor (strength 1.0 so glTF preserves exact #FFD599
      color and Three.js drives day/night `emissiveIntensity` uniformly!)
    """
    mat = bpy.data.materials.new(name="WindowGlass")
    mat.use_backface_culling = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new(type="ShaderNodeOutputMaterial")
    bsdf = nodes.new(type="ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(0xBEDFD5)
    bsdf.inputs["Roughness"].default_value = 0.24
    bsdf.inputs["Metallic"].default_value = 0.08
    bsdf.inputs["Emission Color"].default_value = hex_to_linear_rgba(0xFFD599)
    bsdf.inputs["Emission Strength"].default_value = 1.0

    links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])
    return mat


# ---------------------------------------------------------------------------
# Architectural Low-Poly BMesh SculptBuilder (matching studio-av.glb craft)
# ---------------------------------------------------------------------------

class SculptBuilder:
    """Accumulates chamfered architectural geometry in Three.js coordinates (X right, Y up, +Z front)."""

    def __init__(self, use_vertex_color: bool = True) -> None:
        self.bm = bmesh.new()
        self.use_vertex_color = use_vertex_color
        self.color_layer = self.bm.loops.layers.color.new("Col") if use_vertex_color else None

    def _paint_faces(self, faces: Iterable[bmesh.types.BMFace], rgba: tuple[float, float, float, float]) -> None:
        if self.color_layer is None:
            return
        for f in faces:
            for loop in f.loops:
                loop[self.color_layer] = rgba

    def _merge_tmp(
        self,
        tmp: bmesh.types.BMesh,
        center: tuple[float, float, float],
        rot_euler_xyz: tuple[float, float, float],
        hex_color: int,
    ) -> None:
        rot = Euler(rot_euler_xyz, "XYZ").to_matrix()
        offset = Vector(center)
        bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))

        vert_map: dict[int, bmesh.types.BMVert] = {}
        for v in tmp.verts:
            p_three = rot @ v.co + offset
            vert_map[v.index] = self.bm.verts.new(t2b(p_three.x, p_three.y, p_three.z))
        tmp.verts.ensure_lookup_table()

        rgba = hex_to_linear_rgba(hex_color)
        created: list[bmesh.types.BMFace] = []
        for f in tmp.faces:
            mapped = [vert_map[v.index] for v in f.verts]
            try:
                nf = self.bm.faces.new(mapped)
                nf.smooth = False
                created.append(nf)
            except ValueError:
                pass
        self._paint_faces(created, rgba)

    def add_box(
        self,
        center: tuple[float, float, float],
        size: tuple[float, float, float],
        hex_color: int = 0xFFFFFF,
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
        bevel: float = 0.0,
    ) -> None:
        sx, sy, sz = size
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        for v in tmp.verts:
            v.co.x *= sx
            v.co.y *= sy
            v.co.z *= sz
        if bevel > 1e-4:
            max_b = min(abs(sx), abs(sy), abs(sz)) * 0.35
            bmesh.ops.bevel(
                tmp,
                geom=list(tmp.edges),
                offset=min(bevel, max_b),
                segments=1,
                affect="EDGES",
            )
        self._merge_tmp(tmp, center, rot_euler_xyz, hex_color)
        tmp.free()

    def add_cylinder(
        self,
        center: tuple[float, float, float],
        r_bottom: float,
        r_top: float,
        height: float,
        segments: int,
        hex_color: int = 0xFFFFFF,
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
        phase_rad: float = 0.0,
        cap_bottom: bool = True,
        cap_top: bool = True,
    ) -> None:
        """Cylinder/frustum aligned along Three.js +Y before rot_euler_xyz."""
        tmp = bmesh.new()
        ring_bot = []
        ring_top = []
        for i in range(segments):
            a = (i / segments) * math.tau + phase_rad
            ca, sa = math.cos(a), math.sin(a)
            ring_bot.append(tmp.verts.new((ca * r_bottom, -height * 0.5, sa * r_bottom)))
            ring_top.append(tmp.verts.new((ca * r_top, height * 0.5, sa * r_top)))

        for i in range(segments):
            ni = (i + 1) % segments
            tmp.faces.new((ring_bot[i], ring_top[i], ring_top[ni], ring_bot[ni]))
        if cap_bottom and r_bottom > 1e-5:
            tmp.faces.new(ring_bot)
        if cap_top and r_top > 1e-5:
            tmp.faces.new(list(reversed(ring_top)))
        self._merge_tmp(tmp, center, rot_euler_xyz, hex_color)
        tmp.free()

    def add_cone(
        self,
        center: tuple[float, float, float],
        radius: float,
        height: float,
        segments: int,
        hex_color: int = 0xFFFFFF,
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
        phase_rad: float = 0.0,
    ) -> None:
        tmp = bmesh.new()
        ring_bot = []
        for i in range(segments):
            a = (i / segments) * math.tau + phase_rad
            ring_bot.append(tmp.verts.new((math.cos(a) * radius, -height * 0.5, math.sin(a) * radius)))
        apex = tmp.verts.new((0.0, height * 0.5, 0.0))
        for i in range(segments):
            ni = (i + 1) % segments
            tmp.faces.new((ring_bot[i], apex, ring_bot[ni]))
        tmp.faces.new(ring_bot)
        self._merge_tmp(tmp, center, rot_euler_xyz, hex_color)
        tmp.free()

    def add_loft(
        self,
        rings: list[list[tuple[float, float, float]]],
        hex_color: int | list[int] = 0xFFFFFF,
        cap_start: bool = True,
        cap_end: bool = True,
    ) -> None:
        """Lofts closed rings of equal vertex count in Three.js space with guaranteed outward normals."""
        tmp = bmesh.new()
        tmp_rings = [[tmp.verts.new((x, y, z)) for (x, y, z) in ring] for ring in rings]
        n_seg = len(tmp_rings[0])
        face_color_idx: dict[bmesh.types.BMFace, int] = {}

        for r_idx in range(len(tmp_rings) - 1):
            r0 = tmp_rings[r_idx]
            r1 = tmp_rings[r_idx + 1]
            c_hex = hex_color[min(r_idx, len(hex_color) - 1)] if isinstance(hex_color, list) else hex_color
            for i in range(n_seg):
                ni = (i + 1) % n_seg
                try:
                    f = tmp.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
                    face_color_idx[f] = c_hex
                except ValueError:
                    pass

        if cap_start and n_seg >= 3:
            c0 = hex_color[0] if isinstance(hex_color, list) else hex_color
            try:
                f = tmp.faces.new(list(reversed(tmp_rings[0])))
                face_color_idx[f] = c0
            except ValueError:
                pass

        if cap_end and n_seg >= 3:
            c1 = hex_color[-1] if isinstance(hex_color, list) else hex_color
            try:
                f = tmp.faces.new(tmp_rings[-1])
                face_color_idx[f] = c1
            except ValueError:
                pass

        bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))

        vert_map: dict[int, bmesh.types.BMVert] = {}
        for v in tmp.verts:
            vert_map[v.index] = self.bm.verts.new(t2b(v.co.x, v.co.y, v.co.z))
        tmp.verts.ensure_lookup_table()

        for f in tmp.faces:
            mapped = [vert_map[v.index] for v in f.verts]
            try:
                nf = self.bm.faces.new(mapped)
                nf.smooth = False
                self._paint_faces([nf], hex_to_linear_rgba(face_color_idx.get(f, 0xFFFFFF)))
            except ValueError:
                pass
        tmp.free()

    def add_strut(
        self,
        p0: tuple[float, float, float],
        p1: tuple[float, float, float],
        width: float,
        thickness: float,
        hex_color: int = 0xFFFFFF,
    ) -> None:
        """
        Adds a rectangular beam/rib spanning exact Three.js endpoints `p0 -> p1` with
        zero Euler-order ambiguity (`width` horizontal/tangent, `thickness` vertical/normal).
        """
        v0 = Vector(p0)
        v1 = Vector(p1)
        axis = v1 - v0
        length = axis.length
        if length < 1e-5:
            return
        d = axis / length
        up_ref = Vector((0.0, 1.0, 0.0)) if abs(d.y) < 0.95 else Vector((1.0, 0.0, 0.0))
        side = up_ref.cross(d).normalized()
        up = d.cross(side).normalized()

        hw = width * 0.5
        ht = thickness * 0.5
        ring0 = [
            v0 - side * hw - up * ht,
            v0 + side * hw - up * ht,
            v0 + side * hw + up * ht,
            v0 - side * hw + up * ht,
        ]
        ring1 = [
            v1 - side * hw - up * ht,
            v1 + side * hw - up * ht,
            v1 + side * hw + up * ht,
            v1 - side * hw + up * ht,
        ]
        self.add_loft(
            [
                [(p.x, p.y, p.z) for p in ring0],
                [(p.x, p.y, p.z) for p in ring1],
            ],
            hex_color,
            cap_start=True,
            cap_end=True,
        )

    def add_octa_prism(
        self,
        center: tuple[float, float, float],
        scale: tuple[float, float, float],
        hex_color: int = 0xFFFFFF,
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
        subdivisions: int = 0,
    ) -> None:
        tmp = bmesh.new()
        bmesh.ops.create_icosphere(tmp, subdivisions=subdivisions, radius=1.0)
        for v in tmp.verts:
            v.co.x *= scale[0]
            v.co.y *= scale[1]
            v.co.z *= scale[2]
        self._merge_tmp(tmp, center, rot_euler_xyz, hex_color)
        tmp.free()

    def add_extruded_poly_z(
        self,
        pts_xy: Sequence[tuple[float, float]],
        z0: float,
        z1: float,
        hex_color: int = 0xFFFFFF,
        center: tuple[float, float, float] = (0.0, 0.0, 0.0),
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
    ) -> None:
        """Extrudes a 2D polygon in Three.js XY from z0 to z1 (e.g., gable triangles, brackets)."""
        tmp = bmesh.new()
        back = [tmp.verts.new((x, y, z0)) for (x, y) in pts_xy]
        front = [tmp.verts.new((x, y, z1)) for (x, y) in pts_xy]
        n = len(pts_xy)
        tmp.faces.new(list(reversed(back)))
        tmp.faces.new(front)
        for i in range(n):
            ni = (i + 1) % n
            tmp.faces.new((back[i], back[ni], front[ni], front[i]))
        self._merge_tmp(tmp, center, rot_euler_xyz, hex_color)
        tmp.free()

    def add_framed_window(
        self,
        center: tuple[float, float, float],
        width: float,
        height: float,
        rot_y: float,
        frame_hex: int,
        sill_hex: int,
        win_builder: "SculptBuilder",
        mullion_v: int = 1,
        mullion_h: int = 1,
        depth: float = 0.09,
    ) -> None:
        """
        Adds a sculpted recessed window casing (sill, lintel, side jambs, mullions) onto `self`
        and a clean recessed glass pane onto `win_builder` (zero coplanar z-fighting!).
        """
        rot = Euler((0.0, rot_y, 0.0), "XYZ").to_matrix()
        c = Vector(center)

        def place_box(local_pos: tuple[float, float, float], size: tuple[float, float, float], col: int, bev: float = 0.0) -> None:
            wp = rot @ Vector(local_pos) + c
            self.add_box((wp.x, wp.y, wp.z), size, col, rot_euler_xyz=(0.0, rot_y, 0.0), bevel=bev)

        # Projecting sill & head lintel (cleanly proud of jambs by >= 18mm)
        place_box((0.0, -height * 0.5 - 0.028, 0.040), (width + 0.13, 0.056, depth + 0.04), sill_hex, 0.0)
        place_box((0.0, height * 0.5 + 0.026, 0.032), (width + 0.11, 0.052, depth + 0.025), frame_hex, 0.0)
        # Side jamb casings (front at +0.070, back embedded -0.020 into wall)
        for sx in (-1.0, 1.0):
            place_box((sx * (width * 0.5 + 0.024), 0.0, 0.025), (0.048, height + 0.02, depth), frame_hex, 0.0)
        # Vertical mullions (front at +0.052, cleanly 26mm proud of glass front +0.026 and 18mm behind jambs)
        for i in range(1, mullion_v + 1):
            mx = -width * 0.5 + width * (i / (mullion_v + 1))
            place_box((mx, 0.0, 0.034), (0.030, height, 0.036), frame_hex, 0.0)
        # Horizontal transoms (front at +0.044, cleanly stepped behind vertical mullions to avoid crossing z-fight)
        for j in range(1, mullion_h + 1):
            my = -height * 0.5 + height * (j / (mullion_h + 1))
            place_box((0.0, my, 0.029), (width, 0.028, 0.030), frame_hex, 0.0)

        # Recessed WindowGlass pane sitting cleanly 0.026m proud of backing wall (z=0.006..0.026) and recessed behind mullions
        wp_glass = rot @ Vector((0.0, 0.0, 0.016)) + c
        win_builder.add_box(
            (wp_glass.x, wp_glass.y, wp_glass.z),
            (width - 0.01, height - 0.01, 0.020),
            0xFFFFFF,
            rot_euler_xyz=(0.0, rot_y, 0.0),
        )

    def to_object(
        self,
        name: str,
        material: bpy.types.Material,
        parent: bpy.types.Object,
    ) -> bpy.types.Object:
        bmesh.ops.triangulate(self.bm, faces=list(self.bm.faces))
        bmesh.ops.recalc_face_normals(self.bm, faces=list(self.bm.faces))

        mesh = bpy.data.meshes.new(name + "_mesh")
        self.bm.to_mesh(mesh)
        self.bm.free()

        if len(mesh.polygons) > 0:
            mesh.polygons.foreach_set("use_smooth", [False] * len(mesh.polygons))

        if mesh.color_attributes:
            mesh.color_attributes.active_color_index = 0
            mesh.color_attributes.render_color_index = 0

        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.data.materials.append(material)
        obj.parent = parent
        obj.location = (0.0, 0.0, 0.0)
        bpy.context.view_layer.update()
        return obj


# ---------------------------------------------------------------------------
# Per-Building Raycast Hemisphere Vertex AO Baker (0.68..1.00)
# ---------------------------------------------------------------------------

def fibonacci_hemisphere_dirs(samples: int = 24) -> list[Vector]:
    dirs: list[Vector] = []
    golden_angle = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(samples):
        z = (i + 0.5) / samples
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = golden_angle * i
        d = Vector((math.cos(theta) * r, math.sin(theta) * r, z * 0.85 + 0.15)).normalized()
        dirs.append(d)
    return dirs


def bake_building_ao(
    shell_obj: bpy.types.Object,
    occluders: Sequence[bpy.types.Object],
    min_ao: float = 0.70,
    max_dist: float = 0.85,
) -> tuple[float, float]:
    """Bakes clean architectural crevice & under-eave AO into `shell_obj`'s Col attribute."""
    bpy.context.view_layer.update()
    all_verts: list[Vector] = []
    all_tris: list[tuple[int, int, int]] = []
    for obj in occluders:
        if obj.type != "MESH":
            continue
        mw = obj.matrix_world
        mesh = obj.data
        mesh.calc_loop_triangles()
        base = len(all_verts)
        for v in mesh.vertices:
            all_verts.append(mw @ v.co)
        for tri in mesh.loop_triangles:
            all_tris.append((base + tri.vertices[0], base + tri.vertices[1], base + tri.vertices[2]))

    if not all_tris:
        return (1.0, 1.0)

    bvh = BVHTree.FromPolygons(all_verts, all_tris)
    hemi_dirs = fibonacci_hemisphere_dirs(24)

    mesh = shell_obj.data
    col_attr = mesh.color_attributes.get("Col")
    if col_attr is None:
        return (1.0, 1.0)

    mw = shell_obj.matrix_world
    n_mat = mw.to_3x3().inverted_safe().transposed()
    obs_min = 1.0
    obs_max = 0.0

    for poly in mesh.polygons:
        fn = (n_mat @ poly.normal).normalized()
        if fn.length < 1e-6:
            fn = Vector((0.0, 0.0, 1.0))

        # Subtle upward sky bounce vs downward underside shading
        up_bias = 0.94 + 0.06 * max(-1.0, min(1.0, fn.z))

        for loop_idx in poly.loop_indices:
            v_co = mw @ mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            origin = v_co + fn * 0.008
            hits = 0.0
            valid = 0.0
            for d in hemi_dirs:
                nd = d.dot(fn)
                if nd <= 0.08:
                    continue
                valid += 1.0
                hit_loc, _, _, hit_dist = bvh.ray_cast(origin, d, max_dist)
                if hit_loc is not None:
                    w = 1.0 - (hit_dist / max_dist)
                    hits += w * w * 0.85 + 0.15
                elif d.z < -0.05 and origin.z > 0.0:
                    # Subtle ground bounce near y=0
                    t_g = -origin.z / d.z
                    if 0.0 < t_g < max_dist:
                        hits += 0.35 * (1.0 - t_g / max_dist)

            occ = (hits / valid) if valid > 0.0 else 0.0
            ao = max(min_ao, min(1.0, (1.0 - occ * 0.42) * up_bias))
            obs_min = min(obs_min, ao)
            obs_max = max(obs_max, ao)

            c = col_attr.data[loop_idx].color
            col_attr.data[loop_idx].color = (
                min(1.0, c[0] * ao),
                min(1.0, c[1] * ao),
                min(1.0, c[2] * ao),
                c[3],
            )

    return (obs_min, obs_max)


# ---------------------------------------------------------------------------
# Building 1: `bldg_bot` — beacon-plaza (Central Lookout Tower / Observatory)
# ---------------------------------------------------------------------------

def build_personal_advisor_tower(
    building_mat: bpy.types.Material,
    window_mat: bpy.types.Material,
) -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    root = bpy.data.objects.new("bldg_bot", None)
    bpy.context.collection.objects.link(root)

    sh = SculptBuilder(use_vertex_color=True)
    wg = SculptBuilder(use_vertex_color=False)

    # Palette (cohesive with Orcamily central plaza & studio-av craft)
    STONE_TOP = 0xBEC6BE
    STONE_EDGE = 0x9CA6A0
    STONE_SKIRT = 0x7E8983
    STONE_TRIM = 0xAAB4AE
    WALL_CREAM = 0xF2EDE2
    WALL_WARM = 0xE6DFD0
    QUOIN_STONE = 0xD5D9D1
    TIMBER_DARK = 0x4E3625
    TIMBER_WARM = 0x7C5638
    TIMBER_DECK = 0x936946
    DOOR_WOOD = 0x3F2B1D
    ROOF_TEAL = 0x317662
    ROOF_TEAL_DARK = 0x255E4E
    ROOF_RIB = 0x42917A
    BRASS_MAIN = 0xE2BA68
    BRASS_DARK = 0xB88F44
    BRASS_LENS = 0x48626B

    OCT_PHASE = math.pi / 8.0  # Flat face directly facing +Z (and cardinal directions!)

    def oct_ring(radius: float, y: float) -> list[tuple[float, float, float]]:
        return [
            (
                math.cos((i / 8.0) * math.tau + OCT_PHASE) * radius,
                y,
                math.sin((i / 8.0) * math.tau + OCT_PHASE) * radius,
            )
            for i in range(8)
        ]

    # 1. Octagonal Bluestone Terrace Plinth (skirt down to y=-0.22, flat plaza deck at y=+0.12)
    # Leaves generous perimeter at r=1.86 for dynamic MilestoneRig steles in Three.js!
    sh.add_loft(
        [
            oct_ring(2.14, -0.22),
            oct_ring(2.04, 0.06),
            oct_ring(1.98, 0.12),
        ],
        [STONE_SKIRT, STONE_EDGE, STONE_TOP],
    )
    # Raised inner octagonal dressed stone base podium directly beneath tower walls
    sh.add_loft(
        [
            oct_ring(1.18, 0.10),
            oct_ring(1.12, 0.24),
            oct_ring(1.06, 0.30),
        ],
        [STONE_EDGE, STONE_TRIM, STONE_TOP],
    )

    # 2. Warm Cream Octagonal Stone Tower Base (gently tapered, y=0.28..1.52)
    sh.add_loft(
        [
            oct_ring(1.00, 0.28),
            oct_ring(0.95, 0.88),
            oct_ring(0.88, 1.52),
        ],
        [WALL_WARM, WALL_CREAM, WALL_CREAM],
    )
    # Stone quoins along all 8 octagonal corners for unmistakable sculpted stonework
    for i in range(8):
        ang = (i / 8.0) * math.tau + OCT_PHASE
        ca, sa = math.cos(ang), math.sin(ang)
        for q_idx, qy in enumerate((0.46, 0.74, 1.02, 1.28)):
            t = (qy - 0.28) / 1.24
            r_q = 0.99 - t * 0.11
            qw = 0.11 if q_idx % 2 == 0 else 0.085
            sh.add_box(
                (ca * r_q, qy, sa * r_q),
                (qw, 0.14, 0.09),
                QUOIN_STONE,
                rot_euler_xyz=(0.0, -ang + math.pi * 0.5, 0.0),
            )

    # Molded stone cornice belt below the balcony
    sh.add_loft(
        [
            oct_ring(0.88, 1.44),
            oct_ring(0.96, 1.51),
            oct_ring(0.94, 1.55),
        ],
        [STONE_TRIM, STONE_TOP, STONE_EDGE],
    )

    # 3. Recessed Arched Doorway + Dressed Stone Entrance Steps (+Z front)
    # Flat +Z face sits at z ~ 0.92 * cos(pi/8) ≈ 0.85..0.90
    # Projecting stone portal surround + recessed dark timber arched door + glowing fanlight!
    door_z = 0.91
    # Side portal stone piers
    for sx in (-1.0, 1.0):
        sh.add_box((sx * 0.275, 0.64, door_z + 0.03), (0.11, 0.72, 0.17), STONE_TRIM)
        sh.add_box((sx * 0.285, 0.30, door_z + 0.04), (0.14, 0.09, 0.20), STONE_EDGE)
        sh.add_box((sx * 0.285, 0.97, door_z + 0.04), (0.14, 0.07, 0.19), STONE_TOP)

    # 7-piece arched stone voussoir ring curving cleanly over the recessed doorway!
    arch_cy = 0.95
    arch_r = 0.275
    for v_i in range(7):
        ang = math.pi * (0.08 + 0.84 * (v_i / 6.0))
        vx = math.cos(ang) * arch_r
        vy = arch_cy + math.sin(ang) * (arch_r * 0.92)
        is_key = v_i == 3
        sh.add_box(
            (vx, vy, door_z + (0.048 if is_key else 0.035)),
            (0.115 if is_key else 0.095, 0.135 if is_key else 0.105, 0.18 if is_key else 0.155),
            STONE_TOP if is_key else STONE_TRIM,
            rot_euler_xyz=(0.0, 0.0, ang - math.pi * 0.5),
        )

    # Recessed wooden door leaf + recessed arched transom fanlight (`WindowGlass`!)
    sh.add_box((0.0, 0.62, door_z - 0.045), (0.45, 0.68, 0.06), DOOR_WOOD)
    # Recessed door timber battens & brass ring pull
    for bx in (-0.12, 0.0, 0.12):
        sh.add_box((bx, 0.62, door_z - 0.012), (0.025, 0.62, 0.018), TIMBER_DARK)
    sh.add_box((0.0, 0.93, door_z - 0.008), (0.46, 0.045, 0.055), TIMBER_DARK, bevel=0.005)
    sh.add_octa_prism((0.14, 0.62, door_z - 0.002), (0.030, 0.036, 0.020), BRASS_MAIN)

    # Glowing semicircular fanlight window inside the stone arch (WindowGlass!)
    fan_pts = [(math.cos(math.pi * (k / 6.0)) * 0.21, math.sin(math.pi * (k / 6.0)) * 0.19) for k in range(7)]
    wg.add_extruded_poly_z(fan_pts, -0.015, 0.015, center=(0.0, 0.955, door_z - 0.028))
    # Radial brass fanlight spokes
    for spoke_ang in (0.55, math.pi * 0.5, math.pi - 0.55):
        sh.add_box(
            (math.cos(spoke_ang) * 0.10, 0.955 + math.sin(spoke_ang) * 0.095, door_z - 0.012),
            (0.020, 0.19, 0.022),
            TIMBER_DARK,
            rot_euler_xyz=(0.0, 0.0, spoke_ang - math.pi * 0.5),
        )

    # 3 Dressed Stone Entrance Steps + Flanking Low Stone Cheek Walls with Brass Lantern Caps
    sh.add_box((0.0, 0.24, 1.07), (0.86, 0.12, 0.24), STONE_TOP, bevel=0.010)
    sh.add_box((0.0, 0.16, 1.28), (0.94, 0.10, 0.24), STONE_TRIM, bevel=0.010)
    # Bottom step top sits cleanly at y=0.095 (25mm below plinth deck y=0.12 -> zero coplanar overlap)
    sh.add_box((0.0, 0.045, 1.50), (1.02, 0.10, 0.26), STONE_EDGE, bevel=0.010)
    # Step apron down into terrace
    for sx in (-1.0, 1.0):
        sh.add_box((sx * 0.50, 0.24, 1.24), (0.14, 0.26, 0.52), STONE_TRIM, bevel=0.010)
        sh.add_box((sx * 0.50, 0.39, 1.44), (0.16, 0.055, 0.16), BRASS_MAIN, bevel=0.008)

    # 4. Recessed Observatory Windows on the 7 non-door faces of the tower base
    for f_i in range(1, 8):
        face_ang = (f_i / 8.0) * math.tau + math.pi * 0.5  # f_i=0 is +Z (pi/2 in XZ -> (0, 1))
        # In Three.js: angle 0 = +Z -> (sin(a), cos(a))
        a_three = (f_i / 8.0) * math.tau
        wx = math.sin(a_three) * 0.875
        wz = math.cos(a_three) * 0.875
        if f_i in (1, 2, 6, 7):  # Prominent side/diagonal tall windows
            sh.add_framed_window(
                (wx, 0.90, wz),
                width=0.30,
                height=0.44,
                rot_y=a_three,
                frame_hex=TIMBER_DARK,
                sill_hex=STONE_TRIM,
                win_builder=wg,
                mullion_v=1,
                mullion_h=1,
            )
        elif f_i in (3, 5):  # Rear-flank cozy upper peep windows
            sh.add_framed_window(
                (wx, 1.02, wz),
                width=0.26,
                height=0.32,
                rot_y=a_three,
                frame_hex=TIMBER_DARK,
                sill_hex=STONE_TRIM,
                win_builder=wg,
                mullion_v=1,
                mullion_h=0,
            )

    # 5. Cantilevered Timber Gallery Balcony (y=1.52..1.84) + Knee Corbels + Balustrade
    sh.add_loft(
        [
            oct_ring(1.06, 1.50),
            oct_ring(1.22, 1.57),
            oct_ring(1.24, 1.63),
            oct_ring(1.20, 1.65),
        ],
        [TIMBER_DARK, TIMBER_WARM, TIMBER_DECK, TIMBER_DECK],
    )
    # 8 exact point-to-point angled timber support brackets under the cantilevered balcony
    for i in range(8):
        ang = (i / 8.0) * math.tau + OCT_PHASE
        ca, sa = math.cos(ang), math.sin(ang)
        sh.add_strut(
            (ca * 0.86, 1.32, sa * 0.86),
            (ca * 1.15, 1.56, sa * 1.15),
            width=0.072,
            thickness=0.082,
            hex_color=TIMBER_DARK,
        )

    # Octagonal timber & brass balcony railing (8 corner posts + intermediate balusters + top/mid rails)
    rail_r = 1.13
    rail_pts = [(math.cos((i / 8.0) * math.tau + OCT_PHASE) * rail_r, math.sin((i / 8.0) * math.tau + OCT_PHASE) * rail_r) for i in range(8)]
    for i in range(8):
        x0, z0 = rail_pts[i]
        x1, z1 = rail_pts[(i + 1) % 8]
        # Corner newel post + brass cap
        sh.add_box((x0, 1.78, z0), (0.072, 0.30, 0.072), TIMBER_DARK)
        sh.add_octa_prism((x0, 1.95, z0), (0.044, 0.046, 0.044), BRASS_MAIN)
        # Edge rails (top handrail & lower curb rail)
        mx, mz = (x0 + x1) * 0.5, (z0 + z1) * 0.5
        edge_len = math.hypot(x1 - x0, z1 - z0)
        edge_yaw = math.atan2(x1 - x0, z1 - z0)
        sh.add_box((mx, 1.89, mz), (0.056, 0.046, edge_len), TIMBER_WARM, rot_euler_xyz=(0.0, edge_yaw, 0.0))
        sh.add_box((mx, 1.69, mz), (0.042, 0.036, edge_len), TIMBER_DARK, rot_euler_xyz=(0.0, edge_yaw, 0.0))
        # 2 slender brass-toned balusters per octagon side
        for u in (0.33, 0.67):
            bx = x0 + (x1 - x0) * u
            bz = z0 + (z1 - z0) * u
            sh.add_box((bx, 1.79, bz), (0.028, 0.21, 0.028), BRASS_DARK)

    # 6. Miniature Brass Telescope Silhouette on the Balcony (front-right sector, bold readable silhouette!)
    tele_x, tele_z = 0.68, 0.78
    tele_deck_y = 1.64
    # 3 sturdy tripod legs planted solidly into the balcony deck
    for leg_i in range(3):
        la = leg_i * (math.tau / 3.0) + 0.45
        p_foot = (tele_x + math.cos(la) * 0.14, tele_deck_y - 0.01, tele_z + math.sin(la) * 0.14)
        p_top = (tele_x + math.cos(la) * 0.02, tele_deck_y + 0.38, tele_z + math.sin(la) * 0.02)
        sh.add_strut(p_foot, p_top, width=0.024, thickness=0.024, hex_color=TIMBER_DARK)
    # Brass tripod head & alt-azimuth mount fork
    sh.add_cylinder((tele_x, tele_deck_y + 0.39, tele_z), 0.044, 0.038, 0.065, 8, BRASS_MAIN)
    sh.add_box((tele_x, tele_deck_y + 0.46, tele_z), (0.042, 0.105, 0.065), BRASS_DARK, rot_euler_xyz=(0.0, 0.66, 0.0))
    # Main stepped brass telescope optical tube aimed out over the harbor (+X/+Z, pitched up ~28 deg!)
    t_yaw = 0.66
    t_pitch = -0.50  # Tilts +Z end upward!
    t_rot = Euler((t_pitch, t_yaw, 0.0), "YXZ").to_matrix()
    t_pivot = Vector((tele_x, tele_deck_y + 0.51, tele_z))

    def tele_part(local_z: float, r_b: float, r_t: float, length: float, col: int, y_off: float = 0.0) -> None:
        wp = t_rot @ Vector((0.0, y_off, local_z)) + t_pivot
        eul = (t_rot @ Euler((math.pi * 0.5, 0.0, 0.0), "XYZ").to_matrix()).to_euler("XYZ")
        sh.add_cylinder((wp.x, wp.y, wp.z), r_b, r_t, length, 8, col, rot_euler_xyz=(eul.x, eul.y, eul.z))

    tele_part(-0.22, 0.024, 0.030, 0.15, BRASS_DARK)    # Eyepiece drawtube
    tele_part(-0.02, 0.044, 0.056, 0.34, BRASS_MAIN)    # Main tapered brass barrel
    tele_part(0.22, 0.064, 0.072, 0.20, BRASS_MAIN)     # Objective dew shield projecting clearly past rail!
    tele_part(0.31, 0.058, 0.058, 0.035, BRASS_LENS)    # Front optical objective glass rim
    tele_part(0.08, 0.018, 0.020, 0.22, BRASS_DARK, y_off=0.076)  # Tiny finder scope atop tube!
    # Brass mounting rings around barrel
    for rz in (-0.10, 0.10):
        tele_part(rz, 0.058, 0.058, 0.030, BRASS_DARK)

    # 7. Upper Octagonal Observatory Lantern Room (y=1.63..2.30)
    sh.add_loft(
        [
            oct_ring(0.70, 1.62),
            oct_ring(0.68, 1.76),
        ],
        [WALL_WARM, WALL_CREAM],
    )
    # Recessed glowing octagonal lantern glazing wrapped by 8 crisp timber corner piers & horizontal mullions!
    sh.add_cylinder((0.0, 2.02, 0.0), 0.58, 0.58, 0.52, 8, TIMBER_DARK, phase_rad=OCT_PHASE)  # solid inner core
    wg.add_cylinder((0.0, 2.02, 0.0), 0.625, 0.625, 0.48, 8, 0xFFFFFF, phase_rad=OCT_PHASE)
    for i in range(8):
        ang = (i / 8.0) * math.tau + OCT_PHASE
        ca, sa = math.cos(ang), math.sin(ang)
        sh.add_box(
            (ca * 0.66, 2.02, sa * 0.66),
            (0.082, 0.56, 0.082),
            TIMBER_DARK,
            rot_euler_xyz=(0.0, -ang, 0.0),
        )
        # Mid-face slender vertical mullion
        m_ang = ang + math.pi / 8.0
        sh.add_box(
            (math.cos(m_ang) * 0.615, 2.02, math.sin(m_ang) * 0.615),
            (0.028, 0.50, 0.042),
            BRASS_DARK,
            rot_euler_xyz=(0.0, -m_ang, 0.0),
        )
    # Horizontal sill & eave frieze collar framing the lantern windows
    sh.add_loft([oct_ring(0.71, 1.74), oct_ring(0.71, 1.80)], [TIMBER_DARK, TIMBER_WARM])
    sh.add_loft([oct_ring(0.71, 2.24), oct_ring(0.76, 2.31)], [TIMBER_DARK, TIMBER_WARM])

    # 8. Teal-Green Hipped Octagonal Roof with Curved Flare, Exact Hip-Ridge Ribs & Brass Finial
    # Underside radial eave rafters (exact point-to-point from lantern wall out to drip eave!)
    for i in range(8):
        ang = (i / 8.0) * math.tau + OCT_PHASE
        ca, sa = math.cos(ang), math.sin(ang)
        sh.add_strut(
            (ca * 0.66, 2.27, sa * 0.66),
            (ca * 1.12, 2.24, sa * 1.12),
            width=0.058,
            thickness=0.052,
            hex_color=TIMBER_DARK,
        )

    # Thick overhanging curved hipped roof profile (flared pagoda-inspired eaves -> steep upper hip!)
    sh.add_loft(
        [
            oct_ring(1.14, 2.25),
            oct_ring(1.17, 2.32),
            oct_ring(0.84, 2.58),
            oct_ring(0.46, 2.94),
            oct_ring(0.16, 3.16),
        ],
        [ROOF_TEAL_DARK, ROOF_TEAL, ROOF_TEAL, ROOF_TEAL_DARK, ROOF_RIB],
    )
    # 8 sculpted hip-ridge tile ribs hugging every octagonal roof corner point-to-point!
    for i in range(8):
        ang = (i / 8.0) * math.tau + OCT_PHASE
        ca, sa = math.cos(ang), math.sin(ang)
        # Lower flared hip rib: (1.17, 2.33) -> (0.84, 2.60)
        sh.add_strut(
            (ca * 1.18, 2.33, sa * 1.18),
            (ca * 0.84, 2.60, sa * 0.84),
            width=0.062,
            thickness=0.054,
            hex_color=ROOF_RIB,
        )
        # Mid-to-upper steep hip rib: (0.84, 2.60) -> (0.46, 2.96) -> (0.16, 3.18)
        sh.add_strut(
            (ca * 0.84, 2.60, sa * 0.84),
            (ca * 0.46, 2.96, sa * 0.46),
            width=0.058,
            thickness=0.050,
            hex_color=ROOF_RIB,
        )
        sh.add_strut(
            (ca * 0.46, 2.96, sa * 0.46),
            (ca * 0.16, 3.18, sa * 0.16),
            width=0.052,
            thickness=0.046,
            hex_color=ROOF_RIB,
        )
        # Subtle upturned brass eave corner tip
        sh.add_octa_prism((ca * 1.19, 2.33, sa * 1.19), (0.036, 0.032, 0.036), BRASS_MAIN)

    # Small charming front dormer vent peeking from +Z roof slope (glass cleanly 22mm proud of dormer face z=0.78)
    sh.add_box((0.0, 2.66, 0.66), (0.28, 0.22, 0.24), WALL_CREAM)
    wg.add_box((0.0, 2.66, 0.790), (0.16, 0.14, 0.024))
    sh.add_box((0.0, 2.79, 0.69), (0.36, 0.045, 0.30), ROOF_TEAL_DARK, rot_euler_xyz=(0.18, 0.0, 0.0))

    # Sculpted Brass Roof Crown & Ridge Finial Spire (y=3.14..3.52)
    sh.add_cylinder((0.0, 3.17, 0.0), 0.18, 0.11, 0.10, 8, BRASS_DARK, phase_rad=OCT_PHASE)
    sh.add_octa_prism((0.0, 3.27, 0.0), (0.105, 0.115, 0.105), BRASS_MAIN, subdivisions=1)
    sh.add_cone((0.0, 3.41, 0.0), 0.042, 0.24, 8, BRASS_MAIN, phase_rad=OCT_PHASE)
    # Compass cardinal crossbar near spire top
    sh.add_box((0.0, 3.36, 0.0), (0.24, 0.020, 0.020), BRASS_DARK)
    sh.add_box((0.0, 3.36, 0.0), (0.020, 0.020, 0.24), BRASS_DARK)

    shell_obj = sh.to_object("bldg_bot_shell", building_mat, root)
    win_obj = wg.to_object("bldg_bot_windows", window_mat, root)
    bake_building_ao(shell_obj, [shell_obj, win_obj], min_ao=0.70, max_dist=0.90)
    return root, [shell_obj, win_obj]


# ---------------------------------------------------------------------------
# Building 2: `bldg_bot-3` — printshop (Editorial Pavilion / Gazette Kiosk)
# ---------------------------------------------------------------------------

def build_editorial_pavilion(
    building_mat: bpy.types.Material,
    window_mat: bpy.types.Material,
) -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    root = bpy.data.objects.new("bldg_bot-3", None)
    bpy.context.collection.objects.link(root)

    sh = SculptBuilder(use_vertex_color=True)
    wg = SculptBuilder(use_vertex_color=False)

    # Palette (warm editorial paper, celadon tile, walnut timber, signature green accent)
    STONE_TOP = 0xB8C0B8
    STONE_EDGE = 0x99A39D
    STONE_SKIRT = 0x7E8882
    WALL_CREAM = 0xEFE8DA
    WALL_DADO = 0xC8BEB0
    TIMBER_DARK = 0x563A26
    TIMBER_WARM = 0x8C6342
    TIMBER_LIGHT = 0xAD825B
    DOOR_PANEL = 0x422E20
    ROOF_CELADON = 0x2E715D
    ROOF_CELADON_DARK = 0x235948
    ROOF_TILE_HI = 0x3D8A73
    AWNING_GREEN = 0x2F966A
    AWNING_CREAM = 0xF5EFE2
    WECHAT_GREEN = 0x2AA862
    PAPER_CREAM = 0xFAF6EB
    PAPER_MINT = 0xD2EFE0
    PAPER_CORAL = 0xF2C6B4
    CORK_TAN = 0xB98E62
    BRASS_WARM = 0xDDB565
    IRON_DARK = 0x2A3238

    # 1. Chamfered Stone Terrace Plinth (skirt down to y=-0.22, top at y=+0.14)
    plinth_pts = [
        (-1.24, -1.00),
        (1.26, -1.00),
        (1.44, -0.74),
        (1.44, 0.74),
        (1.18, 1.04),
        (-1.16, 1.04),
        (-1.40, 0.76),
        (-1.40, -0.74),
    ]
    sh.add_loft(
        [
            [(x * 1.06, -0.22, z * 1.06) for (x, z) in plinth_pts],
            [(x * 1.02, 0.08, z * 1.02) for (x, z) in plinth_pts],
            [(x, 0.14, z) for (x, z) in plinth_pts],
        ],
        [STONE_SKIRT, STONE_EDGE, STONE_TOP],
    )

    # Front timber porch deck planks + 2 wide cedar steps facing +Z (aligned with door at x=-0.32)
    for p_i in range(4):
        pz = 0.64 + p_i * 0.115
        sh.add_box((-0.32, 0.165, pz), (1.02, 0.042, 0.098), TIMBER_LIGHT if p_i % 2 == 0 else TIMBER_WARM)
    sh.add_box((-0.32, 0.105, 1.12), (0.92, 0.085, 0.25), TIMBER_LIGHT, bevel=0.010)
    sh.add_box((-0.32, 0.032, 1.32), (1.02, 0.090, 0.25), TIMBER_WARM, bevel=0.010)
    # Grounding stone riser beneath front steps down to y=-0.12
    sh.add_box((-0.32, -0.05, 1.22), (0.98, 0.16, 0.42), STONE_SKIRT)

    # 2. Main Editorial Pavilion Body with Genuine Recessed Doorway (+Z)
    # Rear & right solid bulk (x=-0.88..+0.84, z=-0.62..+0.52)
    sh.add_box((-0.02, 0.71, -0.05), (1.72, 1.14, 1.14), WALL_CREAM)
    # Front-left pier beside door recess (x=-0.88..-0.58, z=+0.50..+0.64)
    sh.add_box((-0.73, 0.71, 0.57), (0.30, 1.14, 0.14), WALL_CREAM)
    # Front-right gazette wall (x=-0.06..+0.84, z=+0.50..+0.64)
    sh.add_box((0.39, 0.71, 0.57), (0.90, 1.14, 0.14), WALL_CREAM)
    # Front upper lintel wall above doorway & transom (y=1.12..1.28)
    sh.add_box((-0.32, 1.20, 0.57), (0.54, 0.16, 0.14), WALL_CREAM)

    # Stone/plaster dado base trim wrapping the building walls (rear dado stops at z=+0.50, cleanly behind recessed door!)
    sh.add_box((-0.02, 0.25, -0.07), (1.76, 0.22, 1.14), WALL_DADO)
    sh.add_box((-0.73, 0.25, 0.58), (0.32, 0.22, 0.16), WALL_DADO)
    sh.add_box((0.39, 0.25, 0.58), (0.92, 0.22, 0.16), WALL_DADO)

    # Timber corner posts & eave frieze beams
    for sx in (-0.87, 0.83):
        for sz in (-0.61, 0.62):
            sh.add_box((sx, 0.72, sz), (0.085, 1.18, 0.085), TIMBER_DARK)
    sh.add_box((-0.02, 1.26, 0.63), (1.78, 0.075, 0.075), TIMBER_DARK)
    sh.add_box((-0.02, 1.26, -0.62), (1.78, 0.075, 0.075), TIMBER_DARK)

    # 3. Recessed Doorway + Warm Lantern Transom + Timber Porch (+Z front-left)
    # Deep recessed timber door panel at z=+0.52 (0.12 recess behind z=+0.64 front wall, front face z=0.545!)
    sh.add_box((-0.32, 0.55, 0.52), (0.48, 0.76, 0.05), DOOR_PANEL)
    # Upper door glass inset (`WindowGlass`, front z=0.567 -> 22mm proud of door leaf) + mullions + brass handle
    wg.add_box((-0.32, 0.68, 0.556), (0.28, 0.26, 0.022))
    sh.add_box((-0.32, 0.68, 0.573), (0.026, 0.26, 0.024), TIMBER_DARK)
    sh.add_box((-0.32, 0.68, 0.569), (0.28, 0.026, 0.020), TIMBER_DARK)
    sh.add_box((-0.14, 0.50, 0.565), (0.022, 0.11, 0.032), BRASS_WARM)

    # Door jambs & heavy transom divider beam
    for dx in (-0.565, -0.075):
        sh.add_box((dx, 0.64, 0.59), (0.068, 0.98, 0.14), TIMBER_DARK)
    sh.add_box((-0.32, 0.94, 0.60), (0.58, 0.062, 0.15), TIMBER_DARK)

    # WARM LANTERN TRANSOM above door (y=0.97..1.13, recessed glowing multi-pane lantern window!)
    wg.add_box((-0.32, 1.05, 0.55), (0.46, 0.16, 0.030))
    for tx in (-0.43, -0.32, -0.21):
        sh.add_box((tx, 1.05, 0.57), (0.026, 0.17, 0.045), TIMBER_DARK)
    sh.add_box((-0.32, 1.14, 0.61), (0.62, 0.065, 0.16), TIMBER_DARK)

    # Timber Porch Canopy + 2 Chamfered Columns + Hanging Warm Porch Lantern
    for px in (-0.76, 0.12):
        sh.add_box((px, 0.24, 1.00), (0.12, 0.12, 0.12), STONE_EDGE)
        sh.add_box((px, 0.71, 1.00), (0.072, 0.90, 0.072), TIMBER_DARK)
        # Diagonal decorative porch knee brackets
        sh.add_box((px, 1.06, 0.88), (0.052, 0.052, 0.24), TIMBER_WARM, rot_euler_xyz=(0.68, 0.0, 0.0))
    # Front porch header beam (lifted slightly so glowing lantern transom shines clearly beneath!)
    sh.add_box((-0.32, 1.14, 1.00), (1.00, 0.070, 0.072), TIMBER_DARK)
    # Sloped celadon-tiled porch roof over entrance
    sh.add_box((-0.32, 1.24, 0.86), (1.12, 0.065, 0.56), ROOF_CELADON, rot_euler_xyz=(0.24, 0.0, 0.0), bevel=0.008)
    for rx in (-0.76, -0.54, -0.32, -0.10, 0.12):
        sh.add_box((rx, 1.28, 0.86), (0.042, 0.036, 0.56), ROOF_TILE_HI, rot_euler_xyz=(0.24, 0.0, 0.0))

    # Hanging Warm Brass Lantern offset slightly to porch right so both transom AND lantern shine!
    sh.add_box((-0.02, 1.09, 0.96), (0.022, 0.09, 0.022), IRON_DARK)
    sh.add_box((-0.02, 1.035, 0.96), (0.13, 0.030, 0.13), BRASS_WARM)
    wg.add_box((-0.02, 0.965, 0.96), (0.090, 0.11, 0.090))
    sh.add_box((-0.02, 0.905, 0.96), (0.11, 0.026, 0.11), BRASS_WARM)

    # Small signature emerald editorial emblem badge on porch fascia
    sh.add_octa_prism((-0.32, 1.19, 1.15), (0.092, 0.092, 0.046), WECHAT_GREEN, subdivisions=1)

    # 4. Front-Right Gazette Showcase Window + Striped Awning + Counter with Stacked Papers
    sh.add_framed_window(
        (0.42, 0.74, 0.64),
        width=0.56,
        height=0.38,
        rot_y=0.0,
        frame_hex=TIMBER_DARK,
        sill_hex=TIMBER_WARM,
        win_builder=wg,
        mullion_v=2,
        mullion_h=1,
    )
    # Cantilevered cedar gazette pickup counter + brackets + miniature stacked broadsheets!
    sh.add_box((0.42, 0.50, 0.76), (0.68, 0.055, 0.24), TIMBER_LIGHT, bevel=0.008)
    for bx in (0.18, 0.66):
        sh.add_box((bx, 0.42, 0.72), (0.045, 0.14, 0.18), TIMBER_DARK, rot_euler_xyz=(0.45, 0.0, 0.0))
    # Neat stacks of freshly printed gazettes on counter
    sh.add_box((0.28, 0.555, 0.77), (0.16, 0.055, 0.13), PAPER_CREAM, rot_euler_xyz=(0.0, 0.12, 0.0))
    sh.add_box((0.52, 0.548, 0.76), (0.15, 0.040, 0.12), PAPER_MINT, rot_euler_xyz=(0.0, -0.18, 0.0))

    # Striped Sloped Editorial Awning above gazette window (alternating cream & teal-green ribs!)
    n_stripes = 7
    awning_w = 0.76
    stripe_w = awning_w / n_stripes
    for s_i in range(n_stripes):
        sx = 0.42 - awning_w * 0.5 + stripe_w * (s_i + 0.5)
        s_col = AWNING_GREEN if s_i % 2 == 0 else AWNING_CREAM
        sh.add_box((sx, 1.04, 0.80), (stripe_w * 0.96, 0.042, 0.34), s_col, rot_euler_xyz=(0.42, 0.0, 0.0))
        # Cute scalloped hanging valance tab at awning front edge
        sh.add_box((sx, 0.945, 0.955), (stripe_w * 0.92, 0.075, 0.025), s_col)
    # Iron awning side support rods
    for ax in (0.06, 0.78):
        sh.add_box((ax, 0.98, 0.78), (0.020, 0.020, 0.32), IRON_DARK, rot_euler_xyz=(-0.38, 0.0, 0.0))

    # Side & Rear Recessed Windows + Cozy Left Movable-Type Alcove Shelf
    sh.add_framed_window((0.84, 0.76, -0.02), 0.46, 0.38, math.pi * 0.5, TIMBER_DARK, TIMBER_WARM, wg, 1, 1)
    sh.add_framed_window((-0.02, 0.78, -0.62), 0.54, 0.36, math.pi, TIMBER_DARK, TIMBER_WARM, wg, 2, 1)

    # Left-flank (-X) covered movable-type / archive tray shelf (echoing printshop identity!)
    sh.add_box((-1.02, 1.06, -0.04), (0.38, 0.052, 0.96), ROOF_CELADON, rot_euler_xyz=(0.0, 0.0, 0.24))
    for post_z in (-0.44, 0.36):
        sh.add_box((-1.10, 0.60, post_z), (0.055, 0.92, 0.055), TIMBER_DARK)
    for row_i, ry in enumerate((0.40, 0.64, 0.86)):
        sh.add_box((-0.96, ry, -0.04), (0.18, 0.042, 0.80), TIMBER_WARM)
        # Tiny colorful type trays / paper folios on shelves
        sh.add_box((-0.97, ry + 0.045, -0.22 + row_i * 0.16), (0.12, 0.05, 0.20), PAPER_CREAM if row_i % 2 == 0 else PAPER_MINT)

    # 5. Charming Freestanding Miniature Editorial Noticeboard Frame (front-right terrace)
    nb_c = Vector((1.00, 0.14, 0.58))
    nb_yaw = -0.46  # Gently angled toward arriving visitor
    nb_rot = Euler((0.0, nb_yaw, 0.0), "XYZ").to_matrix()

    def nb_box(lpos: tuple[float, float, float], size: tuple[float, float, float], col: int, lrot: tuple[float, float, float] = (0.0, 0.0, 0.0), bev: float = 0.0) -> None:
        wp = nb_rot @ Vector(lpos) + nb_c
        r_mat = nb_rot @ Euler(lrot, "XYZ").to_matrix()
        eul = r_mat.to_euler("XYZ")
        sh.add_box((wp.x, wp.y, wp.z), size, col, rot_euler_xyz=(eul.x, eul.y, eul.z), bevel=bev)

    # Twin timber posts + stone footings + wooden frame + cork board + miniature pitched tile hood!
    for sx in (-0.23, 0.23):
        nb_box((sx, 0.04, 0.0), (0.085, 0.10, 0.085), STONE_EDGE)
        nb_box((sx, 0.44, 0.0), (0.048, 0.86, 0.048), TIMBER_DARK)
    nb_box((0.0, 0.56, 0.0), (0.50, 0.40, 0.040), TIMBER_WARM)      # Outer noticeboard frame (local_z -0.020..+0.020)
    nb_box((0.0, 0.56, 0.024), (0.42, 0.32, 0.024), CORK_TAN)       # Cork pinboard face (front +0.036, 16mm proud of frame!)
    nb_box((0.0, 0.72, 0.042), (0.36, 0.042, 0.028), WECHAT_GREEN)  # Editorial masthead bar (front +0.056, 20mm proud of cork!)
    # 4 tiny pinned gazette sheets cleanly 18mm proud of cork face (+0.036 -> front +0.054)
    nb_box((-0.11, 0.61, 0.044), (0.14, 0.11, 0.020), PAPER_CREAM, (0.0, 0.0, 0.05))
    nb_box((0.09, 0.60, 0.044), (0.15, 0.12, 0.020), PAPER_MINT, (0.0, 0.0, -0.04))
    nb_box((-0.09, 0.47, 0.044), (0.13, 0.10, 0.020), PAPER_CORAL, (0.0, 0.0, -0.06))
    nb_box((0.10, 0.47, 0.044), (0.14, 0.09, 0.020), PAPER_CREAM, (0.0, 0.0, 0.03))
    # Miniature pitched celadon tile rain-hood atop noticeboard
    nb_box((0.0, 0.84, 0.06), (0.60, 0.040, 0.17), ROOF_CELADON, (0.38, 0.0, 0.0))
    nb_box((0.0, 0.84, -0.06), (0.60, 0.040, 0.17), ROOF_CELADON_DARK, (-0.38, 0.0, 0.0))
    nb_box((0.0, 0.885, 0.0), (0.62, 0.042, 0.042), TIMBER_DARK)

    # 6. Tiled Overhanging Pitched Gable Roof + Gable Infill + Rooftop Skylight Cupola
    # Triangular gable infill walls at +X and -X (ridge runs along X so front +Z & rear -Z get wide overhanging eaves!)
    # Wait: ridge running along Z (front-to-back) vs X (left-to-right)?
    # Running ridge along X gives a welcoming broad front eave overhang facing +Z AND crisp triangular timber gables on left/right!
    gable_pts = [(-0.62, 1.26), (0.62, 1.26), (0.0, 1.88)]
    # Extrude in X by rotating 90 deg around Y (recessed 22mm inside main walls x=-0.88/+0.84 to avoid coplanar overlap!)
    for gx, sgn in ((-0.808, -1.0), (0.768, 1.0)):
        sh.add_extruded_poly_z(gable_pts, -0.050, 0.050, WALL_CREAM, center=(gx, 0.0, 0.0), rot_euler_xyz=(0.0, math.pi * 0.5, 0.0))
        # Exposed decorative timber gable truss collar & king-post (cleanly proud of gable outer face)
        sh.add_box((gx + sgn * 0.056, 1.54, 0.0), (0.045, 0.50, 0.055), TIMBER_DARK)
        sh.add_box((gx + sgn * 0.050, 1.48, 0.0), (0.038, 0.055, 0.72), TIMBER_DARK)

    # Two generous overhanging pitched roof planes (overhang +0.34m on sides and eaves!)
    slope_pitch = 0.64  # ~36.6 deg cozy cottage pitch
    slope_len = 1.20
    roof_w = 2.24
    for side in (-1.0, 1.0):  # +1 = front (+Z) slope, -1 = rear (-Z) slope
        ang_x = side * slope_pitch
        cy = 1.54
        cz = side * 0.44
        # Thick beveled roof slab
        sh.add_box(
            (-0.02, cy, cz),
            (roof_w, 0.078, slope_len),
            ROOF_CELADON if side > 0 else ROOF_CELADON_DARK,
            rot_euler_xyz=(ang_x, 0.0, 0.0),
            bevel=0.010,
        )
        # Sculpted barrel-tile vertical ribs running down the slope (9 distinct ribs!)
        rot_s = Euler((ang_x, 0.0, 0.0), "XYZ").to_matrix()
        for r_i in range(9):
            rx = -1.02 + r_i * 0.25
            rp = rot_s @ Vector((rx, 0.046, 0.0)) + Vector((-0.02, cy, cz))
            sh.add_box((rp.x, rp.y, rp.z), (0.052, 0.036, slope_len * 0.99), ROOF_TILE_HI, rot_euler_xyz=(ang_x, 0.0, 0.0))
        # Exposed underside eave rafters
        for rx in (-0.96, -0.48, 0.0, 0.48, 0.96):
            rf = rot_s @ Vector((rx, -0.050, 0.0)) + Vector((-0.02, cy, cz))
            sh.add_box((rf.x, rf.y, rf.z), (0.052, 0.048, slope_len * 0.96), TIMBER_DARK, rot_euler_xyz=(ang_x, 0.0, 0.0))
        # Thick bargeboard trim on left & right gable ends
        for gx in (-1.12, 1.08):
            bg = rot_s @ Vector((0.0, 0.0, 0.0)) + Vector((gx, cy, cz))
            sh.add_box((bg.x, bg.y, bg.z), (0.068, 0.105, slope_len + 0.04), TIMBER_DARK, rot_euler_xyz=(ang_x, 0.0, 0.0))

    # Sculpted ridge cap beam + upturned brass ridge end-finials
    sh.add_box((-0.02, 1.92, 0.0), (roof_w + 0.10, 0.095, 0.115), ROOF_CELADON_DARK, bevel=0.012)
    for rx in (-1.15, 1.11):
        sh.add_box((rx, 1.96, 0.0), (0.075, 0.13, 0.085), BRASS_WARM)

    # Charming rooftop editorial skylight cupola perched along the center ridge!
    sh.add_box((0.02, 2.04, 0.0), (0.64, 0.24, 0.38), TIMBER_DARK)
    # Skylight glass cleanly 22mm proud of cupola wall (z=±0.190 -> outer glass ±0.212)
    wg.add_box((0.02, 2.06, 0.200), (0.50, 0.13, 0.024))
    wg.add_box((0.02, 2.06, -0.200), (0.50, 0.13, 0.024))
    for cx in (-0.14, 0.02, 0.18):
        sh.add_box((cx, 2.06, 0.216), (0.026, 0.14, 0.028), TIMBER_DARK)
    # Mini pitched cap on skylight cupola
    for side in (-1.0, 1.0):
        sh.add_box((0.02, 2.21, side * 0.14), (0.78, 0.052, 0.34), ROOF_TILE_HI, rot_euler_xyz=(side * 0.44, 0.0, 0.0))
    sh.add_box((0.02, 2.28, 0.0), (0.82, 0.055, 0.068), TIMBER_DARK)

    # Compact editorial chimney stack on rear-left
    sh.add_box((-0.58, 1.88, -0.36), (0.20, 0.46, 0.20), STONE_EDGE)
    sh.add_box((-0.58, 2.13, -0.36), (0.26, 0.06, 0.26), TIMBER_DARK)

    shell_obj = sh.to_object("bldg_bot-3_shell", building_mat, root)
    win_obj = wg.to_object("bldg_bot-3_windows", window_mat, root)
    bake_building_ao(shell_obj, [shell_obj, win_obj], min_ao=0.70, max_dist=0.85)
    return root, [shell_obj, win_obj]


# ---------------------------------------------------------------------------
# Building 3: `bldg_bot-11` — glass-pavilion (Minimalist Monochrome Gallery Studio)
# ---------------------------------------------------------------------------

def build_monochrome_gallery(
    building_mat: bpy.types.Material,
    window_mat: bpy.types.Material,
) -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    root = bpy.data.objects.new("bldg_bot-11", None)
    bpy.context.collection.objects.link(root)

    sh = SculptBuilder(use_vertex_color=True)
    wg = SculptBuilder(use_vertex_color=False)

    # Crisp Monochrome Architectural Palette (minimalist gallery aesthetic)
    CONCRETE_SKIRT = 0x8F9591
    STONE_PLINTH = 0xDDDAD2
    STONE_STEP = 0xE7E4DC
    WHITE_ARCH = 0xF4F1EA
    WHITE_SHADOW = 0xE5E1D8
    CHARCOAL_MAIN = 0x2F353C
    CHARCOAL_DARK = 0x20252A
    CHARCOAL_MID = 0x464F58
    SOFFIT_OAK = 0xCCB89D
    GRAVEL_ROOF = 0x8F9699
    BRASS_SLIM = 0xE2BD72
    FOLIAGE_OLIVE = 0x4E7A5B

    # 1. Clean Architectural Plinth + Shadow Reveal + Floating Stone Steps (skirt to y=-0.22)
    # Tapered architectural concrete base skirt (-0.22 to +0.10)
    base_pts = [
        (-1.28, -0.96),
        (1.30, -0.96),
        (1.36, -0.90),
        (1.36, 0.88),
        (1.30, 0.94),
        (-1.28, 0.94),
        (-1.34, 0.88),
        (-1.34, -0.90),
    ]
    sh.add_loft(
        [
            [(x * 1.05, -0.22, z * 1.05) for (x, z) in base_pts],
            [(x * 1.01, 0.08, z * 1.01) for (x, z) in base_pts],
            [(x, 0.11, z) for (x, z) in base_pts],
        ],
        [CONCRETE_SKIRT, STONE_PLINTH, STONE_PLINTH],
    )
    # Recessed dark shadow-gap reveal (modern gallery signature!)
    sh.add_box((0.01, 0.135, -0.01), (2.56, 0.05, 1.78), CHARCOAL_DARK)
    # Crisp cantilevered upper travertine gallery podium deck (y=0.14..0.22)
    sh.add_box((0.01, 0.18, -0.01), (2.68, 0.085, 1.88), STONE_STEP, bevel=0.010)

    # Clean Wide Architectural Plinth Steps at +Z front (spanning x=-0.94..+0.44)
    sh.add_box((-0.24, 0.14, 1.02), (1.36, 0.075, 0.24), STONE_STEP, bevel=0.008)
    sh.add_box((-0.24, 0.075, 1.22), (1.44, 0.075, 0.24), STONE_PLINTH, bevel=0.008)
    sh.add_box((-0.24, 0.015, 1.42), (1.52, 0.075, 0.24), WHITE_SHADOW, bevel=0.008)
    # Grounded concrete apron beneath steps down to y=-0.16
    sh.add_box((-0.24, -0.07, 1.18), (1.46, 0.18, 0.56), CONCRETE_SKIRT)

    # 2. Charcoal Architectural Left Wing (-X) with Deep Recessed Gallery Door
    # Rear & left solid charcoal mass (x=-1.14..-0.34, y=0.22..1.38, z=-0.72..+0.42)
    sh.add_box((-0.74, 0.80, -0.15), (0.80, 1.16, 1.14), CHARCOAL_MAIN, bevel=0.010)
    # Projecting charcoal entrance side cheeks framing the recessed front entrance portal
    sh.add_box((-1.08, 0.80, 0.50), (0.14, 1.16, 0.22), CHARCOAL_MAIN, bevel=0.008)
    sh.add_box((-0.40, 0.80, 0.50), (0.14, 1.16, 0.22), CHARCOAL_MAIN, bevel=0.008)
    sh.add_box((-0.74, 1.24, 0.50), (0.80, 0.28, 0.22), CHARCOAL_MAIN, bevel=0.008)

    # Crisp off-white architectural portal liner inside entrance recess (front z=0.630, 20mm proud of cheeks z=0.610; side liners stop below top liner!)
    sh.add_box((-0.74, 1.084, 0.52), (0.56, 0.048, 0.22), WHITE_ARCH)
    sh.add_box((-1.00, 0.64, 0.52), (0.045, 0.84, 0.22), WHITE_ARCH)
    sh.add_box((-0.48, 0.64, 0.52), (0.045, 0.84, 0.22), WHITE_ARCH)

    # Recessed minimalist dark door leaf + tall slim brass pull bar + narrow vertical sidelight (`WindowGlass`)
    sh.add_box((-0.80, 0.64, 0.43), (0.36, 0.84, 0.045), CHARCOAL_DARK)
    sh.add_box((-0.68, 0.64, 0.465), (0.018, 0.44, 0.026), BRASS_SLIM)
    wg.add_box((-0.55, 0.64, 0.44), (0.11, 0.82, 0.026))

    # Subtle vertical architectural slat grooves on the -X charcoal outer wall
    for rz in (-0.54, -0.34, -0.14, 0.06, 0.26, 0.46):
        sh.add_box((-1.15, 0.80, rz), (0.024, 1.08, 0.036), CHARCOAL_MID)

    # 3. Main Off-White Cantilevered Gallery Volume (+X) with DEEP RECESSED WIDE GLASS FACADE
    # Rear solid wall & inner structural ceiling/floor slabs creating a genuine 0.26m-deep gallery loggia!
    # Rear wall (z=-0.68..-0.54)
    sh.add_box((0.40, 0.82, -0.60), (1.52, 1.20, 0.16), WHITE_ARCH, bevel=0.010)
    # Right solid rear pier (x=+1.06..+1.18, z=-0.62..+0.02)
    sh.add_box((1.10, 0.82, -0.30), (0.16, 1.20, 0.66), WHITE_ARCH, bevel=0.010)
    # Right front architectural blade column framing the cantilevered glass corner!
    sh.add_box((1.12, 0.82, 0.60), (0.14, 1.20, 0.20), WHITE_ARCH, bevel=0.010)

    # Warm pale-oak gallery floor & recessed soffit ceiling inside the deep overhang
    sh.add_box((0.40, 0.245, 0.06), (1.52, 0.055, 1.32), WHITE_SHADOW, bevel=0.006)
    sh.add_box((0.42, 1.33, 0.14), (1.58, 0.055, 1.44), SOFFIT_OAK)

    # Bold Cantilevered Crisp Off-White Roof Fascia Slab projecting cleanly over the wide glass facade (+Z & +X!)
    # White fascia spans x=[-0.42..+1.30], y=[1.35..1.51], z=[-0.65..+0.97]
    sh.add_box((0.44, 1.43, 0.16), (1.72, 0.16, 1.62), WHITE_ARCH, bevel=0.012)
    # Recessed architectural gravel roof deck (y=[1.500..1.532], 22mm cleanly proud of white slab top 1.510!)
    sh.add_box((0.44, 1.516, 0.16), (1.56, 0.032, 1.46), GRAVEL_ROOF)
    # Raised 4-sided charcoal parapet coping rim (y=[1.500..1.558], 26mm proud of gravel top 1.532 — ZERO coplanar overlap!)
    # Front parapet bar (full width x=[-0.40..+1.28], z=[+0.87..+0.95])
    sh.add_box((0.44, 1.529, 0.91), (1.68, 0.058, 0.08), CHARCOAL_DARK)
    # Rear parapet bar (starts cleanly outside clerestory right edge x=+0.02..+1.28, z=[-0.63..-0.55])
    sh.add_box((0.65, 1.529, -0.59), (1.26, 0.058, 0.08), CHARCOAL_DARK)
    # Right parapet bar (butt-jointed cleanly between rear & front bars: z=[-0.55..+0.87])
    sh.add_box((1.24, 1.529, 0.16), (0.08, 0.058, 1.42), CHARCOAL_DARK)
    # Left parapet bar (runs from clerestory front edge z=+0.43 to front parapet inner edge z=+0.87)
    sh.add_box((-0.36, 1.529, 0.65), (0.08, 0.058, 0.44), CHARCOAL_DARK)

    # DEEP RECESSED WIDE GLASS FACADE (recessed at z=+0.44, a full 0.26m behind outer overhang z=+0.70 / roof +0.97!)
    # Front wide gallery curtain wall (`WindowGlass`, z=[0.428..0.452])
    wg.add_box((0.36, 0.79, 0.44), (1.36, 1.03, 0.024))
    # Right-side return gallery window (`WindowGlass`, x=[1.018..1.042], stops cleanly inside corner mullion at z=0.42)
    wg.add_box((1.03, 0.79, 0.215), (0.024, 1.03, 0.41))
    # Crisp slender charcoal vertical mullions creating Changhong-inspired gallery rhythm (z=[0.412..0.496], cleanly proud of glass!)
    for mx in (-0.31, -0.04, 0.23, 0.50, 0.77):
        sh.add_box((mx, 0.79, 0.454), (0.034, 1.05, 0.084), CHARCOAL_DARK)
    # Corner structural mullion wrapping cleanly 15mm+ around both front and return glass panes
    sh.add_box((1.035, 0.79, 0.454), (0.064, 1.05, 0.084), CHARCOAL_DARK)
    # Slim horizontal transoms (z=[0.396..0.514], cleanly proud of vertical mullions on both front & back -> zero coplanar!)
    sh.add_box((0.36, 0.28, 0.455), (1.39, 0.045, 0.118), CHARCOAL_DARK)
    sh.add_box((0.36, 1.30, 0.455), (1.39, 0.045, 0.118), CHARCOAL_DARK)
    # Right-side return mullion & transoms (butt-jointed cleanly at z=0.394 behind front transoms)
    sh.add_box((1.045, 0.79, 0.215), (0.076, 1.05, 0.034), CHARCOAL_DARK)
    sh.add_box((1.048, 0.28, 0.197), (0.104, 0.045, 0.394), CHARCOAL_DARK)
    sh.add_box((1.048, 1.30, 0.197), (0.104, 0.045, 0.394), CHARCOAL_DARK)

    # Rear horizontal gallery window strip on -Z facade so rear view has crisp architectural balance
    sh.add_framed_window((0.40, 0.92, -0.68), 0.96, 0.34, math.pi, CHARCOAL_DARK, WHITE_SHADOW, wg, 3, 0)

    # 4. Upper Cantilevered Off-White Clerestory Mezzanine Volume (floating above charcoal wing!)
    # Floor slab rear face at z=-0.70 (cleanly 20mm proud of main rear wall z=-0.68 -> zero coplanar overlap!)
    sh.add_box((-0.56, 1.44, -0.10), (1.28, 0.10, 1.20), WHITE_ARCH, bevel=0.010)
    # Recessed clerestory core & continuous wrap-around ribbon window (`WindowGlass`!)
    sh.add_box((-0.56, 1.62, -0.10), (1.08, 0.26, 0.96), CHARCOAL_DARK)
    wg.add_box((-0.56, 1.62, 0.40), (1.10, 0.22, 0.030))
    wg.add_box((-0.56, 1.62, -0.60), (1.10, 0.22, 0.030))
    wg.add_box((-1.12, 1.62, -0.10), (0.030, 0.22, 0.98))
    wg.add_box((0.00, 1.62, -0.10), (0.030, 0.22, 0.98))
    # Crisp slender corner mullions on clerestory (cleanly 20mm+ proud of glass on front & side!)
    sh.add_box((-1.132, 1.62, 0.415), (0.048, 0.24, 0.048), CHARCOAL_DARK)
    sh.add_box((-0.56, 1.62, 0.415), (0.036, 0.24, 0.048), CHARCOAL_DARK)
    sh.add_box((0.012, 1.62, 0.415), (0.048, 0.24, 0.048), CHARCOAL_DARK)
    # Upper floating roof cap (y=[1.74..1.86], x=[-1.25..+0.17], z=[-0.70..+0.58])
    sh.add_box((-0.54, 1.80, -0.06), (1.42, 0.12, 1.28), WHITE_ARCH, bevel=0.012)
    # Recessed upper gravel roof deck (y=[1.850..1.882], cleanly 22mm proud of white cap top 1.860!)
    sh.add_box((-0.54, 1.866, -0.06), (1.26, 0.032, 1.12), GRAVEL_ROOF)
    # Raised 4-sided charcoal parapet coping rim (y=[1.850..1.908], 26mm proud of gravel top 1.882 — ZERO coplanar overlap!)
    sh.add_box((-0.54, 1.879, 0.52), (1.38, 0.058, 0.08), CHARCOAL_DARK)
    sh.add_box((-0.54, 1.879, -0.64), (1.38, 0.058, 0.08), CHARCOAL_DARK)
    sh.add_box((-1.19, 1.879, -0.06), (0.08, 0.058, 1.08), CHARCOAL_DARK)
    sh.add_box((0.11, 1.879, -0.06), (0.08, 0.058, 1.08), CHARCOAL_DARK)

    # 5. Slim Dark Gallery Sign Bar + Monochrome Forecourt Stele + Architectural Planter
    # Slim cantilevered charcoal horizontal gallery sign bar stood cleanly 29mm proud of white fascia (z=0.970 -> bar z=[0.999..1.051]!)
    sh.add_box((0.52, 1.43, 1.025), (1.16, 0.105, 0.052), CHARCOAL_DARK, bevel=0.006)
    # Stand-off mounting pins anchoring the sign bar solidly into the white roof fascia
    for pin_x in (0.08, 0.96):
        sh.add_box((pin_x, 1.43, 0.985), (0.032, 0.032, 0.090), CHARCOAL_MID)
    # Minimalist typographic relief bars cleanly 20mm proud of sign bar front (z=1.051 -> relief z=[1.035..1.071]!)
    sh.add_box((0.12, 1.43, 1.053), (0.14, 0.030, 0.036), WHITE_ARCH)
    sh.add_box((0.46, 1.43, 1.053), (0.44, 0.022, 0.036), WHITE_SHADOW)
    sh.add_box((0.88, 1.43, 1.053), (0.12, 0.030, 0.036), BRASS_SLIM)

    # Sleek freestanding monochrome gallery monolith stele on the right forecourt terrace (front z=0.8425 -> relief z=[0.8265..0.8605], +18mm proud!)
    sh.add_box((1.02, 0.56, 0.80), (0.28, 0.72, 0.085), CHARCOAL_DARK, bevel=0.008)
    sh.add_box((1.02, 0.76, 0.8435), (0.16, 0.024, 0.034), WHITE_ARCH)
    sh.add_box((1.02, 0.70, 0.8435), (0.11, 0.018, 0.034), BRASS_SLIM)

    # Minimalist sculptural planter box on front-left terrace holding a neat clipped olive bush
    sh.add_box((-1.06, 0.31, 0.74), (0.36, 0.22, 0.28), STONE_PLINTH)
    sh.add_box((-1.06, 0.42, 0.74), (0.30, 0.04, 0.22), CHARCOAL_DARK)
    sh.add_octa_prism((-1.06, 0.55, 0.74), (0.16, 0.15, 0.14), FOLIAGE_OLIVE, subdivisions=1)
    sh.add_octa_prism((-1.14, 0.51, 0.70), (0.10, 0.10, 0.10), 0x629070, subdivisions=0)

    shell_obj = sh.to_object("bldg_bot-11_shell", building_mat, root)
    win_obj = wg.to_object("bldg_bot-11_windows", window_mat, root)
    bake_building_ao(shell_obj, [shell_obj, win_obj], min_ao=0.72, max_dist=0.80)
    return root, [shell_obj, win_obj]


# ---------------------------------------------------------------------------
# Measurement, Export & Re-Import Verification
# ---------------------------------------------------------------------------

def measure_building(root: bpy.types.Object) -> dict[str, object]:
    bpy.context.view_layer.update()
    tris = 0
    min_t = Vector((1e9, 1e9, 1e9))
    max_t = Vector((-1e9, -1e9, -1e9))
    mats: set[str] = set()

    for obj in bpy.data.objects:
        if obj.parent != root or obj.type != "MESH":
            continue
        mesh = obj.data
        mesh.calc_loop_triangles()
        tris += len(mesh.loop_triangles)
        for m in mesh.materials:
            if m:
                mats.add(m.name)
        mw = obj.matrix_world
        for v in mesh.vertices:
            pt = b2t(mw @ v.co)
            min_t.x = min(min_t.x, pt.x)
            min_t.y = min(min_t.y, pt.y)
            min_t.z = min(min_t.z, pt.z)
            max_t.x = max(max_t.x, pt.x)
            max_t.y = max(max_t.y, pt.y)
            max_t.z = max(max_t.z, pt.z)

    dims = max_t - min_t
    return {
        "root": root.name,
        "tris": tris,
        "bbox_whd": (round(dims.x, 3), round(dims.y, 3), round(dims.z, 3)),
        "y_range": (round(min_t.y, 3), round(max_t.y, 3)),
        "materials": sorted(mats),
    }


def export_glb(filepath: Path) -> int:
    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_vertex_color="ACTIVE",
        export_active_vertex_color_when_no_material=True,
        export_animations=False,
    )
    return filepath.stat().st_size


def inspect_glb_json(filepath: Path) -> dict:
    raw = filepath.read_bytes()
    magic, version, length = struct.unpack_from("<4sII", raw, 0)
    assert magic == b"glTF" and version == 2, f"Invalid GLB header in {filepath}"
    chunk_len, chunk_type = struct.unpack_from("<II", raw, 12)
    assert chunk_type == 0x4E4F534A, "Expected JSON chunk first"
    return json.loads(raw[20 : 20 + chunk_len].decode("utf-8"))


# ---------------------------------------------------------------------------
# Fast EEVEE 3/4 Side-by-Side Studio Preview Render
# ---------------------------------------------------------------------------

def render_side_by_side_preview(roots: list[bpy.types.Object], out_png: Path) -> None:
    out_png.parent.mkdir(parents=True, exist_ok=True)

    # Spread the 3 buildings cleanly side-by-side in Blender world X (after GLB export!)
    offsets_x = [-4.15, 0.05, 3.85]
    for root, ox in zip(roots, offsets_x):
        root.location = Vector((ox, 0.0, 0.0))

    # Ground studio sweep at z=0.0 (Blender Z-up) so plinth grounding & shadows read unmistakably!
    bpy.ops.mesh.primitive_plane_add(size=28.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "PreviewStudioFloor"
    floor_mat = bpy.data.materials.new("PreviewFloorMat")
    bsdf = floor_mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(0xDCE5DF)
        bsdf.inputs["Roughness"].default_value = 0.88
    floor.data.materials.append(floor_mat)

    # Gentle warm glow balance on WindowGlass for preview readability
    wg_mat = bpy.data.materials.get("WindowGlass")
    if wg_mat and wg_mat.node_tree:
        for n in wg_mat.node_tree.nodes:
            if n.type == "BSDF_PRINCIPLED":
                n.inputs["Emission Strength"].default_value = 0.85

    # Warm Cozy 3-Point Studio Lighting
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 24
    scene.render.resolution_x = 1440
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = str(out_png)
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"

    # Soft bright studio sky world
    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    wnodes = world.node_tree.nodes
    wbg = wnodes.get("Background")
    if wbg:
        wbg.inputs["Color"].default_value = hex_to_linear_rgba(0xE8F0EC)
        wbg.inputs["Strength"].default_value = 0.85

    def add_sun(name: str, rot_deg: tuple[float, float, float], energy: float, hex_col: int) -> None:
        ldata = bpy.data.lights.new(name, type="SUN")
        ldata.energy = energy
        ldata.color = hex_to_linear_rgba(hex_col)[:3]
        ldata.angle = math.radians(6.0)
        lobj = bpy.data.objects.new(name, ldata)
        bpy.context.collection.objects.link(lobj)
        lobj.rotation_euler = tuple(math.radians(a) for a in rot_deg)

    # Front-right 3/4 warm sun key + cool opposite fill + gentle rim
    add_sun("KeySun", (52.0, 12.0, -34.0), 3.2, 0xFFF2DC)
    add_sun("FillSun", (60.0, 0.0, 135.0), 1.0, 0xCFE4F5)

    # 3/4 Hero Camera looking at the front (+Z in glTF = -Y in Blender) of all 3 buildings
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 46.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    cam_pos = Vector((1.6, -15.4, 5.8))
    target = Vector((-0.1, 0.0, 1.35))
    cam_obj.location = cam_pos
    direction = (target - cam_pos).normalized()
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    bpy.context.view_layer.update()
    bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------------------
# Main Entrypoint
# ---------------------------------------------------------------------------

def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    skip_preview = "--no-preview" in argv

    clear_scene()
    building_mat = make_building_material()
    window_mat = make_window_glass_material()

    root_bot, objs_bot = build_personal_advisor_tower(building_mat, window_mat)
    root_bot3, objs_bot3 = build_editorial_pavilion(building_mat, window_mat)
    root_bot11, objs_bot11 = build_monochrome_gallery(building_mat, window_mat)

    roots = [root_bot, root_bot3, root_bot11]
    stats = [measure_building(r) for r in roots]

    # Export clean GLB with all 3 building roots at local (0, 0, 0)!
    size_bytes = export_glb(OUT_GLB)
    glb_meta = inspect_glb_json(OUT_GLB)

    scene_root_indices = glb_meta["scenes"][0]["nodes"]
    glb_root_names = [glb_meta["nodes"][idx]["name"] for idx in scene_root_indices]
    glb_mat_names = [m["name"] for m in glb_meta.get("materials", [])]

    total_tris = sum(int(s["tris"]) for s in stats)

    print("=== ORCAMILY v0.4 LANE B — MID 3 BUILDINGS SUMMARY ===")
    for s in stats:
        w, h, d = s["bbox_whd"]
        y0, y1 = s["y_range"]
        print(
            f"  {s['root']:12s} | {s['tris']:5d} tris | bbox (w,h,d)=({w:.3f}, {h:.3f}, {d:.3f}) | "
            f"y=[{y0:.3f}..{y1:.3f}] | mats={s['materials']}"
        )
    print(f"  TOTAL TRIS   | {total_tris:5d} tris")
    print(f"  GLB SIZE     | {size_bytes} bytes ({size_bytes / 1024.0:.1f} KiB / budget 600.0 KiB)")
    print(f"  GLB ROOTS    | {glb_root_names}")
    print(f"  GLB MATS     | {glb_mat_names}")

    # Contract assertions
    assert glb_root_names == ["bldg_bot", "bldg_bot-3", "bldg_bot-11"], f"Unexpected GLB roots: {glb_root_names}"
    assert set(glb_mat_names) == {"BuildingMat", "WindowGlass"}, f"Unexpected GLB materials: {glb_mat_names}"
    assert size_bytes < MAX_GLB_BYTES, f"GLB size {size_bytes} exceeds 600 KiB budget!"
    for s in stats:
        y0, _ = s["y_range"]
        assert y0 <= -0.20, f"{s['root']} base skirt y_min={y0} does not reach y=-0.22!"

    if not skip_preview:
        render_side_by_side_preview(roots, PREVIEW_PNG)
        print(f"  PREVIEW PNG  | {PREVIEW_PNG}")


if __name__ == "__main__":
    main()
