#!/usr/bin/env python3
"""
Orcamily v0.4 — Standalone Headless Blender 5.3.1 North 3 Buildings Generator.

Generates `assets/models/buildings-north.glb` (< 600 KiB) containing 3 handcrafted
low-poly architectural boutique courtyards matching `studio-av.glb`:
  - `bldg_bot-6`  (observatory-spire): Tapered stone/steel-blue lighthouse & beacon tower
  - `bldg_bot-10` (twin-lighthouse): Dual-tier layered slate + cream cloud/server keep
  - `bldg_bot-5`  (precision-workshop): Teal-roofed workshop/smithy cabin with workbench porch

Shared GLB Contract:
  - Each root Empty is named `bldg_<botId>` at local (0, 0, 0), grounded at y = 0 with base
    plinth/skirt extending down to y = -0.24 for zero floating on slopes, front door facing +Z
    in glTF (-Y in Blender).
  - Opaque meshes share matte vertex-color material `BuildingMat` (roughness 0.78, metallic 0.04).
  - Recessed glowing window/lantern meshes share material `WindowGlass` (soft celadon daytime
    base color + subtle warm amber emission #ffd599 for Three.js setNightMix).

Run:
  /opt/homebrew/bin/blender --background --python blender/buildings_north.py
  /opt/homebrew/bin/blender --background --python blender/buildings_north.py -- --preview /path/to/preview.png
"""

from __future__ import annotations

import math
import os
import sys
from pathlib import Path
from typing import Sequence

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_GLB = ROOT_DIR / "assets" / "models" / "buildings-north.glb"
DEFAULT_PREVIEW = Path(os.environ.get("ORCAMILY_NORTH_PREVIEW", str(ROOT_DIR / "tmp" / "north-preview.png")))


# ---------------------------------------------------------------------------
# Coordinate & Color Utilities (Three.js +Y up, +Z forward <-> Blender +Z up, -Y forward)
# ---------------------------------------------------------------------------

def t2b(x: float, y: float, z: float) -> Vector:
    return Vector((float(x), float(-z), float(y)))


def b2t(v: Vector) -> Vector:
    return Vector((float(v.x), float(v.z), float(-v.y)))


def srgb_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(hex_val: int, shade: float = 1.0) -> tuple[float, float, float, float]:
    r = srgb_to_linear(((hex_val >> 16) & 0xFF) / 255.0) * shade
    g = srgb_to_linear(((hex_val >> 8) & 0xFF) / 255.0) * shade
    b = srgb_to_linear((hex_val & 0xFF) / 255.0) * shade
    return (
        max(0.0, min(1.0, r)),
        max(0.0, min(1.0, g)),
        max(0.0, min(1.0, b)),
        1.0,
    )


def clear_scene() -> None:
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for col in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras, bpy.data.images):
        for block in list(col):
            if block.users == 0:
                col.remove(block)


def make_building_materials() -> tuple[bpy.types.Material, bpy.types.Material]:
    """Creates shared `BuildingMat` (matte vertex-color) and `WindowGlass` (celadon + amber emissive)."""
    bmat = bpy.data.materials.new(name="BuildingMat")
    nodes = bmat.node_tree.nodes
    links = bmat.node_tree.links
    nodes.clear()
    out = nodes.new(type="ShaderNodeOutputMaterial")
    bsdf = nodes.new(type="ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.78
    bsdf.inputs["Metallic"].default_value = 0.04
    vc = nodes.new(type="ShaderNodeVertexColor")
    vc.layer_name = "Col"
    links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    wmat = bpy.data.materials.new(name="WindowGlass")
    wnodes = wmat.node_tree.nodes
    wlinks = wmat.node_tree.links
    wnodes.clear()
    wout = wnodes.new(type="ShaderNodeOutputMaterial")
    wbsdf = wnodes.new(type="ShaderNodeBsdfPrincipled")
    # Soft celadon daytime glass base color (#92c9bd) + warm amber night-ready emissive (#ffd599)
    wbsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(0x92C9BD)
    wbsdf.inputs["Roughness"].default_value = 0.24
    wbsdf.inputs["Metallic"].default_value = 0.08
    wbsdf.inputs["Emission Color"].default_value = hex_to_linear_rgba(0xFFD599)
    wbsdf.inputs["Emission Strength"].default_value = 0.24
    wlinks.new(wbsdf.outputs["BSDF"], wout.inputs["Surface"])

    return bmat, wmat


# ---------------------------------------------------------------------------
# Crisp Low-Poly Architectural BMesh Builder (Three.js coordinate space)
# ---------------------------------------------------------------------------

class LowPolyArchBuilder:
    """Accumulates clean, outward-normal, flat-shaded low-poly architectural meshes in Three.js space."""

    def __init__(self) -> None:
        self.bm = bmesh.new()
        self.vcol = self.bm.verts.layers.float_color.new("VColTmp")

    def _merge_tmp(
        self,
        tmp: bmesh.types.BMesh,
        center: Sequence[float],
        rot_xyz: Sequence[float],
        rgba: tuple[float, float, float, float],
    ) -> None:
        bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))
        rot = Euler((float(rot_xyz[0]), float(rot_xyz[1]), float(rot_xyz[2])), "XYZ").to_matrix()
        off = Vector((float(center[0]), float(center[1]), float(center[2])))

        vmap: dict[int, bmesh.types.BMVert] = {}
        for v in tmp.verts:
            p = rot @ v.co + off
            nv = self.bm.verts.new(t2b(p.x, p.y, p.z))
            nv[self.vcol] = rgba
            vmap[v.index] = nv

        for f in tmp.faces:
            try:
                nf = self.bm.faces.new([vmap[v.index] for v in f.verts])
                nf.smooth = False
            except ValueError:
                pass

    def add_box(
        self,
        center: Sequence[float],
        size: Sequence[float],
        hex_color: int,
        rot_xyz: Sequence[float] = (0.0, 0.0, 0.0),
        bevel: float = 0.0,
        shade: float = 1.0,
    ) -> None:
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        for v in tmp.verts:
            v.co.x *= float(size[0])
            v.co.y *= float(size[1])
            v.co.z *= float(size[2])
        if bevel > 1e-4:
            max_b = min(size[0], size[1], size[2]) * 0.35
            bmesh.ops.bevel(
                tmp,
                geom=list(tmp.edges),
                offset=min(bevel, max_b),
                segments=1,
                profile=0.5,
                affect="EDGES",
            )
        self._merge_tmp(tmp, center, rot_xyz, hex_to_linear_rgba(hex_color, shade))
        tmp.free()

    def add_prism(
        self,
        center: Sequence[float],
        r_bot: float,
        r_top: float,
        height: float,
        sides: int,
        hex_color: int,
        rot_xyz: Sequence[float] = (0.0, 0.0, 0.0),
        bevel: float = 0.0,
        shade: float = 1.0,
        scale_xz: tuple[float, float] = (1.0, 1.0),
    ) -> None:
        """Vertical cylinder/frustum/cone along Three.js Y axis centered at `center`."""
        tmp = bmesh.new()
        bmesh.ops.create_cone(
            tmp,
            cap_ends=True,
            cap_tris=False,
            segments=sides,
            radius1=max(0.0, float(r_bot)),
            radius2=max(0.0, float(r_top)),
            depth=float(height),
        )
        # create_cone is Blender Z-axis; map (x, y, z) -> Three.js (x, z, -y) so height is along Y
        for v in tmp.verts:
            x0, y0, z0 = v.co.x, v.co.y, v.co.z
            v.co = Vector((x0 * scale_xz[0], z0, -y0 * scale_xz[1]))
        if bevel > 1e-4 and r_top > 1e-3 and r_bot > 1e-3:
            bmesh.ops.bevel(
                tmp,
                geom=list(tmp.edges),
                offset=min(bevel, height * 0.25, r_top * 0.3),
                segments=1,
                profile=0.5,
                affect="EDGES",
            )
        self._merge_tmp(tmp, center, rot_xyz, hex_to_linear_rgba(hex_color, shade))
        tmp.free()

    def add_gable_prism(
        self,
        center: Sequence[float],
        width_x: float,
        height_y: float,
        depth_z: float,
        hex_color: int,
        rot_xyz: Sequence[float] = (0.0, 0.0, 0.0),
        shade: float = 1.0,
    ) -> None:
        """Triangular gable prism extruded along Z (base at y = -height_y/2, peak at y = +height_y/2)."""
        tmp = bmesh.new()
        hw = width_x * 0.5
        hh = height_y * 0.5
        hd = depth_z * 0.5
        pts = [
            (-hw, -hh, -hd),
            (hw, -hh, -hd),
            (0.0, hh, -hd),
            (-hw, -hh, hd),
            (hw, -hh, hd),
            (0.0, hh, hd),
        ]
        vs = [tmp.verts.new(Vector(p)) for p in pts]
        tmp.faces.new((vs[0], vs[2], vs[1]))
        tmp.faces.new((vs[3], vs[4], vs[5]))
        tmp.faces.new((vs[0], vs[1], vs[4], vs[3]))
        tmp.faces.new((vs[1], vs[2], vs[5], vs[4]))
        tmp.faces.new((vs[2], vs[0], vs[3], vs[5]))
        self._merge_tmp(tmp, center, rot_xyz, hex_to_linear_rgba(hex_color, shade))
        tmp.free()

    def add_torus_ring(
        self,
        center: Sequence[float],
        major_r: float,
        tube_r: float,
        major_segs: int,
        minor_segs: int,
        hex_color: int,
        rot_xyz: Sequence[float] = (0.0, 0.0, 0.0),
        shade: float = 1.0,
    ) -> None:
        """Horizontal ring in XZ plane (Three.js Y-up) before applying `rot_xyz`."""
        tmp = bmesh.new()
        rings: list[list[bmesh.types.BMVert]] = []
        for i in range(major_segs):
            a = (i / major_segs) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            row = []
            for j in range(minor_segs):
                b = (j / minor_segs) * math.tau
                cb, sb = math.cos(b), math.sin(b)
                r = major_r + cb * tube_r
                row.append(tmp.verts.new(Vector((ca * r, sb * tube_r, sa * r))))
            rings.append(row)
        for i in range(major_segs):
            r0 = rings[i]
            r1 = rings[(i + 1) % major_segs]
            for j in range(minor_segs):
                nj = (j + 1) % minor_segs
                tmp.faces.new((r0[j], r1[j], r1[nj], r0[nj]))
        self._merge_tmp(tmp, center, rot_xyz, hex_to_linear_rgba(hex_color, shade))
        tmp.free()

    def add_faceted_rock(
        self,
        center: Sequence[float],
        scale_xyz: Sequence[float],
        hex_color: int,
        seed: int = 1,
        rot_xyz: Sequence[float] = (0.0, 0.0, 0.0),
        shade: float = 1.0,
    ) -> None:
        tmp = bmesh.new()
        bmesh.ops.create_icosphere(tmp, subdivisions=1, radius=1.0)
        for idx, v in enumerate(tmp.verts):
            n1 = math.sin((idx + 1) * 3.17 + seed * 1.91) * 0.16
            n2 = math.cos((idx + 1) * 5.23 - seed * 2.43) * 0.12
            jitter = 1.0 + n1 + n2
            py = v.co.y * (0.62 if v.co.y < 0 else 1.0)
            v.co = Vector((
                v.co.x * scale_xyz[0] * jitter,
                py * scale_xyz[1] * jitter,
                v.co.z * scale_xyz[2] * jitter,
            ))
        self._merge_tmp(tmp, center, rot_xyz, hex_to_linear_rgba(hex_color, shade))
        tmp.free()

    def add_cogwheel(
        self,
        center: Sequence[float],
        radius: float,
        thickness: float,
        teeth: int,
        hex_color: int,
        hub_color: int,
        axis: str = "X",
        rot_angle: float = 0.0,
    ) -> None:
        """Low-poly toothed cogwheel aligned along 'X' (side wall) or 'Z' (front signboard)."""
        cx, cy, cz = float(center[0]), float(center[1]), float(center[2])
        if axis == "X":
            base_rot = (rot_angle, 0.0, math.pi * 0.5)
        elif axis == "Z":
            base_rot = (math.pi * 0.5, 0.0, rot_angle)
        else:
            base_rot = (0.0, rot_angle, 0.0)

        self.add_prism((cx, cy, cz), radius, radius, thickness, teeth, hex_color, rot_xyz=base_rot)
        self.add_prism(
            (cx, cy, cz),
            radius * 0.38,
            radius * 0.38,
            thickness * 1.55,
            8,
            hub_color,
            rot_xyz=base_rot,
        )
        t_w = radius * 0.30
        t_h = radius * 0.30
        for i in range(teeth):
            a = (i / teeth) * math.tau + rot_angle
            ca, sa = math.cos(a), math.sin(a)
            r_mid = radius + t_h * 0.32
            if axis == "X":
                self.add_box(
                    (cx, cy + ca * r_mid, cz + sa * r_mid),
                    (thickness * 0.92, t_h, t_w),
                    hex_color,
                    rot_xyz=(-a, 0.0, 0.0),
                )
            elif axis == "Z":
                self.add_box(
                    (cx + ca * r_mid, cy + sa * r_mid, cz),
                    (t_h, t_w, thickness * 0.92),
                    hex_color,
                    rot_xyz=(0.0, 0.0, a),
                )

    def add_window_frame(
        self,
        win_builder: "LowPolyArchBuilder",
        center: Sequence[float],
        width: float,
        height: float,
        rot_y: float,
        frame_color: int,
        sill_color: int | None = None,
        mullion_v: bool = True,
        mullion_h: bool = False,
        depth: float = 0.09,
    ) -> None:
        """Adds a crisp recessed architectural window (thick projecting frame + recessed WindowGlass pane)."""
        rot = Euler((0.0, rot_y, 0.0), "XYZ").to_matrix()
        c = Vector((float(center[0]), float(center[1]), float(center[2])))

        def place(lx: float, ly: float, lz: float) -> tuple[float, float, float]:
            wp = rot @ Vector((lx, ly, lz)) + c
            return (wp.x, wp.y, wp.z)

        ft = 0.048
        # Sill & head projecting slightly proud of the facade
        self.add_box(
            place(0.0, -height * 0.5 - ft * 0.45, depth * 0.32),
            (width + ft * 2.8, ft * 1.15, depth * 1.35),
            sill_color or frame_color,
            rot_xyz=(0.0, rot_y, 0.0),
        )
        self.add_box(
            place(0.0, height * 0.5 + ft * 0.45, depth * 0.28),
            (width + ft * 2.5, ft * 1.1, depth * 1.2),
            frame_color,
            rot_xyz=(0.0, rot_y, 0.0),
        )
        # Left & right jambs
        for side in (-1.0, 1.0):
            self.add_box(
                place(side * (width * 0.5 + ft * 0.45), 0.0, depth * 0.18),
                (ft, height + ft * 0.2, depth),
                frame_color,
                rot_xyz=(0.0, rot_y, 0.0),
            )
        # Optional mullions (staggered depth cleanly so V/H crossings never z-fight, both proud of glass!)
        if mullion_v:
            self.add_box(
                place(0.0, 0.0, depth * 0.28),
                (ft * 0.65, height, depth * 0.56),
                frame_color,
                rot_xyz=(0.0, rot_y, 0.0),
            )
        if mullion_h:
            self.add_box(
                place(0.0, height * 0.08, depth * 0.22),
                (width, ft * 0.62, depth * 0.44),
                frame_color,
                rot_xyz=(0.0, rot_y, 0.0),
            )
        # Recessed WindowGlass pane seated cleanly 0.022m proud of wall yet behind mullions (zero z-fighting!)
        win_builder.add_box(
            place(0.0, 0.0, 0.004),
            (width * 0.96, height * 0.96, 0.036),
            0xB4D7CB,
            rot_xyz=(0.0, rot_y, 0.0),
        )

    def to_mesh_object(
        self,
        name: str,
        material: bpy.types.Material,
        parent: bpy.types.Object,
        write_vertex_colors: bool = True,
    ) -> bpy.types.Object:
        bmesh.ops.recalc_face_normals(self.bm, faces=list(self.bm.faces))
        mesh = bpy.data.meshes.new(name + "_mesh")
        self.bm.to_mesh(mesh)
        self.bm.free()

        if len(mesh.polygons) > 0:
            mesh.polygons.foreach_set("use_smooth", [False] * len(mesh.polygons))
        mesh.update()

        tmp_attr = mesh.color_attributes.get("VColTmp")
        if write_vertex_colors:
            rgba_cache: list[tuple[float, float, float, float]] = []
            if tmp_attr is not None and tmp_attr.domain == "POINT":
                for i in range(len(mesh.vertices)):
                    c = tmp_attr.data[i].color
                    rgba_cache.append((c[0], c[1], c[2], c[3]))
                mesh.color_attributes.remove(tmp_attr)
            else:
                rgba_cache = [(1.0, 1.0, 1.0, 1.0)] * len(mesh.vertices)

            col_attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="POINT")
            for i, rgba in enumerate(rgba_cache):
                col_attr.data[i].color = rgba
            mesh.color_attributes.active_color_index = 0
            mesh.color_attributes.render_color_index = 0
        elif tmp_attr is not None:
            mesh.color_attributes.remove(tmp_attr)

        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.data.materials.append(material)
        obj.parent = parent
        return obj


# ---------------------------------------------------------------------------
# Fast Architectural Hemisphere Vertex AO Baker (soft diorama crevice depth)
# ---------------------------------------------------------------------------

def fibonacci_hemisphere(samples: int = 20) -> list[Vector]:
    dirs: list[Vector] = []
    ga = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(samples):
        z = (i + 0.5) / samples
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = ga * i
        dirs.append(Vector((math.cos(theta) * r, math.sin(theta) * r, z * 0.85 + 0.15)).normalized())
    return dirs


def bake_building_ao(body_obj: bpy.types.Object, min_ao: float = 0.74, max_dist: float = 0.85) -> None:
    """Applies subtle architectural hemisphere AO & gentle sky-lift directly onto `Col`."""
    bpy.context.view_layer.update()
    mesh = body_obj.data
    col_attr = mesh.color_attributes.get("Col")
    if col_attr is None or len(mesh.vertices) == 0:
        return

    mesh.calc_loop_triangles()
    verts = [v.co.copy() for v in mesh.vertices]
    tris = [(t.vertices[0], t.vertices[1], t.vertices[2]) for t in mesh.loop_triangles]
    bvh = BVHTree.FromPolygons(verts, tris)
    hemi = fibonacci_hemisphere(20)

    for idx, v in enumerate(mesh.vertices):
        p = v.co
        n = v.normal.normalized()
        if n.length < 1e-6:
            n = Vector((0.0, 0.0, 1.0))

        origin = p + n * 0.012
        hits = 0.0
        wsum = 0.0
        for d in hemi:
            nd = n.dot(d)
            if nd <= 0.05:
                continue
            wsum += nd
            hit_loc, _, _, dist = bvh.ray_cast(origin, d, max_dist)
            if hit_loc is not None and dist is not None:
                atten = 1.0 - min(1.0, dist / max_dist)
                hits += nd * (0.35 + 0.65 * atten)

        occ = (hits / max(1e-4, wsum)) if wsum > 0 else 0.10
        # Gentle ground-contact darkening right near y=0 (Blender z=0)
        gz = max(0.0, p.z)
        ground_occ = (1.0 - gz / 0.35) * 0.10 if gz < 0.35 else 0.0
        sky_lift = 0.96 + 0.05 * max(0.0, n.z)
        ao = max(min_ao, min(1.02, (1.0 - occ * 0.38 - ground_occ) * sky_lift))

        c = col_attr.data[idx].color
        col_attr.data[idx].color = (
            max(0.0, min(1.0, c[0] * ao)),
            max(0.0, min(1.0, c[1] * ao)),
            max(0.0, min(1.0, c[2] * ao)),
            1.0,
        )


# ---------------------------------------------------------------------------
# Building 1: observatory-spire (`bldg_bot-6`) — Observatory Lighthouse / Beacon Tower
# Tapered stone/steel-blue shaft, recessed arched door + steps, brass balcony
# ring, glazed lantern cupola, rocky basalt plinth
# ---------------------------------------------------------------------------

def build_bot6_lighthouse(
    bmat: bpy.types.Material,
    wmat: bpy.types.Material,
) -> bpy.types.Object:
    root = bpy.data.objects.new("bldg_bot-6", None)
    bpy.context.collection.objects.link(root)

    body = LowPolyArchBuilder()
    wins = LowPolyArchBuilder()

    # Palette (cohesive with studio-av.glb & North Basalt Promontory)
    BASALT_DARK = 0x38464E
    BASALT_MID = 0x4C5D66
    BASALT_ROCK = 0x56676D
    STEEL_BLUE = 0x4A6A7E
    STEEL_LIGHT = 0x628397
    CREAM_STONE = 0xDCDCD0
    STONE_TRIM = 0xA8B3AE
    TIMBER_DARK = 0x4B3526
    TIMBER_DOOR = 0x5C3F2C
    IRON_DARK = 0x293036
    BRASS = 0xDDB562
    BRASS_DEEP = 0xB88F42
    ROOF_TEAL = 0x2B5962

    # 1. Rocky Basalt Plinth extending down to y = -0.24 (zero floating on cliff slope!)
    # Main octagonal dressed-stone foundation skirt (-0.24 .. +0.16), kept <= r=1.40 inside courtyard ring
    body.add_prism((0.0, -0.04, 0.0), 1.38, 1.30, 0.40, 8, BASALT_MID, rot_xyz=(0.0, math.pi / 8, 0.0))
    # Courtyard coping deck slab (+0.14 .. +0.20)
    body.add_prism((0.0, 0.17, 0.0), 1.34, 1.32, 0.06, 8, STONE_TRIM, rot_xyz=(0.0, math.pi / 8, 0.0))

    # Sculpted rocky basalt boulders nested snugly around flanks & rear of plinth (staying within r <= 1.44!)
    rock_specs = [
        (-1.02, -0.02, 0.48, (0.36, 0.30, 0.32), BASALT_DARK, 11),
        (-1.10, 0.05, -0.16, (0.38, 0.36, 0.36), BASALT_ROCK, 17),
        (-0.80, 0.04, -0.84, (0.42, 0.38, 0.36), BASALT_DARK, 23),
        (0.04, 0.00, -1.10, (0.48, 0.34, 0.34), BASALT_MID, 29),
        (0.86, 0.05, -0.78, (0.40, 0.36, 0.38), BASALT_ROCK, 37),
        (1.08, 0.02, -0.08, (0.36, 0.32, 0.34), BASALT_DARK, 41),
        (0.96, -0.02, 0.52, (0.32, 0.28, 0.30), BASALT_MID, 47),
    ]
    for rx, ry, rz, rscale, rcol, rseed in rock_specs:
        body.add_faceted_rock((rx, ry, rz), rscale, rcol, seed=rseed)

    # 2. Tapered Stone & Steel-Blue Octagonal Lighthouse Shaft (y = 0.18 .. 2.58)
    rot8 = (0.0, math.pi / 8, 0.0)
    # Stepped octagonal battered masonry base
    body.add_prism((0.0, 0.36, 0.0), 1.06, 0.96, 0.36, 8, BASALT_DARK, rot_xyz=rot8)
    # Lower steel-blue masonry shaft (y = 0.54 .. 1.48)
    body.add_prism((0.0, 1.01, 0.0), 0.93, 0.81, 0.94, 8, STEEL_BLUE, rot_xyz=rot8)
    # Mid cream-stone decorative band & stringcourse ledge (y = 1.48 .. 1.66)
    body.add_prism((0.0, 1.54, 0.0), 0.87, 0.85, 0.12, 8, CREAM_STONE, rot_xyz=rot8)
    body.add_prism((0.0, 1.63, 0.0), 0.82, 0.80, 0.07, 8, STONE_TRIM, rot_xyz=rot8)
    # Upper tapered cream-and-steel lighthouse drum (y = 1.66 .. 2.46)
    body.add_prism((0.0, 1.98, 0.0), 0.78, 0.70, 0.64, 8, CREAM_STONE, rot_xyz=rot8)
    body.add_prism((0.0, 2.38, 0.0), 0.70, 0.67, 0.18, 8, STEEL_LIGHT, rot_xyz=rot8)

    # 4 corner stone buttress pilasters anchoring the lower shaft to the rocky plinth
    for k in range(4):
        ang = k * (math.pi * 0.5) + math.pi * 0.25
        px, pz = math.sin(ang) * 0.88, math.cos(ang) * 0.88
        body.add_box(
            (px, 0.74, pz),
            (0.22, 1.14, 0.26),
            BASALT_MID,
            rot_xyz=(0.0, ang, 0.0),
            bevel=0.02,
        )
        body.add_box(
            (math.sin(ang) * 0.84, 1.34, math.cos(ang) * 0.84),
            (0.25, 0.08, 0.28),
            STONE_TRIM,
            rot_xyz=(0.0, ang, 0.0),
        )

    # 3. Recessed Arched Doorway (+Z) + Dressed Stone Arch Voussoirs + 3 Entry Steps
    door_z = 0.88
    # Solid recessed stone archway reveal backing so no gaps appear behind arch ring
    body.add_box((0.0, 0.62, door_z - 0.06), (0.58, 0.86, 0.12), BASALT_DARK)
    # Projecting stone portal piers framing the deeply recessed arched doorway
    for side in (-1.0, 1.0):
        body.add_box((side * 0.30, 0.54, door_z + 0.06), (0.15, 0.72, 0.24), CREAM_STONE, bevel=0.015)
        body.add_box((side * 0.30, 0.22, door_z + 0.07), (0.18, 0.10, 0.27), STONE_TRIM)
    # Faceted semicircular stone arch ring (7 voussoir blocks) over the doorway
    arch_cy = 0.88
    arch_r = 0.29
    for v_i in range(7):
        u = v_i / 6.0
        ang = math.pi * (0.08 + 0.84 * u)
        vx = math.cos(ang) * arch_r
        vy = arch_cy + math.sin(ang) * arch_r
        is_key = v_i == 3
        v_col = STONE_TRIM if is_key else CREAM_STONE
        v_h = 0.17 if is_key else 0.13
        body.add_box(
            (vx, vy, door_z + 0.07),
            (0.13, v_h, 0.25 if is_key else 0.22),
            v_col,
            rot_xyz=(0.0, 0.0, ang - math.pi * 0.5),
            bevel=0.01,
        )
    # Deeply recessed rectangular timber door + horizontal transom bar + arched WindowGlass fanlight above!
    body.add_box((0.0, 0.50, door_z - 0.01), (0.46, 0.62, 0.07), TIMBER_DOOR)
    body.add_box((0.0, 0.82, door_z + 0.02), (0.48, 0.055, 0.10), TIMBER_DARK)
    for hy in (0.36, 0.66):
        body.add_box((0.0, hy, door_z + 0.03), (0.42, 0.042, 0.022), IRON_DARK)
    body.add_box((0.14, 0.52, door_z + 0.04), (0.04, 0.08, 0.03), BRASS)
    # Clean semicircular glazed fanlight sitting exclusively above the transom bar (zero overlap!)
    wins.add_box((0.0, 0.94, door_z - 0.01), (0.36, 0.18, 0.05), 0x92C9BD)
    body.add_box((0.0, 0.94, door_z + 0.02), (0.035, 0.19, 0.035), IRON_DARK)

    # 3 descending stone entry steps (+Z) + low flanking cheek curbs (top step 25mm below coping deck y=0.20 -> zero coplanar!)
    for st in range(3):
        sw = 0.82 + st * 0.10
        sy_top = 0.175 - st * 0.07
        sz = 1.06 + st * 0.17
        body.add_box((0.0, sy_top - 0.14, sz), (sw, 0.28, 0.21), STONE_TRIM if st == 0 else BASALT_MID)
    for side in (-1.0, 1.0):
        body.add_box((side * 0.48, 0.16, 1.18), (0.12, 0.26, 0.44), BASALT_DARK, bevel=0.012)
    # Warm bronze entry sconce beside right jamb
    body.add_box((0.46, 0.84, door_z + 0.13), (0.08, 0.06, 0.10), IRON_DARK)
    wins.add_box((0.46, 0.77, door_z + 0.16), (0.07, 0.11, 0.07), 0x92C9BD)
    body.add_prism((0.46, 0.85, door_z + 0.16), 0.065, 0.01, 0.06, 4, BRASS)

    # 4. Recessed Observatory Lancet Windows on Upper Cream Shaft (4 cardinal directions)
    for k in range(4):
        ang = k * (math.pi * 0.5)
        r_win = 0.71
        body.add_window_frame(
            wins,
            (math.sin(ang) * r_win, 1.98, math.cos(ang) * r_win),
            width=0.22,
            height=0.44,
            rot_y=ang,
            frame_color=BASALT_DARK,
            sill_color=STONE_TRIM,
            mullion_v=True,
            mullion_h=True,
            depth=0.08,
        )
    # Lower side porthole/slit windows on East & West flanks
    for side in (-1.0, 1.0):
        body.add_window_frame(
            wins,
            (side * 0.83, 1.08, 0.0),
            width=0.18,
            height=0.34,
            rot_y=side * math.pi * 0.5,
            frame_color=CREAM_STONE,
            sill_color=STONE_TRIM,
            mullion_v=False,
            mullion_h=False,
            depth=0.08,
        )

    # 5. Cantilevered Brass Balcony Ring & Corbelled Gallery Deck (y = 2.46 .. 2.84)
    # 8 stone corbel brackets flaring outward under the balcony
    for i in range(8):
        ang = (i / 8.0) * math.tau
        body.add_box(
            (math.sin(ang) * 0.76, 2.44, math.cos(ang) * 0.76),
            (0.11, 0.18, 0.22),
            STONE_TRIM,
            rot_xyz=(0.24, ang, 0.0),
        )
    # Octagonal gallery deck slab
    body.add_prism((0.0, 2.55, 0.0), 0.94, 1.02, 0.12, 8, BASALT_DARK, rot_xyz=rot8)
    body.add_prism((0.0, 2.62, 0.0), 1.00, 1.00, 0.04, 8, TIMBER_DARK, rot_xyz=rot8)
    # Brass balcony ring rails (upper + mid) & 8 vertical stanchion posts
    body.add_torus_ring((0.0, 2.84, 0.0), 0.96, 0.028, 12, 5, BRASS)
    body.add_torus_ring((0.0, 2.73, 0.0), 0.96, 0.018, 12, 5, BRASS_DEEP)
    for i in range(8):
        ang = (i / 8.0) * math.tau + math.pi / 8.0
        px, pz = math.sin(ang) * 0.94, math.cos(ang) * 0.94
        body.add_prism((px, 2.74, pz), 0.024, 0.022, 0.24, 6, BRASS)
        body.add_prism((px, 2.88, pz), 0.036, 0.018, 0.05, 6, BRASS)

    # 6. Glazed Lantern Cupola (y = 2.64 .. 3.36) + Overhanging Cupola Dome Spire + Brass Beacon Crown
    # Low solid lantern parapet wall
    body.add_prism((0.0, 2.74, 0.0), 0.62, 0.62, 0.20, 8, STEEL_BLUE, rot_xyz=rot8)
    # Glowing recessed octagonal glass chamber (`WindowGlass`)
    wins.add_prism((0.0, 3.06, 0.0), 0.54, 0.54, 0.48, 8, 0xB4D7CB, rot_xyz=rot8)
    # 8 brass & dark-iron vertical glazing mullions + horizontal transom ring
    for i in range(8):
        ang = (i / 8.0) * math.tau + math.pi / 8.0
        body.add_box(
            (math.sin(ang) * 0.56, 3.06, math.cos(ang) * 0.56),
            (0.052, 0.52, 0.052),
            IRON_DARK,
            rot_xyz=(0.0, ang, 0.0),
        )
    body.add_torus_ring((0.0, 3.06, 0.0), 0.56, 0.020, 8, 5, BRASS, rot_xyz=rot8)

    # Overhanging flared cupola eave cornice + dome roof + brass weather-crown spire (total height ~3.92)
    body.add_prism((0.0, 3.34, 0.0), 0.78, 0.72, 0.09, 8, ROOF_TEAL, rot_xyz=rot8)
    body.add_prism((0.0, 3.52, 0.0), 0.68, 0.42, 0.28, 8, ROOF_TEAL, rot_xyz=rot8)
    body.add_prism((0.0, 3.74, 0.0), 0.42, 0.08, 0.18, 8, STEEL_BLUE, rot_xyz=rot8)
    # Brass beacon finial + sculpted subtle tilted armillary halo honoring Observatory Spire identity!
    body.add_prism((0.0, 3.92, 0.0), 0.045, 0.025, 0.26, 6, BRASS)
    body.add_prism((0.0, 4.02, 0.0), 0.10, 0.02, 0.12, 6, BRASS)
    body.add_torus_ring((0.0, 3.96, 0.0), 0.28, 0.022, 12, 5, BRASS, rot_xyz=(0.48, 0.0, 0.26))

    body_obj = body.to_mesh_object("bldg_bot-6_body", bmat, root, write_vertex_colors=True)
    win_obj = wins.to_mesh_object("bldg_bot-6_windows", wmat, root, write_vertex_colors=False)
    bake_building_ao(body_obj)
    return root


# ---------------------------------------------------------------------------
# Building 2: twin-lighthouse (`bldg_bot-10`) — Dual-Tier Cloud / Server Keep
# Layered slate + cream towers, recessed louvre vents, overhanging caps,
# subtle cyan/amber indicator strips, recessed entrance & elevated skybridge
# ---------------------------------------------------------------------------

def build_bot10_server_keep(
    bmat: bpy.types.Material,
    wmat: bpy.types.Material,
) -> bpy.types.Object:
    root = bpy.data.objects.new("bldg_bot-10", None)
    bpy.context.collection.objects.link(root)

    body = LowPolyArchBuilder()
    wins = LowPolyArchBuilder()

    # Palette (refined slate, warm cream limestone, calm muted cyan & amber status channels)
    PLINTH_STONE = 0x8F9A98
    PLINTH_DARK = 0x5B686E
    SLATE_DEEP = 0x354959
    SLATE_MID = 0x4E687B
    SLATE_LIGHT = 0x6D8696
    CREAM_WALL = 0xE2E5DC
    CREAM_WARM = 0xD2D5CA
    LOUVRE_DARK = 0x222E38
    DOOR_METAL = 0x2B3945
    BRASS = 0xD6B067
    CYAN_STRIP = 0x55C4C4
    AMBER_STRIP = 0xEAB354

    # 1. Chamfered Rectangular Stone Plinth extending down to y = -0.24
    body.add_box((0.0, -0.05, 0.0), (2.68, 0.38, 2.28), PLINTH_DARK, bevel=0.14)
    body.add_box((0.0, 0.14, 0.0), (2.56, 0.07, 2.16), PLINTH_STONE, bevel=0.10)

    # 2. Tall West Main Server Keep Tower (x = -0.66, z = -0.10, y = 0.16 .. 2.98)
    tx1, tz1 = -0.66, -0.10
    # Lower slate stone fortress base (y = 0.16 .. 0.94)
    body.add_box((tx1, 0.55, tz1), (0.94, 0.78, 0.94), SLATE_DEEP, bevel=0.025)
    # Mid cream server core tier (y = 0.94 .. 1.96)
    body.add_box((tx1, 1.45, tz1), (0.86, 1.02, 0.86), CREAM_WALL, bevel=0.02)
    # Horizontal slate cornice belt separating mid and upper tier
    body.add_box((tx1, 1.96, tz1), (0.94, 0.10, 0.94), SLATE_MID, bevel=0.015)
    # Upper layered cream/slate server penthouse (y = 2.00 .. 2.54)
    body.add_box((tx1, 2.27, tz1), (0.80, 0.54, 0.80), CREAM_WARM, bevel=0.015)
    # 4 corner slate pilasters strengthening the tall keep silhouette
    for sx in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            body.add_box(
                (tx1 + sx * 0.43, 1.36, tz1 + sz * 0.43),
                (0.10, 2.38, 0.10),
                SLATE_MID,
            )

    # Overhanging layered slate hipped/pyramidal cap on West Tower (y = 2.54 .. 2.96)
    body.add_box((tx1, 2.57, tz1), (1.10, 0.09, 1.10), SLATE_DEEP, bevel=0.015)
    body.add_box((tx1, 2.65, tz1), (0.98, 0.08, 0.98), SLATE_MID, bevel=0.015)
    body.add_prism((tx1, 2.84, tz1), 0.65, 0.16, 0.30, 4, SLATE_DEEP, rot_xyz=(0.0, math.pi * 0.25, 0.0))
    # Subtle roof beacon mast + top sensor cap
    body.add_prism((tx1, 3.08, tz1), 0.038, 0.025, 0.24, 6, BRASS)
    wins.add_prism((tx1, 3.21, tz1), 0.058, 0.042, 0.07, 6, 0x92C9BD)

    # Recessed Louvre Vents on West Tower (front upper + west flank!)
    def add_louvre_bay(cx: float, cy: float, cz: float, w: float, h: float, rot_y: float, slats: int = 4) -> None:
        rot = Euler((0.0, rot_y, 0.0), "XYZ").to_matrix()
        c = Vector((cx, cy, cz))

        def pl(lx: float, ly: float, lz: float) -> tuple[float, float, float]:
            p = rot @ Vector((lx, ly, lz)) + c
            return (p.x, p.y, p.z)

        # Projecting stone vent surround frame
        body.add_box(pl(0.0, h * 0.5 + 0.028, 0.04), (w + 0.10, 0.055, 0.11), SLATE_DEEP, rot_xyz=(0.0, rot_y, 0.0))
        body.add_box(pl(0.0, -h * 0.5 - 0.028, 0.04), (w + 0.10, 0.055, 0.11), SLATE_DEEP, rot_xyz=(0.0, rot_y, 0.0))
        for s in (-1.0, 1.0):
            body.add_box(pl(s * (w * 0.5 + 0.028), 0.0, 0.04), (0.055, h + 0.04, 0.11), SLATE_DEEP, rot_xyz=(0.0, rot_y, 0.0))
        # Dark recessed vent cavity backing (cleanly in front of host wall face, recessed inside surround!)
        body.add_box(pl(0.0, 0.0, 0.008), (w, h, 0.02), LOUVRE_DARK, rot_xyz=(0.0, rot_y, 0.0))
        # Angled louvre slats
        for i in range(slats):
            u = (i + 0.5) / slats - 0.5
            ly = u * (h * 0.80)
            body.add_box(
                pl(0.0, ly, 0.042),
                (w * 0.94, 0.026, 0.065),
                SLATE_LIGHT,
                rot_xyz=(0.45, rot_y, 0.0),
            )

    add_louvre_bay(tx1, 2.26, tz1 + 0.40, 0.44, 0.28, 0.0, slats=4)
    add_louvre_bay(tx1 - 0.43, 1.48, tz1, 0.44, 0.36, -math.pi * 0.5, slats=5)
    add_louvre_bay(tx1, 1.48, tz1 - 0.43, 0.42, 0.34, math.pi, slats=4)

    # Recessed tall vertical server slit windows on West Tower front (+Z)
    for sx in (-0.17, 0.17):
        body.add_window_frame(
            wins,
            (tx1 + sx, 1.46, tz1 + 0.44),
            width=0.14,
            height=0.52,
            rot_y=0.0,
            frame_color=SLATE_DEEP,
            sill_color=SLATE_MID,
            mullion_v=False,
            mullion_h=True,
            depth=0.07,
        )

    # Subtle cyan & amber status indicator strips under West Tower cornice
    body.add_box((tx1 - 0.14, 2.02, tz1 + 0.475), (0.26, 0.036, 0.025), CYAN_STRIP)
    body.add_box((tx1 + 0.19, 2.02, tz1 + 0.475), (0.14, 0.036, 0.025), AMBER_STRIP)

    # 3. Secondary East Edge Relay Tower (x = +0.68, z = +0.08, y = 0.16 .. 2.18)
    tx2, tz2 = 0.68, 0.08
    # Base slate plinth tier (y = 0.16 .. 0.72)
    body.add_box((tx2, 0.44, tz2), (0.86, 0.56, 0.84), SLATE_MID, bevel=0.02)
    # Upper deep slate-blue body (y = 0.72 .. 1.82)
    body.add_box((tx2, 1.27, tz2), (0.80, 1.10, 0.78), SLATE_DEEP, bevel=0.02)
    # Warm cream frieze collar right beneath the overhanging cap
    body.add_box((tx2, 1.80, tz2), (0.84, 0.14, 0.82), CREAM_WALL, bevel=0.012)

    # Overhanging chamfered slate roof cap + rooftop parapet & cooling manifold
    body.add_box((tx2, 1.92, tz2), (1.02, 0.10, 1.00), SLATE_MID, bevel=0.018)
    body.add_box((tx2, 2.02, tz2), (0.88, 0.12, 0.86), SLATE_DEEP, bevel=0.012)
    # Compact rooftop HVAC / relay housing + dual directional fin antennas
    body.add_box((tx2 - 0.10, 2.16, tz2 - 0.08), (0.40, 0.20, 0.34), CREAM_WARM, bevel=0.012)
    body.add_box((tx2 + 0.22, 2.24, tz2 + 0.14), (0.04, 0.32, 0.04), BRASS)
    body.add_box((tx2 + 0.22, 2.34, tz2 + 0.14), (0.20, 0.08, 0.04), SLATE_LIGHT)

    # Recessed louvre vents + window on East Tower
    add_louvre_bay(tx2 + 0.40, 1.28, tz2, 0.42, 0.40, math.pi * 0.5, slats=5)
    add_louvre_bay(tx2, 1.46, tz2 + 0.39, 0.40, 0.26, 0.0, slats=4)
    body.add_window_frame(
        wins,
        (tx2, 0.98, tz2 + 0.40),
        width=0.34,
        height=0.28,
        rot_y=0.0,
        frame_color=CREAM_WALL,
        sill_color=SLATE_LIGHT,
        mullion_v=True,
        mullion_h=False,
        depth=0.07,
    )
    # Subtle cyan/amber status strips on East Tower frieze
    body.add_box((tx2 - 0.14, 1.80, tz2 + 0.42), (0.24, 0.036, 0.025), CYAN_STRIP)
    body.add_box((tx2 + 0.18, 1.80, tz2 + 0.42), (0.14, 0.036, 0.025), AMBER_STRIP)

    # 4. Connecting Base Entrance Hall + Deeply Recessed Portal + Steps (x = +0.02, z = +0.10)
    ex, ez = 0.02, 0.10
    body.add_box((ex, 0.58, ez), (0.88, 0.84, 0.68), CREAM_WARM, bevel=0.018)
    body.add_box((ex, 1.02, ez + 0.04), (0.96, 0.09, 0.80), SLATE_DEEP, bevel=0.015)

    # Deeply recessed central security entrance facing +Z (door proudly clears wall face while recessed -0.10 inside portal!)
    ent_z = ez + 0.34  # +0.44 exact front face of entrance hall wall
    for side in (-1.0, 1.0):
        body.add_box((ex + side * 0.26, 0.52, ent_z + 0.09), (0.11, 0.72, 0.22), SLATE_DEEP)
    body.add_box((ex, 0.90, ent_z + 0.13), (0.74, 0.10, 0.30), SLATE_MID, bevel=0.015)
    # Recessed dark steel double door sitting cleanly outside ent_z (+0.025) yet deep inside the +0.20 portal jambs!
    body.add_box((ex, 0.48, ent_z + 0.025), (0.42, 0.62, 0.05), DOOR_METAL)
    body.add_box((ex, 0.48, ent_z + 0.052), (0.03, 0.60, 0.02), SLATE_LIGHT)
    for side in (-1.0, 1.0):
        body.add_box((ex + side * 0.07, 0.48, ent_z + 0.062), (0.026, 0.12, 0.026), BRASS)
    # Warm recessed transom light above entrance door + tiny cyan status beacon beside jamb
    wins.add_box((ex, 0.81, ent_z + 0.025), (0.40, 0.11, 0.05), 0x92C9BD)
    body.add_box((ex + 0.35, 0.64, ent_z + 0.10), (0.045, 0.09, 0.03), CYAN_STRIP)

    # 2 clean dressed stone threshold steps descending from portal out onto front courtyard (+Z)
    body.add_box((ex, 0.17, ent_z + 0.32), (0.80, 0.10, 0.26), PLINTH_STONE)
    body.add_box((ex, 0.08, 1.18), (0.88, 0.16, 0.24), PLINTH_STONE)
    body.add_box((ex, 0.02, 1.36), (0.94, 0.14, 0.22), PLINTH_DARK)

    # 5. Elevated Tailscale Skybridge uniting West Keep & East Relay across crisp open air gap (y = 1.36 .. 1.66)
    bx, bz = 0.01, -0.02
    body.add_box((bx, 1.50, bz), (0.94, 0.28, 0.42), SLATE_MID, bevel=0.012)
    body.add_box((bx, 1.66, bz), (0.98, 0.06, 0.48), SLATE_DEEP)
    # Underside diagonal support struts + brass maintenance catwalk rail
    for side in (-1.0, 1.0):
        body.add_box((bx + side * 0.25, 1.28, bz), (0.07, 0.28, 0.34), SLATE_DEEP, rot_xyz=(0.0, 0.0, side * 0.55))
    body.add_box((bx, 1.36, bz + 0.24), (0.88, 0.04, 0.08), BRASS)
    # Recessed horizontal skybridge glass window on +Z and -Z
    wins.add_box((bx, 1.51, bz + 0.20), (0.58, 0.13, 0.05), 0x92C9BD)
    wins.add_box((bx, 1.51, bz - 0.20), (0.58, 0.13, 0.05), 0x92C9BD)
    body.add_box((bx, 1.42, bz + 0.22), (0.58, 0.03, 0.03), CYAN_STRIP)

    # 6. Forecourt Quota-Pool Energy/Relay Bollard on Front-Right Corner (+X, +Z)
    body.add_prism((0.92, 0.24, 0.80), 0.19, 0.17, 0.16, 6, SLATE_DEEP)
    wins.add_prism((0.92, 0.56, 0.80), 0.105, 0.105, 0.48, 6, 0x92C9BD)
    body.add_prism((0.92, 0.84, 0.80), 0.14, 0.075, 0.10, 6, BRASS)

    body_obj = body.to_mesh_object("bldg_bot-10_body", bmat, root, write_vertex_colors=True)
    win_obj = wins.to_mesh_object("bldg_bot-10_windows", wmat, root, write_vertex_colors=False)
    bake_building_ao(body_obj)
    return root


# ---------------------------------------------------------------------------
# Building 3: precision-workshop (`bldg_bot-5`) — Workshop / Smithy Cabin
# Teal pitched overhanging roof with eaves/ridge, recessed door + timber lintel,
# terminal/gear relief signboard, workbench porch, brick chimney
# ---------------------------------------------------------------------------

def build_bot5_workshop_cabin(
    bmat: bpy.types.Material,
    wmat: bpy.types.Material,
) -> bpy.types.Object:
    root = bpy.data.objects.new("bldg_bot-5", None)
    bpy.context.collection.objects.link(root)

    body = LowPolyArchBuilder()
    wins = LowPolyArchBuilder()

    # Palette (warm cream plaster, celadon-teal tiles, charred timber, terracotta brick, brass)
    STONE_PLINTH = 0x9CA6A0
    STONE_DARK = 0x6F7A75
    PLASTER_CREAM = 0xEAEAE0
    PLASTER_DADO = 0xC6C8BC
    ROOF_TEAL = 0x266152
    ROOF_TEAL_LIGHT = 0x337664
    TIMBER_DARK = 0x453123
    TIMBER_MID = 0x735036
    TIMBER_DECK = 0x966D48
    BRICK_TERRA = 0xA8553C
    BRICK_DARK = 0x86402B
    BRASS = 0xDEB562
    IRON = 0x2A3035

    # 1. Stepped Bluestone Foundation Plinth extending down to y = -0.24
    body.add_box((0.0, -0.05, 0.06), (2.74, 0.38, 2.52), STONE_DARK, bevel=0.12)
    body.add_box((0.0, 0.14, 0.06), (2.62, 0.06, 2.40), STONE_PLINTH, bevel=0.08)

    # 2. Main Workshop Cabin Volume (x in [-0.84..+0.84], z in [-0.80..+0.48], y = 0.16 .. 1.38)
    cz = -0.16
    w_cab, h_cab, d_cab = 1.68, 1.22, 1.28
    # Stone wainscot base band (y = 0.16 .. 0.44)
    body.add_box((0.0, 0.30, cz), (w_cab + 0.04, 0.28, d_cab + 0.04), PLASTER_DADO, bevel=0.015)
    # Warm cream plaster upper walls (y = 0.44 .. 1.38)
    body.add_box((0.0, 0.91, cz), (w_cab, 0.94, d_cab), PLASTER_CREAM)
    # Solid triangular plaster gable infill under the pitched roof (ridge along Z, gables on +Z/-Z!)
    # Wait: let's orient the main pitched ridge along X so the broad teal front roof slope faces +Z
    # (showing off the teal tiles, dormer, eaves, AND overhanging porch to the island camera)!
    body.add_gable_prism(
        (0.0, 1.68, cz),
        width_x=d_cab - 0.02,
        height_y=0.62,
        depth_z=w_cab - 0.02,
        hex_color=PLASTER_CREAM,
        rot_xyz=(0.0, math.pi * 0.5, 0.0),
    )

    # Sturdy charred-timber corner posts & horizontal framing beams
    for sx in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            body.add_box(
                (sx * (w_cab * 0.5), 0.77, cz + sz * (d_cab * 0.5)),
                (0.11, 1.24, 0.11),
                TIMBER_DARK,
                bevel=0.01,
            )
    # Horizontal timber tie-beam along front & back eaves
    for sz in (-1.0, 1.0):
        body.add_box((0.0, 1.36, cz + sz * (d_cab * 0.5 + 0.01)), (w_cab + 0.10, 0.09, 0.10), TIMBER_DARK)

    # 3. Teal Pitched Overhanging Roof with Thick Eaves, Rafters, Ridge Beam & Front Clerestory Dormer
    # Ridge runs along X at z = cz (-0.16), peak y = 2.02; front (+Z) & rear (-Z) slopes pitch down to y = 1.28!
    pitch = 0.58  # ~33 deg cozy cottage pitch
    slope_len = 1.18
    roof_w = w_cab + 0.54  # generous 0.27 overhang beyond gable walls on both left & right!
    # Front (+Z) roof slab
    body.add_box(
        (0.0, 1.66, cz + 0.44),
        (roof_w, 0.10, slope_len),
        ROOF_TEAL,
        rot_xyz=(pitch, 0.0, 0.0),
        bevel=0.015,
    )
    # Rear (-Z) roof slab
    body.add_box(
        (0.0, 1.66, cz - 0.44),
        (roof_w, 0.10, slope_len),
        ROOF_TEAL,
        rot_xyz=(-pitch, 0.0, 0.0),
        bevel=0.015,
    )
    # Raised celadon roof tile ribs for tactile low-poly craft texture
    for rx in (-0.82, -0.41, 0.0, 0.41, 0.82):
        body.add_box((rx, 1.70, cz + 0.45), (0.06, 0.05, slope_len * 0.96), ROOF_TEAL_LIGHT, rot_xyz=(pitch, 0.0, 0.0))
        body.add_box((rx, 1.70, cz - 0.45), (0.06, 0.05, slope_len * 0.96), ROOF_TEAL_LIGHT, rot_xyz=(-pitch, 0.0, 0.0))
    # Bold charred-timber ridge beam + refined tapered brass ridge finials
    body.add_box((0.0, 2.04, cz), (roof_w + 0.10, 0.13, 0.14), TIMBER_DARK, bevel=0.015)
    for sx in (-1.0, 1.0):
        body.add_prism((sx * (roof_w * 0.5 + 0.06), 2.08, cz), 0.085, 0.035, 0.16, 4, BRASS, rot_xyz=(0.0, math.pi * 0.25, 0.0))
    # Exposed timber bargeboards & rafter tails tucked under front & rear eaves
    for sx in (-1.0, 1.0):
        bx = sx * (roof_w * 0.5 - 0.03)
        body.add_box((bx, 1.62, cz + 0.44), (0.07, 0.12, slope_len + 0.04), TIMBER_DARK, rot_xyz=(pitch, 0.0, 0.0))
        body.add_box((bx, 1.62, cz - 0.44), (0.07, 0.12, slope_len + 0.04), TIMBER_DARK, rot_xyz=(-pitch, 0.0, 0.0))
    for rx in (-0.72, -0.24, 0.24, 0.72):
        body.add_box((rx, 1.31, cz + 0.92), (0.06, 0.07, 0.24), TIMBER_MID, rot_xyz=(pitch, 0.0, 0.0))

    # Cute Front Roof Dormer Window facing +Z (breaks up roof silhouette & glows softly at night!)
    dx_d = 0.22
    body.add_box((dx_d, 1.64, cz + 0.44), (0.48, 0.34, 0.40), PLASTER_CREAM)
    body.add_box((dx_d, 1.84, cz + 0.48), (0.58, 0.07, 0.50), ROOF_TEAL, rot_xyz=(0.14, 0.0, 0.0))
    body.add_window_frame(
        wins,
        (dx_d, 1.64, cz + 0.65),
        width=0.30,
        height=0.20,
        rot_y=0.0,
        frame_color=TIMBER_DARK,
        mullion_v=True,
        mullion_h=False,
        depth=0.06,
    )

    # 4. Recessed Door + Heavy Timber Lintel (+Z, offset left x = -0.34)
    front_z = cz + d_cab * 0.5  # +0.48 exact front face of cabin wall
    door_x = -0.34
    # Deep projecting heavy timber jambs & oversized workshop lintel beam framing a true recessed opening
    for side in (-1.0, 1.0):
        body.add_box((door_x + side * 0.27, 0.58, front_z + 0.08), (0.10, 0.82, 0.18), TIMBER_DARK)
    body.add_box((door_x, 1.01, front_z + 0.10), (0.78, 0.12, 0.24), TIMBER_DARK, bevel=0.015)
    # Recessed wooden plank door seated proudly past front_z (+0.025) yet deeply inset (-0.11) behind jambs!
    body.add_box((door_x, 0.56, front_z + 0.025), (0.44, 0.76, 0.05), TIMBER_MID)
    body.add_box((door_x, 0.56, front_z + 0.052), (0.025, 0.74, 0.016), TIMBER_DARK)
    for hy in (0.36, 0.76):
        body.add_box((door_x, hy, front_z + 0.056), (0.40, 0.045, 0.022), IRON)
    body.add_box((door_x + 0.14, 0.56, front_z + 0.065), (0.04, 0.08, 0.03), BRASS)

    # Warm recessed workshop windows on front-right (+Z) and west side gable (-X)
    body.add_window_frame(
        wins,
        (0.36, 0.84, front_z),
        width=0.44,
        height=0.34,
        rot_y=0.0,
        frame_color=TIMBER_DARK,
        sill_color=TIMBER_MID,
        mullion_v=True,
        mullion_h=True,
        depth=0.08,
    )
    body.add_window_frame(
        wins,
        (-w_cab * 0.5, 0.82, cz + 0.12),
        width=0.34,
        height=0.34,
        rot_y=-math.pi * 0.5,
        frame_color=TIMBER_DARK,
        sill_color=TIMBER_MID,
        mullion_v=True,
        mullion_h=False,
        depth=0.08,
    )

    # 5. Raised Timber Workbench Porch (+Z, z = 0.48 .. 1.14) + Lean-To Porch Awning + Steps
    # Timber plank porch deck sitting cleanly on top of stone plinth
    body.add_box((0.0, 0.20, 0.82), (1.76, 0.09, 0.68), TIMBER_DECK, bevel=0.012)
    # 2 stout timber porch posts on stone column bases
    for px in (-0.78, 0.78):
        body.add_box((px, 0.28, 1.08), (0.14, 0.12, 0.14), STONE_PLINTH)
        body.add_box((px, 0.72, 1.08), (0.09, 0.82, 0.09), TIMBER_DARK)
    # Porch fascia beam & overhanging teal lean-to awning connecting seamlessly under main eave
    body.add_box((0.0, 1.12, 1.08), (1.72, 0.09, 0.10), TIMBER_DARK)
    body.add_box((0.0, 1.24, 0.86), (1.88, 0.08, 0.74), ROOF_TEAL_LIGHT, rot_xyz=(0.24, 0.0, 0.0), bevel=0.012)

    # 2 wide entry steps centered in front of the porch door (x = -0.34)
    body.add_box((door_x, 0.13, 1.22), (0.76, 0.12, 0.24), TIMBER_MID)
    body.add_box((door_x, 0.04, 1.40), (0.84, 0.12, 0.24), STONE_PLINTH)

    # Crafted Workbench on Right Side of Porch (x = +0.36, z = 0.82) + Vise + Toolbox + Crate!
    body.add_box((0.36, 0.50, 0.80), (0.64, 0.06, 0.34), TIMBER_MID, bevel=0.008)
    for lx in (-0.26, 0.26):
        for lz in (-0.12, 0.12):
            body.add_box((0.36 + lx, 0.36, 0.80 + lz), (0.055, 0.24, 0.055), TIMBER_DARK)
    # Miniature vise & brass-latched toolbox resting on the workbench top
    body.add_box((0.56, 0.56, 0.90), (0.10, 0.08, 0.10), IRON)
    body.add_box((0.24, 0.58, 0.78), (0.22, 0.12, 0.14), ROOF_TEAL)
    body.add_box((0.24, 0.65, 0.78), (0.12, 0.03, 0.03), BRASS)
    # Stacked timber supply crate next to right porch post
    body.add_box((0.98, 0.32, 0.74), (0.32, 0.30, 0.32), TIMBER_MID, rot_xyz=(0.0, 0.22, 0.0), bevel=0.012)

    # Hanging Warm Porch Lantern suspended under left-center porch beam
    body.add_prism((-0.62, 1.04, 1.04), 0.016, 0.016, 0.12, 5, IRON)
    body.add_prism((-0.62, 0.96, 1.04), 0.08, 0.03, 0.05, 6, BRASS)
    wins.add_prism((-0.62, 0.88, 1.04), 0.055, 0.055, 0.12, 6, 0xB4D7CB)
    body.add_prism((-0.62, 0.81, 1.04), 0.065, 0.055, 0.03, 6, BRASS)

    # 6. Terminal / Gear Relief Signboard mounted prominently on Front Porch Fascia!
    sign_x, sign_y, sign_z = 0.04, 1.24, 1.22
    # Solid iron rear mounting brackets tying signboard cleanly into the porch fascia beam
    for sx in (-0.22, 0.22):
        body.add_box((sign_x + sx, 1.18, 1.15), (0.05, 0.14, 0.14), IRON)
    # Charred-timber signboard frame with brass corner studs (clean >= 16mm layer separation!)
    body.add_box((sign_x, sign_y, sign_z), (0.68, 0.28, 0.065), TIMBER_DARK, bevel=0.012)
    body.add_box((sign_x, sign_y, sign_z + 0.032), (0.60, 0.21, 0.036), IRON)
    # Left half of signboard: recessed glowing miniature terminal screen (`WindowGlass`) cleanly 18mm proud of iron face!
    wins.add_box((sign_x - 0.13, sign_y + 0.01, sign_z + 0.052), (0.22, 0.13, 0.032), 0x92C9BD)
    body.add_box((sign_x - 0.13, sign_y - 0.075, sign_z + 0.056), (0.14, 0.022, 0.028), BRASS)
    # Right half of signboard: sculpted 3D toothed brass gear relief!
    body.add_cogwheel(
        (sign_x + 0.16, sign_y, sign_z + 0.062),
        radius=0.075,
        thickness=0.032,
        teeth=8,
        hex_color=BRASS,
        hub_color=TIMBER_DARK,
        axis="Z",
        rot_angle=0.25,
    )

    # 7. Side-Wall Interlocking Toothed Brass Cogwheels & Conduit Pipe on East Gable (+X)
    gx = w_cab * 0.5 + 0.04
    body.add_box((gx, 0.86, cz + 0.04), (0.08, 0.78, 0.86), TIMBER_DARK)
    body.add_cogwheel((gx + 0.07, 0.74, cz + 0.20), 0.23, 0.065, 10, BRASS, TIMBER_DARK, axis="X", rot_angle=0.15)
    body.add_cogwheel((gx + 0.07, 1.04, cz - 0.10), 0.16, 0.065, 8, BRASS, TIMBER_DARK, axis="X", rot_angle=0.45)
    # Vertical brass steam conduit pipe on back-east corner
    body.add_prism((gx + 0.04, 0.82, cz - 0.46), 0.042, 0.042, 1.24, 6, BRASS)

    # 8. Tapered Terracotta Brick Chimney on West-Rear Corner (-X, -Z, y = 0.14 .. 2.48)
    ch_x, ch_z = -0.68, -0.66
    # Wide stepped brick hearth base
    body.add_box((ch_x, 0.56, ch_z), (0.48, 0.86, 0.48), BRICK_TERRA, bevel=0.018)
    body.add_box((ch_x, 1.02, ch_z), (0.44, 0.10, 0.44), STONE_PLINTH)
    # Mid tapered chimney shaft piercing cleanly through the teal roof slope
    body.add_box((ch_x, 1.66, ch_z), (0.36, 1.24, 0.36), BRICK_TERRA, bevel=0.015)
    # Decorative darker brick banding + stone corbel crown cap + terracotta flue pot
    body.add_box((ch_x, 2.22, ch_z), (0.42, 0.10, 0.42), BRICK_DARK, bevel=0.012)
    body.add_box((ch_x, 2.31, ch_z), (0.46, 0.08, 0.46), STONE_PLINTH, bevel=0.012)
    body.add_prism((ch_x, 2.42, ch_z), 0.11, 0.09, 0.18, 6, BRICK_DARK)

    body_obj = body.to_mesh_object("bldg_bot-5_body", bmat, root, write_vertex_colors=True)
    win_obj = wins.to_mesh_object("bldg_bot-5_windows", wmat, root, write_vertex_colors=False)
    bake_building_ao(body_obj)
    return root


# ---------------------------------------------------------------------------
# Export, Verification Metrics & Mandatory EEVEE Studio Preview Render
# ---------------------------------------------------------------------------

def measure_building_root(root_obj: bpy.types.Object) -> dict[str, object]:
    bpy.context.view_layer.update()
    tris = 0
    xs: list[float] = []
    ys: list[float] = []
    zs: list[float] = []
    mats: set[str] = set()

    for ch in root_obj.children_recursive:
        if ch.type != "MESH":
            continue
        mw = ch.matrix_world
        ch.data.calc_loop_triangles()
        tris += len(ch.data.loop_triangles)
        for m in ch.data.materials:
            if m:
                mats.add(m.name)
        for v in ch.data.vertices:
            pt = b2t(mw @ v.co)
            xs.append(pt.x)
            ys.append(pt.y)
            zs.append(pt.z)

    return {
        "name": root_obj.name,
        "tris": tris,
        "w": round(max(xs) - min(xs), 3) if xs else 0.0,
        "h": round(max(ys) - min(ys), 3) if ys else 0.0,
        "d": round(max(zs) - min(zs), 3) if zs else 0.0,
        "min_y": round(min(ys), 3) if ys else 0.0,
        "max_y": round(max(ys), 3) if ys else 0.0,
        "mats": sorted(mats),
    }


def export_north_buildings_glb(out_path: Path) -> tuple[int, list[dict[str, object]]]:
    clear_scene()
    bmat, wmat = make_building_materials()

    roots = [
        build_bot6_lighthouse(bmat, wmat),
        build_bot10_server_keep(bmat, wmat),
        build_bot5_workshop_cabin(bmat, wmat),
    ]
    stats = [measure_building_root(r) for r in roots]

    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_vertex_color="ACTIVE",
        export_active_vertex_color_when_no_material=True,
        export_animations=False,
    )
    return out_path.stat().st_size, stats


def render_studio_preview(glb_path: Path, preview_path: Path) -> None:
    """
    Re-imports the freshly exported `buildings-north.glb`, arranges the 3 buildings side-by-side
    on a clean studio plinth floor, and renders a 2-row studio sheet (wide front 3/4 lineup +
    3 individual close-up front-3/4 portraits) via Blender 5.3.1 EEVEE!
    """
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    bpy.context.view_layer.update()

    roots = [
        bpy.data.objects.get("bldg_bot-6"),
        bpy.data.objects.get("bldg_bot-10"),
        bpy.data.objects.get("bldg_bot-5"),
    ]
    assert all(r is not None for r in roots), "Re-imported GLB missing expected bldg_* root nodes!"

    # Arrange cleanly side-by-side along X in Blender space (+Z up, -Y front!)
    positions_x = [-4.2, 0.0, 4.2]
    for r, px in zip(roots, positions_x):
        r.location = Vector((px, 0.0, 0.0))

    # Add a soft studio ground plane at z = 0 (Three.js y = 0) so grounding & plinth skirts are clearly checked!
    bpy.ops.mesh.primitive_plane_add(size=42.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "StudioFloor"
    fmat = bpy.data.materials.new("StudioFloorMat")
    fnodes = fmat.node_tree.nodes
    flinks = fmat.node_tree.links
    fnodes.clear()
    fout = fnodes.new(type="ShaderNodeOutputMaterial")
    fbsdf = fnodes.new(type="ShaderNodeBsdfPrincipled")
    fbsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(0x7EA482)
    fbsdf.inputs["Roughness"].default_value = 0.90
    flinks.new(fbsdf.outputs["BSDF"], fout.inputs["Surface"])
    floor.data.materials.append(fmat)

    # Cozy late-afternoon sunlight + sky fill so both matte vertex colors and subtle WindowGlass glow read!
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 24
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.15

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    wn = world.node_tree.nodes
    wl = world.node_tree.links
    wn.clear()
    wout = wn.new(type="ShaderNodeOutputWorld")
    bg = wn.new(type="ShaderNodeBackground")
    bg.inputs["Color"].default_value = hex_to_linear_rgba(0xB9D2D8)
    bg.inputs["Strength"].default_value = 0.65
    wl.new(bg.outputs["Background"], wout.inputs["Surface"])

    # Warm key sun from front-right 3/4 (+X, -Y, +Z in Blender)
    sun_data = bpy.data.lights.new("KeySun", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.94, 0.84)
    sun_data.angle = math.radians(2.5)
    sun_obj = bpy.data.objects.new("KeySun", sun_data)
    bpy.context.collection.objects.link(sun_obj)
    sun_obj.rotation_euler = Euler((math.radians(52), math.radians(12), math.radians(34)), "XYZ")

    # Cool rim fill from back-left
    fill_data = bpy.data.lights.new("RimFill", type="AREA")
    fill_data.energy = 260.0
    fill_data.size = 10.0
    fill_data.color = (0.78, 0.88, 1.0)
    fill_obj = bpy.data.objects.new("RimFill", fill_data)
    bpy.context.collection.objects.link(fill_obj)
    fill_obj.location = Vector((-9.0, 8.0, 7.5))
    fill_obj.rotation_euler = (Vector((0.0, 0.0, 1.5)) - fill_obj.location).to_track_quat("-Z", "Y").to_euler()

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 42.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    def point_cam(loc: tuple[float, float, float], target: tuple[float, float, float], lens: float = 42.0) -> None:
        cam_data.lens = lens
        cam_obj.location = Vector(loc)
        direction = Vector(target) - cam_obj.location
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    preview_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_dir = preview_path.parent

    # Shot 1: Wide front 3/4 lineup (all 3 buildings side-by-side, showing front doors at -Y Blender = +Z glTF!)
    scene.render.resolution_x = 1500
    scene.render.resolution_y = 620
    scene.render.image_settings.file_format = "PNG"
    point_cam((4.6, -12.6, 5.7), (0.0, 0.0, 1.85), lens=38.0)
    shot_wide = tmp_dir / "_north_wide.png"
    scene.render.filepath = str(shot_wide)
    bpy.ops.render.render(write_still=True)

    # Shots 2-4: Crisp close-up front-3/4 portraits of each individual building
    scene.render.resolution_x = 500
    scene.render.resolution_y = 480
    closeup_specs = [
        ("bot6", (-4.2 + 2.55, -5.20, 3.05), (-4.2, 0.0, 2.02)),
        ("bot10", (0.0 + 2.35, -4.45, 2.45), (0.0, 0.0, 1.52)),
        ("bot5", (4.2 + 2.25, -4.05, 2.05), (4.2, 0.0, 1.22)),
    ]
    closeup_paths: list[Path] = []
    for tag, loc, tgt in closeup_specs:
        point_cam(loc, tgt, lens=44.0)
        p = tmp_dir / f"_north_{tag}.png"
        scene.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        closeup_paths.append(p)

    # Stitch into ONE clean 1500x1100 studio sheet using Blender's built-in Image pixel buffer (zero external deps!)
    w_img = bpy.data.images.load(str(shot_wide))
    c_imgs = [bpy.data.images.load(str(p)) for p in closeup_paths]

    out_w, out_h = 1500, 1100
    sheet = bpy.data.images.new("NorthPreviewSheet", width=out_w, height=out_h, alpha=False)
    buf = [0.12] * (out_w * out_h * 4)

    # Note: Blender image rows are bottom-to-top (y=0 is bottom row!).
    # Place 3 close-ups on bottom (y = 0..480) and wide lineup on top (y = 480..1100).
    wide_px = list(w_img.pixels[:])
    for row in range(620):
        src_start = row * 1500 * 4
        dst_start = (480 + row) * out_w * 4
        buf[dst_start : dst_start + 1500 * 4] = wide_px[src_start : src_start + 1500 * 4]

    for idx, cimg in enumerate(c_imgs):
        cpx = list(cimg.pixels[:])
        x_off = idx * 500
        for row in range(480):
            src_start = row * 500 * 4
            dst_start = (row * out_w + x_off) * 4
            buf[dst_start : dst_start + 500 * 4] = cpx[src_start : src_start + 500 * 4]

    sheet.pixels[:] = buf
    sheet.filepath_raw = str(preview_path)
    sheet.file_format = "PNG"
    sheet.save()

    # Clean up temporary intermediate frames
    for tmp_p in [shot_wide, *closeup_paths]:
        try:
            tmp_p.unlink()
        except OSError:
            pass


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    preview_path: Path | None = None
    if "--preview" in argv:
        p_idx = argv.index("--preview")
        preview_path = Path(argv[p_idx + 1]) if p_idx + 1 < len(argv) else DEFAULT_PREVIEW

    size_bytes, stats = export_north_buildings_glb(OUT_GLB)
    total_tris = sum(int(s["tris"]) for s in stats)

    print("=== ORCAMILY v0.4 NORTH 3 BUILDINGS SUMMARY ===")
    for s in stats:
        print(
            f"  {str(s['name']):14s} | {int(s['tris']):5d} tris | "
            f"bbox (w={s['w']:.2f}, h={s['h']:.2f}, d={s['d']:.2f}) | "
            f"y=[{s['min_y']:.2f}..{s['max_y']:.2f}] | mats={s['mats']}"
        )
    print(
        f"  TOTAL GLB      | {total_tris:5d} tris | {size_bytes / 1024.0:6.1f} KiB "
        f"({size_bytes} bytes, budget < 600 KiB) -> {OUT_GLB}"
    )

    assert size_bytes < 600 * 1024, f"buildings-north.glb ({size_bytes} bytes) exceeds 600 KiB budget!"

    if preview_path is not None:
        render_studio_preview(OUT_GLB, preview_path)
        print(f"  STUDIO PREVIEW | saved -> {preview_path}")


if __name__ == "__main__":
    main()
