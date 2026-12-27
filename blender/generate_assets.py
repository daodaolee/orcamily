#!/usr/bin/env python3
"""
Orcamily v0.3 — Reproducible Headless Blender 5.3.1 V3 Prop & Boutique Courtyard Pipeline.

Loads `assets/models/westie-base.glb` (the Cycles high-to-low baked Hunyuan3D-2.1 sculpted
Westie produced by `blender/bake_hunyuan_westie.py`) READ-ONLY to build exact Three.js-space
BVHTrees, and generates silky-smooth, BVH-calibrated GLB assets:
  1. assets/models/westie-props.glb  (~8,000-13,500 smooth tris, < 800 KiB; 10 calibrated V3 props
                                      fitted to `westie-base.glb` with zero clipping, floating, or eye blocking)
  2. assets/models/studio-av.glb     (Hero boutique courtyard: Harbor Soundstage; rebuilt only with --with-studio)

Note: `westie-base.glb` is NEVER overwritten unless `--rebuild-legacy-base` is explicitly passed.

Run:
  /opt/homebrew/bin/blender --background --python blender/generate_assets.py
"""

from __future__ import annotations

import math
import os
import sys
from pathlib import Path
from typing import Callable, Iterable, Sequence

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT_DIR / "assets" / "models"


# ---------------------------------------------------------------------------
# Coordinate & Color Space Utilities
# Three.js (Y-up, +Z forward) <-> Blender (Z-up, -Y forward) so glTF export_yup=True
# lands every vertex, normal, and pivot at the exact (x, y, z) Three.js coordinates!
# ---------------------------------------------------------------------------

MAT_T2B = Matrix(((1.0, 0.0, 0.0), (0.0, 0.0, -1.0), (0.0, 1.0, 0.0)))
MAT_B2T = MAT_T2B.transposed()


def t2b(x: float, y: float, z: float) -> Vector:
    return Vector((float(x), float(-z), float(y)))


def t2b_vec(v: Sequence[float]) -> Vector:
    return Vector((float(v[0]), float(-v[2]), float(v[1])))


def b2t_vec(v: Vector) -> Vector:
    return Vector((float(v.x), float(v.z), float(-v.y)))


def three_euler_to_blender_quat(rot_xyz: tuple[float, float, float]) -> Quaternion:
    r_three = Euler(rot_xyz, "XYZ").to_matrix()
    r_bl = MAT_T2B @ r_three @ MAT_B2T
    return r_bl.to_quaternion()


def srgb_channel_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgb(hex_val: int) -> tuple[float, float, float]:
    r = ((hex_val >> 16) & 0xFF) / 255.0
    g = ((hex_val >> 8) & 0xFF) / 255.0
    b = (hex_val & 0xFF) / 255.0
    return (
        srgb_channel_to_linear(r),
        srgb_channel_to_linear(g),
        srgb_channel_to_linear(b),
    )


def hex_to_linear_rgba(hex_val: int, shade: float = 1.0, alpha: float = 1.0) -> tuple[float, float, float, float]:
    rl, gl, bl = hex_to_linear_rgb(hex_val)
    return (
        max(0.0, min(1.0, rl * shade)),
        max(0.0, min(1.0, gl * shade)),
        max(0.0, min(1.0, bl * shade)),
        max(0.0, min(1.0, alpha)),
    )


def lerp_linear_rgb(
    c0: tuple[float, float, float],
    c1: tuple[float, float, float],
    t: float,
) -> tuple[float, float, float]:
    u = max(0.0, min(1.0, t))
    return (
        c0[0] + (c1[0] - c0[0]) * u,
        c0[1] + (c1[1] - c0[1]) * u,
        c0[2] + (c1[2] - c0[2]) * u,
    )


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if abs(edge1 - edge0) < 1e-8:
        return 1.0 if x >= edge1 else 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def clear_scene() -> None:
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for block_col in (bpy.data.meshes, bpy.data.materials, bpy.data.metaballs):
        for block in list(block_col):
            if block.users == 0:
                block_col.remove(block)


def make_vertex_color_material(
    name: str,
    roughness: float = 0.82,
    metallic: float = 0.02,
    alpha_blend: bool = False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new(type="ShaderNodeOutputMaterial")
    bsdf = nodes.new(type="ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    vc_node = nodes.new(type="ShaderNodeVertexColor")
    vc_node.layer_name = "Col"

    links.new(vc_node.outputs["Color"], bsdf.inputs["Base Color"])
    if alpha_blend:
        mat.surface_render_method = "BLENDED"
        links.new(vc_node.outputs["Alpha"], bsdf.inputs["Alpha"])
    links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])
    return mat


def set_mesh_smooth(mesh: bpy.types.Mesh) -> None:
    if len(mesh.polygons) > 0:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()


# ---------------------------------------------------------------------------
# Smooth Organic Metaball -> Voxel Remesh -> Smooth Modifier Pipeline
# ---------------------------------------------------------------------------

def build_metaball_remeshed_object(
    name: str,
    elements: list[dict],
    voxel_size: float,
    smooth_factor: float,
    smooth_iters: int,
    pivot_three: tuple[float, float, float],
    material: bpy.types.Material | None = None,
    parent: bpy.types.Object | None = None,
    sculpt_fn: Callable[[Vector], Vector] | None = None,
    post_smooth_iters: int = 0,
) -> bpy.types.Object:
    """
    Fuses analytic Metaball primitives (BALL, ELLIPSOID, CAPSULE) into a single watertight
    organic volume, voxel-remeshes into uniform quads, relaxes with Smooth modifiers, applies
    an optional Three.js-space micro-sculpt function (e.g. eye sockets, smile dimples, paw toes),
    and shifts vertices relative to `pivot_three`.
    """
    mball = bpy.data.metaballs.new(name + "_mb")
    mball.resolution = max(0.0045, voxel_size * 0.78)
    mball.render_resolution = mball.resolution
    mball.threshold = 0.60

    for spec in elements:
        kind = spec.get("type", "ELLIPSOID")
        el = mball.elements.new(type=kind)
        cx, cy, cz = spec["pos"]
        el.co = t2b(cx, cy, cz)
        el.radius = float(spec.get("radius", 1.0))
        el.stiffness = float(spec.get("stiffness", 2.0))
        el.use_negative = bool(spec.get("negative", False))
        if "size" in spec:
            sx, sy, sz = spec["size"]
            el.size_x = float(sx)
            el.size_y = float(sz)  # Blender Y corresponds to -Three Z
            el.size_z = float(sy)  # Blender Z corresponds to +Three Y
        if "rot" in spec:
            el.rotation = three_euler_to_blender_quat(spec["rot"])

    mb_obj = bpy.data.objects.new(name + "_mb_obj", mball)
    bpy.context.collection.objects.link(mb_obj)
    bpy.context.view_layer.update()

    deps = bpy.context.evaluated_depsgraph_get()
    eval_obj = mb_obj.evaluated_get(deps)
    mesh = bpy.data.meshes.new_from_object(eval_obj)
    bpy.data.objects.remove(mb_obj, do_unlink=True)
    bpy.data.metaballs.remove(mball)

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj

    rem = obj.modifiers.new("VoxelRemesh", "REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = voxel_size
    rem.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=rem.name)

    if smooth_iters > 0:
        sm = obj.modifiers.new("RelaxSmooth", "SMOOTH")
        sm.factor = smooth_factor
        sm.iterations = smooth_iters
        bpy.ops.object.modifier_apply(modifier=sm.name)

    if sculpt_fn is not None:
        for v in obj.data.vertices:
            pt = b2t_vec(v.co)
            pt_new = sculpt_fn(pt)
            v.co = t2b(pt_new.x, pt_new.y, pt_new.z)
        obj.data.update()

    if post_smooth_iters > 0:
        sm2 = obj.modifiers.new("PostSculptSmooth", "SMOOTH")
        sm2.factor = 0.52
        sm2.iterations = post_smooth_iters
        bpy.ops.object.modifier_apply(modifier=sm2.name)

    pivot_bl = t2b(*pivot_three)
    for v in obj.data.vertices:
        v.co -= pivot_bl
    set_mesh_smooth(obj.data)

    if material is not None:
        obj.data.materials.append(material)

    if parent is not None:
        parent_world_bl = parent.matrix_world.translation.copy()
        obj.parent = parent
        obj.location = pivot_bl - parent_world_bl
    else:
        obj.location = pivot_bl

    bpy.context.view_layer.update()
    return obj


# ---------------------------------------------------------------------------
# Smooth Parametric / Subsurf BMesh Builder (for Eyes, Nose, Ears, Tail & V3 Props)
# ---------------------------------------------------------------------------

class SmoothToyBuilder:
    """
    Accumulates smooth quad/tri geometry in Three.js coordinates with per-vertex linear RGBA,
    supporting clean Catmull-Clark Subdivision or direct high-segment smooth normals!
    """

    def __init__(self) -> None:
        self.bm = bmesh.new()
        self.vcol_layer = self.bm.verts.layers.float_color.new("VColTmp")

    def _add_mapped_bmesh(
        self,
        tmp: bmesh.types.BMesh,
        center: tuple[float, float, float],
        rot_euler_xyz: tuple[float, float, float],
        rgba_or_fn: tuple[float, float, float, float] | Callable[[Vector], tuple[float, float, float, float]],
    ) -> list[bmesh.types.BMVert]:
        rot = Euler(rot_euler_xyz, "XYZ").to_matrix()
        offset = Vector(center)
        bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))

        vert_map: dict[int, bmesh.types.BMVert] = {}
        out_verts: list[bmesh.types.BMVert] = []
        for v in tmp.verts:
            p_three = rot @ v.co + offset
            nv = self.bm.verts.new(t2b(p_three.x, p_three.y, p_three.z))
            rgba = rgba_or_fn(p_three) if callable(rgba_or_fn) else rgba_or_fn
            nv[self.vcol_layer] = rgba
            vert_map[v.index] = nv
            out_verts.append(nv)

        for f in tmp.faces:
            mapped = [vert_map[v.index] for v in f.verts]
            try:
                nf = self.bm.faces.new(mapped)
                nf.smooth = True
            except ValueError:
                pass
        return out_verts

    def add_uv_ellipsoid(
        self,
        center: tuple[float, float, float],
        radii: tuple[float, float, float],
        u_segs: int,
        v_segs: int,
        hex_color: int,
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
        alpha: float = 1.0,
        deform_fn: Callable[[Vector], Vector] | None = None,
        color_fn: Callable[[Vector], tuple[float, float, float, float]] | None = None,
    ) -> None:
        tmp = bmesh.new()
        bmesh.ops.create_uvsphere(tmp, u_segments=u_segs, v_segments=v_segs, radius=1.0)
        for v in tmp.verts:
            p = Vector((v.co.x * radii[0], v.co.y * radii[1], v.co.z * radii[2]))
            if deform_fn is not None:
                p = deform_fn(p)
            v.co = p
        rgba = color_fn if color_fn is not None else hex_to_linear_rgba(hex_color, alpha=alpha)
        self._add_mapped_bmesh(tmp, center, rot_euler_xyz, rgba)
        tmp.free()

    def add_loft(
        self,
        rings: list[list[tuple[float, float, float]]],
        ring_rgbas: list[tuple[float, float, float, float]] | tuple[float, float, float, float],
        cap_start: bool = True,
        cap_end: bool = True,
        vert_rgba_fn: Callable[[Vector, int, int], tuple[float, float, float, float]] | None = None,
    ) -> None:
        """Lofts smooth closed rings in Three.js space with smooth centre-fan caps (no N-gon creases!)."""
        bm_rings: list[list[bmesh.types.BMVert]] = []
        for r_idx, ring in enumerate(rings):
            base_rgba = (
                ring_rgbas[min(r_idx, len(ring_rgbas) - 1)]
                if isinstance(ring_rgbas, list)
                else ring_rgbas
            )
            row: list[bmesh.types.BMVert] = []
            for v_idx, (x, y, z) in enumerate(ring):
                nv = self.bm.verts.new(t2b(x, y, z))
                nv[self.vcol_layer] = (
                    vert_rgba_fn(Vector((x, y, z)), r_idx, v_idx)
                    if vert_rgba_fn is not None
                    else base_rgba
                )
                row.append(nv)
            bm_rings.append(row)

        n_seg = len(bm_rings[0])
        for r_idx in range(len(bm_rings) - 1):
            r0 = bm_rings[r_idx]
            r1 = bm_rings[r_idx + 1]
            for i in range(n_seg):
                ni = (i + 1) % n_seg
                try:
                    f = self.bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
                    f.smooth = True
                except ValueError:
                    pass

        if cap_start and len(rings[0]) >= 3:
            cx = sum(p[0] for p in rings[0]) / n_seg
            cy = sum(p[1] for p in rings[0]) / n_seg
            cz = sum(p[2] for p in rings[0]) / n_seg
            cv = self.bm.verts.new(t2b(cx, cy, cz))
            c0 = ring_rgbas[0] if isinstance(ring_rgbas, list) else ring_rgbas
            cv[self.vcol_layer] = (
                vert_rgba_fn(Vector((cx, cy, cz)), 0, 0) if vert_rgba_fn is not None else c0
            )
            r0 = bm_rings[0]
            for i in range(n_seg):
                ni = (i + 1) % n_seg
                try:
                    f = self.bm.faces.new((cv, r0[ni], r0[i]))
                    f.smooth = True
                except ValueError:
                    pass

        if cap_end and len(rings[-1]) >= 3:
            cx = sum(p[0] for p in rings[-1]) / n_seg
            cy = sum(p[1] for p in rings[-1]) / n_seg
            cz = sum(p[2] for p in rings[-1]) / n_seg
            cv = self.bm.verts.new(t2b(cx, cy, cz))
            c1 = ring_rgbas[-1] if isinstance(ring_rgbas, list) else ring_rgbas
            cv[self.vcol_layer] = (
                vert_rgba_fn(Vector((cx, cy, cz)), len(rings) - 1, 0)
                if vert_rgba_fn is not None
                else c1
            )
            rn = bm_rings[-1]
            for i in range(n_seg):
                ni = (i + 1) % n_seg
                try:
                    f = self.bm.faces.new((cv, rn[i], rn[ni]))
                    f.smooth = True
                except ValueError:
                    pass

    def add_rounded_box(
        self,
        center: tuple[float, float, float],
        size: tuple[float, float, float],
        bevel_offset: float,
        bevel_segments: int,
        hex_color: int,
        rot_euler_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
        alpha: float = 1.0,
    ) -> None:
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        for v in tmp.verts:
            v.co.x *= size[0]
            v.co.y *= size[1]
            v.co.z *= size[2]
        if bevel_offset > 1e-5:
            bmesh.ops.bevel(
                tmp,
                geom=list(tmp.edges),
                offset=bevel_offset,
                segments=max(1, bevel_segments),
                profile=0.5,
                affect="EDGES",
            )
        self._add_mapped_bmesh(tmp, center, rot_euler_xyz, hex_to_linear_rgba(hex_color, alpha=alpha))
        tmp.free()

    def add_capsule_tube(
        self,
        path_pts: list[tuple[float, float, float]],
        radii: list[float] | float,
        minor_segs: int,
        hex_color: int | list[int],
        closed: bool = False,
        cap_ends: bool = True,
        scale_xy: tuple[float, float] = (1.0, 1.0),
        alpha: float = 1.0,
    ) -> None:
        """Sweeps a smooth circular/elliptical profile along an arbitrary 3D curve in Three.js space."""
        pts = [Vector(p) for p in path_pts]
        n = len(pts)
        if n < 2:
            return

        rings: list[list[tuple[float, float, float]]] = []
        rgbas: list[tuple[float, float, float, float]] = []

        # Parallel-transport frame so tube never twists abruptly
        if closed:
            t0 = (pts[1] - pts[-1]).normalized()
        else:
            t0 = (pts[1] - pts[0]).normalized()
        up_ref = Vector((0.0, 1.0, 0.0)) if abs(t0.y) < 0.92 else Vector((1.0, 0.0, 0.0))
        normal = t0.cross(up_ref).normalized()
        prev_t = t0

        for idx in range(n):
            if closed:
                tan = (pts[(idx + 1) % n] - pts[(idx - 1) % n]).normalized()
            elif idx == 0:
                tan = (pts[1] - pts[0]).normalized()
            elif idx == n - 1:
                tan = (pts[-1] - pts[-2]).normalized()
            else:
                tan = (pts[idx + 1] - pts[idx - 1]).normalized()

            rot_axis = prev_t.cross(tan)
            if rot_axis.length > 1e-6:
                ang = math.atan2(rot_axis.length, max(-1.0, min(1.0, prev_t.dot(tan))))
                normal = Quaternion(rot_axis.normalized(), ang) @ normal
            normal = (normal - tan * normal.dot(tan)).normalized()
            binorm = tan.cross(normal).normalized()
            prev_t = tan

            r_val = radii[min(idx, len(radii) - 1)] if isinstance(radii, list) else radii
            c_val = hex_color[min(idx, len(hex_color) - 1)] if isinstance(hex_color, list) else hex_color
            rgbas.append(hex_to_linear_rgba(c_val, alpha=alpha))

            ring: list[tuple[float, float, float]] = []
            for j in range(minor_segs):
                phi = (j / minor_segs) * math.tau
                cp, sp = math.cos(phi), math.sin(phi)
                off = normal * (cp * r_val * scale_xy[0]) + binorm * (sp * r_val * scale_xy[1])
                wp = pts[idx] + off
                ring.append((wp.x, wp.y, wp.z))
            rings.append(ring)

        if closed:
            bm_rings = []
            for r_idx, ring in enumerate(rings):
                row = []
                for x, y, z in ring:
                    nv = self.bm.verts.new(t2b(x, y, z))
                    nv[self.vcol_layer] = rgbas[r_idx]
                    row.append(nv)
                bm_rings.append(row)
            for r_idx in range(n):
                r0 = bm_rings[r_idx]
                r1 = bm_rings[(r_idx + 1) % n]
                for j in range(minor_segs):
                    nj = (j + 1) % minor_segs
                    try:
                        f = self.bm.faces.new((r0[j], r0[nj], r1[nj], r1[j]))
                        f.smooth = True
                    except ValueError:
                        pass
        else:
            self.add_loft(rings, rgbas, cap_start=cap_ends, cap_end=cap_ends)

    def add_spherical_disc_patch(
        self,
        sphere_center: tuple[float, float, float],
        sphere_radii: tuple[float, float, float],
        sphere_rot_xyz: tuple[float, float, float],
        dir_local: tuple[float, float, float],
        angular_radius: float,
        radial_offset: float,
        rings_count: int,
        segs: int,
        hex_color: int,
    ) -> None:
        """
        Projects a smooth circular multi-ring dome cap onto the exact surface of a rotated ellipsoid.
        Used for flush corneal eye catchlights & flush WeChat speech-bubble decals (zero floating!).
        """
        rot_m = Euler(sphere_rot_xyz, "XYZ").to_matrix()
        sc = Vector(sphere_center)
        n_dir = Vector(dir_local).normalized()
        up_ref = Vector((0.0, 1.0, 0.0)) if abs(n_dir.y) < 0.92 else Vector((1.0, 0.0, 0.0))
        u_ax = up_ref.cross(n_dir).normalized()
        v_ax = n_dir.cross(u_ax).normalized()

        rgba = hex_to_linear_rgba(hex_color)
        center_unit = n_dir
        cp_local = Vector((
            center_unit.x * (sphere_radii[0] + radial_offset),
            center_unit.y * (sphere_radii[1] + radial_offset),
            center_unit.z * (sphere_radii[2] + radial_offset),
        ))
        cp_world = rot_m @ cp_local + sc
        center_vert = self.bm.verts.new(t2b(cp_world.x, cp_world.y, cp_world.z))
        center_vert[self.vcol_layer] = rgba

        bm_rings: list[list[bmesh.types.BMVert]] = []
        for r_i in range(1, rings_count + 1):
            ang = angular_radius * (r_i / rings_count)
            ca, sa = math.cos(ang), math.sin(ang)
            # Subtle dome taper at outer edge so patch seats cleanly into host surface
            edge_h = radial_offset * (1.0 - 0.55 * ((r_i / rings_count) ** 2))
            ring_v = []
            for j in range(segs):
                phi = (j / segs) * math.tau
                d_unit = (n_dir * ca + (u_ax * math.cos(phi) + v_ax * math.sin(phi)) * sa).normalized()
                p_loc = Vector((
                    d_unit.x * (sphere_radii[0] + edge_h),
                    d_unit.y * (sphere_radii[1] + edge_h),
                    d_unit.z * (sphere_radii[2] + edge_h),
                ))
                pw = rot_m @ p_loc + sc
                nv = self.bm.verts.new(t2b(pw.x, pw.y, pw.z))
                nv[self.vcol_layer] = rgba
                ring_v.append(nv)
            bm_rings.append(ring_v)

        for j in range(segs):
            nj = (j + 1) % segs
            try:
                f = self.bm.faces.new((center_vert, bm_rings[0][j], bm_rings[0][nj]))
                f.smooth = True
            except ValueError:
                pass

        for r_i in range(len(bm_rings) - 1):
            r0 = bm_rings[r_i]
            r1 = bm_rings[r_i + 1]
            for j in range(segs):
                nj = (j + 1) % segs
                try:
                    f = self.bm.faces.new((r0[j], r1[j], r1[nj], r0[nj]))
                    f.smooth = True
                except ValueError:
                    pass

    def to_remeshed_smooth_object(
        self,
        name: str,
        voxel_size: float,
        smooth_factor: float,
        smooth_iters: int,
        pivot_three: tuple[float, float, float],
        material: bpy.types.Material | None = None,
        parent: bpy.types.Object | None = None,
        sculpt_fn: Callable[[Vector], Vector] | None = None,
        post_smooth_iters: int = 0,
    ) -> bpy.types.Object:
        """
        Fuses exact Euclidean solid BMesh volumes via Voxel Remesh into one watertight uniform-quad
        plush shell (preserving 100% true radii with zero Metaball chicken-bone shrinkage!), relaxes
        surface normals, applies analytical micro-sculpting, and shifts relative to `pivot_three`.
        """
        bmesh.ops.recalc_face_normals(self.bm, faces=list(self.bm.faces))
        mesh = bpy.data.meshes.new(name + "_mesh")
        self.bm.to_mesh(mesh)
        self.bm.free()

        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        bpy.context.view_layer.objects.active = obj

        rem = obj.modifiers.new("VoxelRemesh", "REMESH")
        rem.mode = "VOXEL"
        rem.voxel_size = voxel_size
        rem.use_smooth_shade = True
        bpy.ops.object.modifier_apply(modifier=rem.name)

        if smooth_iters > 0:
            sm = obj.modifiers.new("RelaxSmooth", "SMOOTH")
            sm.factor = smooth_factor
            sm.iterations = smooth_iters
            bpy.ops.object.modifier_apply(modifier=sm.name)

        if sculpt_fn is not None:
            for v in obj.data.vertices:
                pt = b2t_vec(v.co)
                pt_new = sculpt_fn(pt)
                v.co = t2b(pt_new.x, pt_new.y, pt_new.z)
            obj.data.update()

        if post_smooth_iters > 0:
            sm2 = obj.modifiers.new("PostSculptSmooth", "SMOOTH")
            sm2.factor = 0.45
            sm2.iterations = post_smooth_iters
            bpy.ops.object.modifier_apply(modifier=sm2.name)

        pivot_bl = t2b(*pivot_three)
        for v in obj.data.vertices:
            v.co -= pivot_bl
        set_mesh_smooth(obj.data)

        col_attr = obj.data.color_attributes.new(name="Col", type="BYTE_COLOR", domain="POINT")
        for i in range(len(obj.data.vertices)):
            col_attr.data[i].color = (1.0, 1.0, 1.0, 1.0)
        obj.data.color_attributes.active_color_index = 0
        obj.data.color_attributes.render_color_index = 0

        if material is not None:
            obj.data.materials.append(material)

        if parent is not None:
            parent_world_bl = parent.matrix_world.translation.copy()
            obj.parent = parent
            obj.location = pivot_bl - parent_world_bl
        else:
            obj.location = pivot_bl

        bpy.context.view_layer.update()
        return obj

    def to_object(
        self,
        name: str,
        pivot_three: tuple[float, float, float] = (0.0, 0.0, 0.0),
        material: bpy.types.Material | None = None,
        parent: bpy.types.Object | None = None,
        subsurf_levels: int = 0,
    ) -> bpy.types.Object:
        bmesh.ops.recalc_face_normals(self.bm, faces=list(self.bm.faces))

        pivot_bl = t2b(*pivot_three)
        for v in self.bm.verts:
            v.co -= pivot_bl

        mesh = bpy.data.meshes.new(name + "_mesh")
        self.bm.to_mesh(mesh)
        self.bm.free()

        set_mesh_smooth(mesh)

        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        if material is not None:
            obj.data.materials.append(material)

        if subsurf_levels > 0:
            bpy.context.view_layer.objects.active = obj
            sub = obj.modifiers.new("Subsurf", "SUBSURF")
            sub.subdivision_type = "CATMULL_CLARK"
            sub.levels = subsurf_levels
            sub.render_levels = subsurf_levels
            bpy.ops.object.modifier_apply(modifier=sub.name)
            set_mesh_smooth(obj.data)

        # Convert VColTmp into compact POINT-domain BYTE_COLOR "Col" so glTF shares 100% of smooth vertices!
        final_mesh = obj.data
        tmp_attr = final_mesh.color_attributes.get("VColTmp")
        rgba_cache: list[tuple[float, float, float, float]] = []
        if tmp_attr is not None and tmp_attr.domain == "POINT":
            for i in range(len(final_mesh.vertices)):
                c = tmp_attr.data[i].color
                rgba_cache.append((c[0], c[1], c[2], c[3]))
            final_mesh.color_attributes.remove(tmp_attr)
        else:
            rgba_cache = [(1.0, 1.0, 1.0, 1.0)] * len(final_mesh.vertices)

        col_attr = final_mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="POINT")
        for i, rgba in enumerate(rgba_cache):
            col_attr.data[i].color = rgba
        final_mesh.color_attributes.active_color_index = 0
        final_mesh.color_attributes.render_color_index = 0

        if parent is not None:
            parent_world_bl = parent.matrix_world.translation.copy()
            obj.parent = parent
            obj.location = pivot_bl - parent_world_bl
        else:
            obj.location = pivot_bl

        bpy.context.view_layer.update()
        return obj


# ---------------------------------------------------------------------------
# Smooth-Normal Hemisphere Vertex AO + Laplacian Airbrush Color Baker
# ---------------------------------------------------------------------------

def fibonacci_hemisphere_dirs(samples: int = 32) -> list[Vector]:
    dirs: list[Vector] = []
    golden_angle = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(samples):
        z = (i + 0.5) / samples
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = golden_angle * i
        d = Vector((math.cos(theta) * r, math.sin(theta) * r, z * 0.85 + 0.15)).normalized()
        dirs.append(d)
    return dirs


def build_world_bvh(objects: Sequence[bpy.types.Object]) -> BVHTree | None:
    bpy.context.view_layer.update()
    all_verts: list[Vector] = []
    all_tris: list[tuple[int, int, int]] = []
    for obj in objects:
        if obj.type != "MESH":
            continue
        mw = obj.matrix_world
        mesh = obj.data
        mesh.calc_loop_triangles()
        base_idx = len(all_verts)
        for v in mesh.vertices:
            all_verts.append(mw @ v.co)
        for tri in mesh.loop_triangles:
            all_tris.append((
                base_idx + tri.vertices[0],
                base_idx + tri.vertices[1],
                base_idx + tri.vertices[2],
            ))
    if not all_tris:
        return None
    return BVHTree.FromPolygons(all_verts, all_tris)


def paint_and_bake_smooth_point_ao(
    targets: list[tuple[bpy.types.Object, Callable[[Vector, Vector], tuple[float, float, float, float]] | None, int]],
    occluder_objects: Sequence[bpy.types.Object],
    min_ao: float = 0.78,
    max_dist: float = 0.45,
    ground_z: float | None = 0.0,
    ao_strength: float = 0.58,
) -> tuple[float, float]:
    """
    Evaluates analytical linear RGBA (if `color_fn` is provided, else keeps existing vertex `Col`),
    multiplies by smooth vertex-normal multi-ray Hemisphere AO clamped strictly to `[min_ao, 1.0]`,
    and applies `airbrush_passes` of Laplacian vertex-color smoothing for silky blind-box gradients!
    """
    bvh = build_world_bvh(occluder_objects)
    hemi_dirs = fibonacci_hemisphere_dirs(32)

    observed_min = 1.0
    observed_max = 0.0

    for obj, color_fn, airbrush_passes in targets:
        if obj.type != "MESH":
            continue
        mesh = obj.data
        n_verts = len(mesh.vertices)
        if n_verts == 0:
            continue

        col_attr = mesh.color_attributes.get("Col")
        if col_attr is None:
            col_attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="POINT")
        mesh.color_attributes.active_color_index = 0
        mesh.color_attributes.render_color_index = 0

        mw = obj.matrix_world
        n_mat = mw.to_3x3().inverted_safe().transposed()

        buf: list[list[float]] = []
        for idx, v in enumerate(mesh.vertices):
            wp_bl = mw @ v.co
            wn_bl = (n_mat @ v.normal).normalized()
            if wn_bl.length < 1e-6:
                wn_bl = Vector((0.0, 0.0, 1.0))

            if color_fn is not None:
                p_three = b2t_vec(wp_bl)
                n_three = b2t_vec(wn_bl).normalized()
                rl, gl, bl, al = color_fn(p_three, n_three)
            else:
                c = col_attr.data[idx].color
                rl, gl, bl, al = c[0], c[1], c[2], c[3]

            ao = 1.0
            if bvh is not None:
                origin = wp_bl + wn_bl * 0.0065
                hits = 0.0
                weight_sum = 0.0
                for d in hemi_dirs:
                    ndotl = wn_bl.dot(d)
                    if ndotl <= 0.02:
                        continue
                    weight_sum += ndotl
                    hit_loc, _, _, hit_dist = bvh.ray_cast(origin, d, max_dist)
                    if hit_loc is not None and hit_dist is not None:
                        atten = 1.0 - min(1.0, hit_dist / max_dist)
                        hits += ndotl * (0.40 + 0.60 * atten)

                ground_occ = 0.0
                if ground_z is not None:
                    dz = max(0.0, wp_bl.z - ground_z)
                    down_factor = max(0.0, -wn_bl.z)
                    if dz < 0.28:
                        ground_occ = (1.0 - dz / 0.28) * (0.08 + 0.14 * down_factor)

                raw_occ = (hits / max(1e-4, weight_sum)) if weight_sum > 0 else 0.10
                ao = 1.0 - raw_occ * ao_strength - ground_occ
                sky_lift = 0.97 + 0.03 * max(0.0, wn_bl.z)
                ao = max(min_ao, min(1.0, ao * sky_lift))

            observed_min = min(observed_min, ao)
            observed_max = max(observed_max, ao)
            buf.append([
                max(0.0, min(1.0, rl * ao)),
                max(0.0, min(1.0, gl * ao)),
                max(0.0, min(1.0, bl * ao)),
                max(0.0, min(1.0, al)),
            ])

        if airbrush_passes > 0 and len(mesh.edges) > 0:
            adj: list[list[int]] = [[] for _ in range(n_verts)]
            for e in mesh.edges:
                v0, v1 = e.vertices[0], e.vertices[1]
                adj[v0].append(v1)
                adj[v1].append(v0)

            for _ in range(airbrush_passes):
                nxt: list[list[float]] = []
                for idx in range(n_verts):
                    nbrs = adj[idx]
                    if not nbrs:
                        nxt.append(buf[idx])
                        continue
                    inv_n = 1.0 / len(nbrs)
                    mr = sum(buf[u][0] for u in nbrs) * inv_n
                    mg = sum(buf[u][1] for u in nbrs) * inv_n
                    mb = sum(buf[u][2] for u in nbrs) * inv_n
                    c0 = buf[idx]
                    nxt.append([
                        c0[0] * 0.54 + mr * 0.46,
                        c0[1] * 0.54 + mg * 0.46,
                        c0[2] * 0.54 + mb * 0.46,
                        c0[3],
                    ])
                buf = nxt

        for idx, rgba in enumerate(buf):
            col_attr.data[idx].color = (rgba[0], rgba[1], rgba[2], rgba[3])

    if observed_max < observed_min:
        return (1.0, 1.0)
    return (observed_min, observed_max)


def count_scene_triangles(objects: Iterable[bpy.types.Object]) -> int:
    total = 0
    for obj in objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            total += len(obj.data.loop_triangles)
    return total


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


# ---------------------------------------------------------------------------
# 1. BLIND-BOX / POP MART GRADE WESTIE SHARED BASE (`assets/models/westie-base.glb`)
#    Silky-smooth Metaball + Voxel Remesh + Subsurf plush puppy figurine:
#    - Chrysanthemum round head (~1.32x torso width), chubby cheek muffs, short muzzle
#    - Glossy obsidian eyes (`roughness ~0.08`) in recessed sockets + dual milk-white catchlights
#    - Moist rounded-triangle coal button nose + sweet curved smile groove & tiny rose tongue tip
#    - Thick rounded upright ears with soft blunt tips & airbrushed blush-pink concave inner dish
#    - Pear-shaped chubby torso, fluffy chest bib, skirt hem, 4 stubby marshmallow paws w/ 3 toes, carrot tail
# ---------------------------------------------------------------------------

def build_westie_base_glb() -> tuple[dict[str, float | int], dict[str, BVHTree]]:
    clear_scene()
    fur_mat = make_vertex_color_material("WestieFurMat", roughness=0.82, metallic=0.0)
    gloss_mat = make_vertex_color_material("WestieGlossMat", roughness=0.10, metallic=0.04)

    C_MILK = hex_to_linear_rgb(0xF7F4EC)      # Warm milk-white crown / cheeks / chest bib
    C_CREAM = hex_to_linear_rgb(0xF0EBE0)     # Soft cream transitions
    C_OAT_AO = hex_to_linear_rgb(0xD2CBC0)    # Soft oat-beige underside / socket / cleft shading
    C_EAR_PINK = hex_to_linear_rgb(0xE49F95)  # Tender pastel coral-pink inner ear hollow (clearly readable!)
    C_EAR_DEEP = hex_to_linear_rgb(0xD6897E)  # Deeper inner ear base blush
    C_TONGUE = hex_to_linear_rgb(0xEB949C)    # Tiny cute rose-pink lower-lip/tongue blep

    root = bpy.data.objects.new("westie_root", None)
    bpy.context.collection.objects.link(root)

    # === A. CHUBBY TOY-TERRIER BODY + FLUFFY CHEST BIB + SKIRT + 4 THICK STUBBY LEGS ===
    leg_specs = [
        (-0.094, 0.122, True),
        (0.094, 0.122, True),
        (-0.098, -0.124, False),
        (0.098, -0.124, False),
    ]

    body_raw = SmoothToyBuilder()
    WHITE_RGBA = (1.0, 1.0, 1.0, 1.0)

    # 1. Exact Euclidean pear-barrel chubby puppy torso loft (zero Metaball shrinkage!)
    torso_profiles = [
        # (z, width_x, height_y, center_y)
        (-0.220, 0.184, 0.165, 0.232),
        (-0.160, 0.284, 0.232, 0.228),
        (-0.055, 0.312, 0.258, 0.226),
        (0.065, 0.308, 0.258, 0.238),
        (0.155, 0.276, 0.236, 0.252),
        (0.215, 0.190, 0.175, 0.258),
    ]
    t_rings: list[list[tuple[float, float, float]]] = []
    n_tseg = 28
    for zc, wx, hy, yc in torso_profiles:
        ring = []
        for i in range(n_tseg):
            a = (i / n_tseg) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            # Gentle lower Westie skirt flare along flanks
            skirt = 1.06 if sa < -0.10 else 1.0
            ring.append((ca * (wx * 0.5) * skirt, yc + sa * (hy * 0.5), zc))
        t_rings.append(ring)
    body_raw.add_loft(t_rings, WHITE_RGBA, cap_start=True, cap_end=True)

    # 2. Thick solid plush neck column rising cleanly into the mochi head (no lollipop stick!)
    neck_rings = []
    for ny, nrx, nrz, nz in [
        (0.265, 0.144, 0.138, 0.118),
        (0.345, 0.136, 0.132, 0.134),
        (0.430, 0.126, 0.124, 0.146),
    ]:
        ring = [(math.cos(i / 24 * math.tau) * nrx, ny, nz + math.sin(i / 24 * math.tau) * nrz) for i in range(24)]
        neck_rings.append(ring)
    body_raw.add_loft(neck_rings, WHITE_RGBA, cap_start=True, cap_end=True)

    # 3. Proud pillowy 3-petal Westie chest fur ruff & soft lower skirt fur puffs (tactile plush layering!)
    body_raw.add_uv_ellipsoid((0.0, 0.246, 0.194), (0.088, 0.094, 0.064), 18, 12, 0xFFFFFF)
    for side in (-1.0, 1.0):
        body_raw.add_uv_ellipsoid(
            (side * 0.074, 0.256, 0.178),
            (0.068, 0.080, 0.054),
            16,
            12,
            0xFFFFFF,
            rot_euler_xyz=(0.15, side * 0.24, -side * 0.18),
        )
        for sz in (-0.095, 0.0, 0.088):
            body_raw.add_uv_ellipsoid((side * 0.132, 0.145, sz), (0.036, 0.052, 0.060), 14, 10, 0xFFFFFF)

    # 4. Four thick, stubby, solid plush cylindrical legs + plump marshmallow paws (diameter ~0.115!)
    for lx, lz, is_front in leg_specs:
        leg_rings = []
        leg_stations = [
            (-0.005, 0.058, 0.066, lz + 0.016),
            (0.028, 0.061, 0.070, lz + 0.018),
            (0.072, 0.053, 0.055, lz + 0.005),
            (0.135, 0.058, 0.060, lz - (0.002 if is_front else 0.006)),
            (0.220, 0.068, 0.070, lz - (0.005 if is_front else 0.010)),
        ]
        for ly, lrx, lrz, z_off in leg_stations:
            ring = [
                (lx + math.cos(k / 20 * math.tau) * lrx, ly, z_off + math.sin(k / 20 * math.tau) * lrz)
                for k in range(20)
            ]
            leg_rings.append(ring)
        body_raw.add_loft(leg_rings, WHITE_RGBA, cap_start=True, cap_end=True)

    def sculpt_body_details(pt: Vector) -> Vector:
        x, y, z = pt.x, pt.y, pt.z
        # 1. Grounded flat paw soles at y = 0.000
        if y < 0.014:
            y = max(0.0, (y - 0.004) * 1.12) if y > 0.004 else 0.0

        # 2. 3 plump marshmallow toes (2 crisp rounded toe cleft grooves) on front of all 4 paws!
        if 0.001 < y < 0.058:
            for lx, lz, _ in leg_specs:
                paw_front_z = lz + 0.082
                dz = z - paw_front_z
                if -0.036 < dz < 0.026 and abs(x - lx) < 0.056:
                    h_mask = math.sin(smoothstep(0.000, 0.056, y) * math.pi) ** 0.8
                    z_mask = math.exp(-((dz / 0.022) ** 2))
                    for cleft_dx in (-0.019, 0.019):
                        dx = (x - lx) - cleft_dx
                        groove = math.exp(-((dx / 0.0072) ** 2)) * h_mask * z_mask
                        z -= 0.0145 * groove
                        y -= 0.0045 * groove
        return Vector((x, y, z))

    body_obj = body_raw.to_remeshed_smooth_object(
        name="body",
        voxel_size=0.0176,
        smooth_factor=0.48,
        smooth_iters=4,
        pivot_three=(0.0, 0.0, 0.0),
        material=fur_mat,
        parent=root,
        sculpt_fn=sculpt_body_details,
        post_smooth_iters=1,
    )
    body_piv_bl = t2b(0.0, 0.0, 0.0)
    for v in body_obj.data.vertices:
        pt = b2t_vec(v.co + body_piv_bl)
        if pt.y < 0.003:
            pt.y = 0.0
            v.co = t2b(pt.x, pt.y, pt.z) - body_piv_bl
    body_obj.data.update()

    # === B. TAIL NODE (Plump Upright Carrot Tail with Smooth Hemispherical Tip) ===
    tail_pivot = (0.0, 0.30, -0.20)
    tail_sb = SmoothToyBuilder()
    tail_rings: list[list[tuple[float, float, float]]] = []
    tail_rgbas: list[tuple[float, float, float, float]] = []
    n_tail_seg = 16
    tail_stations = [
        (0.285, -0.194, 0.048, 0.0),
        (0.315, -0.206, 0.055, 0.15),
        (0.358, -0.220, 0.050, 0.45),
        (0.405, -0.235, 0.043, 0.72),
        (0.450, -0.247, 0.035, 0.90),
        (0.488, -0.256, 0.025, 0.98),
        (0.514, -0.261, 0.015, 1.0),
        (0.528, -0.263, 0.006, 1.0),
    ]
    for ty, tz, tr, milk_t in tail_stations:
        ring = []
        for k in range(n_tail_seg):
            a = (k / n_tail_seg) * math.tau
            fluff = 1.0 + 0.025 * math.cos(a * 5.0)
            ring.append((math.cos(a) * tr * fluff, ty, tz + math.sin(a) * tr * fluff))
        tail_rings.append(ring)
        c_rgb = lerp_linear_rgb(C_OAT_AO, C_MILK, 0.45 + 0.55 * milk_t)
        tail_rgbas.append((c_rgb[0], c_rgb[1], c_rgb[2], 1.0))
    tail_sb.add_loft(tail_rings, tail_rgbas, cap_start=True, cap_end=True)
    tail_obj = tail_sb.to_object("tail", pivot_three=tail_pivot, material=fur_mat, parent=body_obj)

    # === C. UNIFIED CHRYSANTHEMUM MOCHI ROUND HEAD (`head`, width ~0.436 = 1.31x torso width!) ===
    # One continuous plump spherical-pear puffball (zero pinched skull, zero sideways hammerhead bulges!)
    head_pivot = (0.0, 0.385, 0.14)
    head_raw = SmoothToyBuilder()

    def deform_chrysanthemum_mochi(p: Vector) -> Vector:
        # p is already scaled by base radii (0.200, 0.168, 0.160)
        ny = p.y / 0.168  # -1 bottom -> +1 crown
        nz = p.z / 0.160  # -1 back -> +1 front
        # Smooth pear-mochi cheek fullness: wide rounded forehead + extra-plump lower puppy cheeks!
        cheek_swell = 1.0 + 0.105 * math.exp(-(((ny + 0.22) / 0.48) ** 2)) * (1.0 - 0.22 * (nz * nz))
        # Subtle soft fluffy crown tuft & perimeter fur waves
        ang = math.atan2(ny, p.x / 0.200)
        rim = math.sqrt(min(1.0, (p.x / 0.200) ** 2 + ny * ny))
        fur_wave = 1.0 + 0.018 * math.cos(ang * 10.0) * (rim ** 2) * (1.0 - max(0.0, nz) * 0.75)
        px = p.x * cheek_swell * fur_wave
        py = p.y * (1.02 if ny > 0 else 0.96) * fur_wave
        # Slightly flatter expressive plush face front so eyes & short muzzle sit harmoniously
        pz = p.z * (0.95 if nz > 0.3 else 1.0)
        return Vector((px, py, pz))

    head_raw.add_uv_ellipsoid(
        center=(0.0, 0.506, 0.154),
        radii=(0.200, 0.168, 0.160),
        u_segs=36,
        v_segs=26,
        hex_color=0xFFFFFF,
        deform_fn=deform_chrysanthemum_mochi,
    )
    # Soft crown crest fur puff & gentle plush cheek-ruff pillows (subtle Westie fur layering, 100% round!)
    head_raw.add_uv_ellipsoid((0.0, 0.658, 0.160), (0.075, 0.028, 0.062), 18, 12, 0xFFFFFF)
    for side in (-1.0, 1.0):
        head_raw.add_uv_ellipsoid(
            (side * 0.164, 0.456, 0.178),
            (0.056, 0.044, 0.052),
            16,
            10,
            0xFFFFFF,
            rot_euler_xyz=(0.08, side * 0.22, -side * 0.28),
        )
        head_raw.add_uv_ellipsoid(
            (side * 0.148, 0.426, 0.194),
            (0.050, 0.038, 0.048),
            16,
            10,
            0xFFFFFF,
            rot_euler_xyz=(0.12, side * 0.26, -side * 0.36),
        )
    # Short, chubby, wide puppy muzzle + plump dual "ω" whisker pads + soft chin beard
    head_raw.add_uv_ellipsoid((0.0, 0.452, 0.270), (0.094, 0.066, 0.066), 24, 16, 0xFFFFFF)
    for side in (-1.0, 1.0):
        head_raw.add_uv_ellipsoid((side * 0.036, 0.444, 0.304), (0.048, 0.039, 0.036), 18, 12, 0xFFFFFF)
    head_raw.add_uv_ellipsoid((0.0, 0.408, 0.276), (0.068, 0.040, 0.044), 18, 12, 0xFFFFFF)

    def sculpt_head_expression(pt: Vector) -> Vector:
        x, y, z = pt.x, pt.y, pt.z

        # 1. Gentle recessed eye sockets cradling the glossy obsidian eyeballs at (±0.072, 0.500, 0.298)
        if z > 0.24:
            for side in (-1.0, 1.0):
                ex = side * 0.072
                ey = 0.500
                dx = (x - ex) / 0.035
                dy = (y - ey) / 0.033
                d2 = dx * dx + dy * dy
                if d2 < 3.0:
                    z -= 0.015 * math.exp(-d2)

                # Soft expressive fluffy Westie brow arch just above each eye!
                bdx = (x - side * 0.070) / 0.052
                bdy = (y - (0.535 - 0.035 * abs(x - side * 0.05))) / 0.018
                bd2 = bdx * bdx + bdy * bdy
                if bd2 < 2.6:
                    brow = math.exp(-bd2)
                    z += 0.008 * brow
                    y += 0.002 * brow

        # 2. Sweet upward-curving smile groove + tiny cute rose-pink lower-lip/tongue blep cushion!
        if z > 0.28 and 0.395 < y < 0.450 and abs(x) < 0.065:
            smile_y = 0.420 + 2.0 * (x * x)
            dy_s = (y - smile_y) / 0.0075
            dx_s = x / 0.044
            if dx_s * dx_s < 1.35:
                smile_mask = math.exp(-(dy_s * dy_s)) * math.exp(-((dx_s * dx_s) ** 2))
                z -= 0.007 * smile_mask
            tdx = x / 0.016
            tdy = (y - 0.412) / 0.0095
            td2 = tdx * tdx + tdy * tdy
            if td2 < 2.2:
                z += 0.0065 * math.exp(-td2)

        return Vector((x, y, z))

    head_obj = head_raw.to_remeshed_smooth_object(
        name="head",
        voxel_size=0.0148,
        smooth_factor=0.46,
        smooth_iters=4,
        pivot_three=head_pivot,
        material=fur_mat,
        parent=body_obj,
        sculpt_fn=sculpt_head_expression,
        post_smooth_iters=1,
    )

    # === D. HEAD_GLOSS (Obsidian Bead Eyes + Dual Milk-White Catchlights + Moist Button Nose + Smile Line) ===
    gloss_sb = SmoothToyBuilder()

    # 1. Oversized Moist Rounded-Triangle Coal Button Nose
    def deform_button_nose(p: Vector) -> Vector:
        ny = p.y / 0.026
        taper_x = 1.04 + 0.24 * ny - 0.14 * (ny * ny)
        px = p.x * max(0.52, taper_x)
        py = p.y * (0.94 if ny > 0 else 1.06)
        pz = p.z * (1.05 - 0.08 * abs(ny))
        if pz > 0.005 and ny < 0.05:
            for side in (-1.0, 1.0):
                ndx = (px - side * 0.017) / 0.0095
                ndy = (py + 0.006) / 0.0085
                nd2 = ndx * ndx + ndy * ndy
                if nd2 < 2.2:
                    pz -= 0.0045 * math.exp(-nd2)
        return Vector((px, py, pz))

    def color_button_nose(pw: Vector) -> tuple[float, float, float, float]:
        nostril_dark = 0.0
        for side in (-1.0, 1.0):
            d = math.hypot((pw.x - side * 0.017) / 0.011, (pw.y - 0.459) / 0.010)
            if d < 1.3 and pw.z > 0.352:
                nostril_dark = max(nostril_dark, 1.0 - d / 1.3)
        base = hex_to_linear_rgb(0x18191D)
        deep = hex_to_linear_rgb(0x0B0C0E)
        c = lerp_linear_rgb(base, deep, nostril_dark * 0.7)
        return (c[0], c[1], c[2], 1.0)

    gloss_sb.add_uv_ellipsoid(
        center=(0.0, 0.466, 0.346),
        radii=(0.036, 0.026, 0.024),
        u_segs=20,
        v_segs=14,
        hex_color=0x17181B,
        rot_euler_xyz=(0.12, 0.0, 0.0),
        deform_fn=deform_button_nose,
        color_fn=color_button_nose,
    )

    # 2. Soulful Obsidian Bead Eyeballs framed inside wide fluffy cheeks + Dual Conforming Catchlights!
    for side in (-1.0, 1.0):
        eye_center = (side * 0.072, 0.500, 0.296)
        eye_radii = (0.026, 0.028, 0.022)
        eye_rot = (-0.05, side * 0.16, 0.0)

        def make_eye_color_fn(ey_c: float) -> Callable[[Vector], tuple[float, float, float, float]]:
            c_obs = hex_to_linear_rgb(0x0F1014)
            c_iris = hex_to_linear_rgb(0x231B17)

            def _fn(pw: Vector) -> tuple[float, float, float, float]:
                t_low = smoothstep(ey_c - 0.004, ey_c - 0.024, pw.y) * smoothstep(0.295, 0.314, pw.z)
                c = lerp_linear_rgb(c_obs, c_iris, t_low * 0.65)
                return (c[0], c[1], c[2], 1.0)

            return _fn

        gloss_sb.add_uv_ellipsoid(
            center=eye_center,
            radii=eye_radii,
            u_segs=20,
            v_segs=14,
            hex_color=0x101114,
            rot_euler_xyz=eye_rot,
            color_fn=make_eye_color_fn(eye_center[1]),
        )

        prim_dir_world = Vector((-0.26, 0.34, 0.90)).normalized()
        prim_dir_local = Euler(eye_rot, "XYZ").to_matrix().transposed() @ prim_dir_world
        gloss_sb.add_spherical_disc_patch(
            sphere_center=eye_center,
            sphere_radii=eye_radii,
            sphere_rot_xyz=eye_rot,
            dir_local=(prim_dir_local.x, prim_dir_local.y, prim_dir_local.z),
            angular_radius=0.285,
            radial_offset=0.0011,
            rings_count=2,
            segs=16,
            hex_color=0xFFFDF8,
        )

        sec_dir_world = Vector((0.26, -0.27, 0.925)).normalized()
        sec_dir_local = Euler(eye_rot, "XYZ").to_matrix().transposed() @ sec_dir_world
        gloss_sb.add_spherical_disc_patch(
            sphere_center=eye_center,
            sphere_radii=eye_radii,
            sphere_rot_xyz=eye_rot,
            dir_local=(sec_dir_local.x, sec_dir_local.y, sec_dir_local.z),
            angular_radius=0.145,
            radial_offset=0.0011,
            rings_count=2,
            segs=12,
            hex_color=0xFFFDF8,
        )

    # 3. Delicate Curved Smile Line + Tiny Philtrum Stem
    smile_pts: list[tuple[float, float, float]] = []
    smile_r: list[float] = []
    for k in range(15):
        u = (k / 14.0) * 2.0 - 1.0
        sx = u * 0.036
        sy = 0.421 + 2.05 * (sx * sx)
        sz = 0.334 - 1.35 * (sx * sx)
        smile_pts.append((sx, sy, sz))
        taper = 0.55 + 0.45 * math.cos(u * math.pi * 0.5)
        smile_r.append(0.0030 * taper)
    gloss_sb.add_capsule_tube(smile_pts, smile_r, minor_segs=8, hex_color=0x222024)

    philtrum_pts = [
        (0.0, 0.443, 0.344),
        (0.0, 0.432, 0.339),
        (0.0, 0.421, 0.334),
    ]
    gloss_sb.add_capsule_tube(philtrum_pts, 0.0026, minor_segs=8, hex_color=0x222024)

    head_gloss_obj = gloss_sb.to_object(
        "head_gloss",
        pivot_three=head_pivot,
        material=gloss_mat,
        parent=head_obj,
    )

    # === E. PLUSH UPRIGHT EARS (`ear_L` +X, `ear_R` -X) WITH ROUNDED TIPS & WARM BLUSH DISH ===
    ear_objs: list[bpy.types.Object] = []
    for ear_name, side in [("ear_L", 1.0), ("ear_R", -1.0)]:
        ear_pivot = (side * 0.118, 0.618, 0.150)
        out_tilt = -side * 0.23
        ear_rot = Euler((0.06, side * 0.12, out_tilt), "XYZ").to_matrix()
        ear_sb = SmoothToyBuilder()

        n_circ = 22
        n_height = 14
        ear_height = 0.154
        ear_rings: list[list[tuple[float, float, float]]] = []
        ear_dummy_rgbas: list[tuple[float, float, float, float]] = []

        for h_i in range(n_height):
            v = h_i / (n_height - 1)
            h_loc = -0.026 + v * (ear_height + 0.026)
            tip_envelope = math.sqrt(max(0.030, 1.0 - (max(0.0, (v - 0.15) / 0.85) ** 1.85)))
            wx = 0.060 * tip_envelope
            dz = 0.038 * (0.36 + 0.64 * tip_envelope)
            dish_env = math.sin(smoothstep(0.10, 0.90, v) * math.pi) ** 1.15

            ring: list[tuple[float, float, float]] = []
            for c_i in range(n_circ):
                theta = (c_i / n_circ) * math.tau
                ct, st = math.cos(theta), math.sin(theta)
                px = ct * wx
                if st >= 0.0:
                    pz = st * dz * 0.60
                    center_x_mask = math.exp(-((ct / 0.64) ** 2))
                    pz -= 0.025 * dish_env * center_x_mask * (st ** 0.8)
                else:
                    pz = st * dz * 1.15

                wp = ear_rot @ Vector((px, h_loc, pz)) + Vector(ear_pivot)
                ring.append((wp.x, wp.y, wp.z))
            ear_rings.append(ring)
            ear_dummy_rgbas.append((1.0, 1.0, 1.0, 1.0))

        ear_sb.add_loft(ear_rings, ear_dummy_rgbas, cap_start=True, cap_end=True)
        ear_obj = ear_sb.to_object(ear_name, pivot_three=ear_pivot, material=fur_mat, parent=head_obj)
        ear_objs.append(ear_obj)

    # === F. AIRBRUSHED COLOR LAYERING + MULTI-RAY SMOOTH VERTEX AO ([0.78 .. 1.00]) ===
    def color_body_fn(pt: Vector, nt: Vector) -> tuple[float, float, float, float]:
        top_warmth = smoothstep(-0.35, 0.55, nt.y)
        chest_bib = smoothstep(0.11, 0.22, pt.z) * smoothstep(0.15, 0.28, pt.y)
        belly_under = (1.0 - smoothstep(0.09, 0.19, pt.y)) * (1.0 - smoothstep(0.06, 0.15, abs(pt.x)))
        inner_leg = (1.0 - smoothstep(0.03, 0.085, abs(pt.x))) * (1.0 - smoothstep(0.02, 0.15, pt.y))

        toe_cleft = 0.0
        if 0.001 < pt.y < 0.054:
            for lx, lz, _ in leg_specs:
                if abs(pt.z - (lz + 0.080)) < 0.030 and abs(pt.x - lx) < 0.050:
                    for cdx in (-0.019, 0.019):
                        d = abs((pt.x - lx) - cdx)
                        if d < 0.010:
                            toe_cleft = max(toe_cleft, (1.0 - d / 0.010) * 0.88)

        milk_mix = max(0.0, min(1.0, 0.42 + 0.44 * top_warmth + 0.28 * chest_bib))
        base = lerp_linear_rgb(C_CREAM, C_MILK, milk_mix)
        oat_mix = max(0.0, min(0.75, belly_under * 0.52 + inner_leg * 0.42 + toe_cleft))
        c = lerp_linear_rgb(base, C_OAT_AO, oat_mix)
        return (c[0], c[1], c[2], 1.0)

    def color_head_fn(pt: Vector, nt: Vector) -> tuple[float, float, float, float]:
        td = math.hypot(pt.x / 0.016, (pt.y - 0.412) / 0.009)
        tongue_mask = (1.0 - smoothstep(0.55, 1.15, td)) * smoothstep(0.314, 0.326, pt.z)

        socket_shade = 0.0
        if pt.z > 0.27:
            for side in (-1.0, 1.0):
                d_eye = math.hypot((pt.x - side * 0.072) / 0.036, (pt.y - 0.502) / 0.034)
                if d_eye < 1.25:
                    socket_shade = max(socket_shade, (1.0 - d_eye / 1.25) * 0.52)

        chin_under = (1.0 - smoothstep(-0.65, 0.15, nt.y)) * (1.0 - smoothstep(0.39, 0.46, pt.y))
        milk_front = smoothstep(-0.2, 0.7, nt.y * 0.6 + nt.z * 0.5)
        base = lerp_linear_rgb(C_CREAM, C_MILK, 0.48 + 0.52 * milk_front)
        c = lerp_linear_rgb(base, C_OAT_AO, min(0.72, socket_shade + chin_under * 0.48))
        if tongue_mask > 0.001:
            c = lerp_linear_rgb(c, C_TONGUE, tongue_mask * 0.94)
        return (c[0], c[1], c[2], 1.0)

    def make_ear_color_fn(side: float) -> Callable[[Vector, Vector], tuple[float, float, float, float]]:
        ear_pivot = Vector((side * 0.118, 0.618, 0.150))
        inv_rot = Euler((0.06, side * 0.12, -side * 0.23), "XYZ").to_matrix().transposed()

        def _fn(pt: Vector, nt: Vector) -> tuple[float, float, float, float]:
            loc = inv_rot @ (pt - ear_pivot)
            n_loc = inv_rot @ nt
            v = (loc.y + 0.026) / (0.154 + 0.026)
            tip_env = math.sqrt(max(0.030, 1.0 - (max(0.0, (v - 0.15) / 0.85) ** 1.85)))
            wx = max(0.012, 0.060 * tip_env)
            nx_norm = abs(loc.x) / wx

            front_facing = smoothstep(0.02, 0.48, n_loc.z) * smoothstep(-0.006, 0.010, loc.z)
            inner_x = 1.0 - smoothstep(0.42, 0.80, nx_norm)
            inner_y = smoothstep(0.10, 0.25, v) * (1.0 - smoothstep(0.76, 0.92, v))
            pink_mask = front_facing * inner_x * inner_y

            fur_c = lerp_linear_rgb(C_CREAM, C_MILK, smoothstep(0.0, 0.55, v))
            pink_c = lerp_linear_rgb(C_EAR_DEEP, C_EAR_PINK, smoothstep(0.18, 0.68, v))
            c = lerp_linear_rgb(fur_c, pink_c, pink_mask * 0.96)
            return (c[0], c[1], c[2], 1.0)

        return _fn

    fur_objs = [body_obj, tail_obj, head_obj, ear_objs[0], ear_objs[1]]
    ao_min, ao_max = paint_and_bake_smooth_point_ao(
        targets=[
            (body_obj, color_body_fn, 2),
            (tail_obj, None, 2),
            (head_obj, color_head_fn, 3),
            (ear_objs[0], make_ear_color_fn(1.0), 2),
            (ear_objs[1], make_ear_color_fn(-1.0), 2),
        ],
        occluder_objects=fur_objs,
        min_ao=0.78,
        max_dist=0.42,
        ground_z=0.0,
        ao_strength=0.52,
    )

    # Measure head width vs torso width + capture exact world-space BVHTrees for zero-clip prop calibration!
    xs_body = [b2t_vec(body_obj.matrix_world @ v.co).x for v in body_obj.data.vertices]
    xs_head = [b2t_vec(head_obj.matrix_world @ v.co).x for v in head_obj.data.vertices]
    torso_width = max(xs_body) - min(xs_body)
    head_width = max(xs_head) - min(xs_head)

    def make_three_space_bvh(objs: Sequence[bpy.types.Object]) -> BVHTree:
        verts_t: list[Vector] = []
        tris_t: list[tuple[int, int, int]] = []
        for o in objs:
            mw = o.matrix_world
            o.data.calc_loop_triangles()
            b_idx = len(verts_t)
            for v in o.data.vertices:
                verts_t.append(b2t_vec(mw @ v.co))
            for tri in o.data.loop_triangles:
                tris_t.append((b_idx + tri.vertices[0], b_idx + tri.vertices[1], b_idx + tri.vertices[2]))
        return BVHTree.FromPolygons(verts_t, tris_t)

    surface_bvhs = {
        "body": make_three_space_bvh([body_obj]),
        "head": make_three_space_bvh([head_obj]),
    }

    all_westie_meshes = [body_obj, tail_obj, head_obj, head_gloss_obj, *ear_objs]
    tris = count_scene_triangles(all_westie_meshes)
    size_bytes = export_glb(OUT_DIR / "westie-base.glb")

    return (
        {
            "tris": tris,
            "bytes": size_bytes,
            "ao_min": round(ao_min, 3),
            "ao_max": round(ao_max, 3),
            "torso_width": round(torso_width, 3),
            "head_width": round(head_width, 3),
            "head_to_torso_ratio": round(head_width / max(1e-4, torso_width), 3),
        },
        surface_bvhs,
    )


def load_westie_base_bvhs(base_glb_path: Path | None = None) -> tuple[dict[str, float | int], dict[str, object]]:
    """
    Loads the baked Hunyuan3D-2.1 `assets/models/westie-base.glb` READ-ONLY (never modifying it!)
    and constructs exact Three.js-space (`+Y` up, `+Z` forward) BVHTrees, vertex cloud, and
    `head` anchor pivot for surgical V3 prop calibration.
    """
    glb_path = base_glb_path or (OUT_DIR / "westie-base.glb")
    if not glb_path.exists():
        raise FileNotFoundError(f"Missing baked westie-base.glb at {glb_path}")

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    bpy.context.view_layer.update()

    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    if not mesh_objs:
        raise RuntimeError(f"No mesh objects found in {glb_path}")

    verts_t: list[Vector] = []
    tris_t: list[tuple[int, int, int]] = []
    for o in mesh_objs:
        mw = o.matrix_world
        o.data.calc_loop_triangles()
        b_idx = len(verts_t)
        for v in o.data.vertices:
            verts_t.append(b2t_vec(mw @ v.co))
        for tri in o.data.loop_triangles:
            tris_t.append((b_idx + tri.vertices[0], b_idx + tri.vertices[1], b_idx + tri.vertices[2]))

    full_bvh = BVHTree.FromPolygons(verts_t, tris_t)

    head_obj = bpy.data.objects.get("head")
    if head_obj is not None:
        hp_v = b2t_vec(head_obj.matrix_world.translation)
        head_pivot = (round(hp_v.x, 5), round(hp_v.y, 5), round(hp_v.z, 5))
    else:
        head_pivot = (0.0, 0.450, 0.220)

    xs_torso = [v.x for v in verts_t if 0.14 <= v.y <= 0.30]
    xs_head = [v.x for v in verts_t if 0.46 <= v.y <= 0.64]
    torso_width = (max(xs_torso) - min(xs_torso)) if xs_torso else 0.50
    head_width = (max(xs_head) - min(xs_head)) if xs_head else 0.42
    size_bytes = glb_path.stat().st_size

    stats: dict[str, float | int] = {
        "tris": len(tris_t),
        "bytes": size_bytes,
        "torso_width": round(torso_width, 3),
        "head_width": round(head_width, 3),
        "head_to_torso_ratio": round(head_width / max(1e-4, torso_width), 3),
    }
    surface_data: dict[str, object] = {
        "body": full_bvh,
        "head": full_bvh,
        "head_pivot": head_pivot,
        "verts": verts_t,
    }
    return stats, surface_data


# ---------------------------------------------------------------------------
# 2. 10 BLIND-BOX V3 SIGNATURE PROPS (`assets/models/westie-props.glb`)
#    Silky-smooth Subsurf + Bevel + BVH surface-calibrated fit against baked `westie-base.glb`!
# ---------------------------------------------------------------------------

def build_westie_props_glb(surface_bvhs: dict[str, object]) -> dict[str, float | int]:
    clear_scene()
    prop_mat = make_vertex_color_material("WestiePropMat", roughness=0.40, metallic=0.05)
    metal_mat = make_vertex_color_material("WestieMetalMat", roughness=0.22, metallic=0.78)
    glass_mat = make_vertex_color_material("WestieGlassMat", roughness=0.10, metallic=0.08, alpha_blend=True)

    HEAD_PIVOT: tuple[float, float, float] = surface_bvhs.get("head_pivot", (0.0, 0.450, 0.220))  # type: ignore[assignment]
    BODY_PIVOT = (0.0, 0.0, 0.0)

    body_bvh: BVHTree = surface_bvhs["body"]  # type: ignore[assignment]
    head_bvh: BVHTree = surface_bvhs["head"]  # type: ignore[assignment]
    base_verts: list[Vector] = surface_bvhs.get("verts", [])  # type: ignore[assignment]

    def circular_smooth(vals: list[float], passes: int = 3) -> list[float]:
        out = list(vals)
        n = len(out)
        for _ in range(passes):
            out = [
                0.15 * out[(i - 2) % n]
                + 0.22 * out[(i - 1) % n]
                + 0.26 * out[i]
                + 0.22 * out[(i + 1) % n]
                + 0.15 * out[(i + 2) % n]
                for i in range(n)
            ]
        return out

    def sample_temple_x(side: float, y: float, z: float, clearance: float = 0.0035, fallback: float = 0.185) -> float:
        best_x = 0.0
        for dy in (-0.008, 0.0, 0.008):
            hit, _, _, _ = head_bvh.ray_cast(
                Vector((side * 0.48, y + dy, z)),
                Vector((-side, 0.0, 0.0)),
                0.48,
            )
            if hit is not None:
                best_x = max(best_x, abs(hit.x))
        if best_x < 0.05:
            best_x = fallback
        return side * (best_x + clearance)

    root = bpy.data.objects.new("westie_props_root", None)
    bpy.context.collection.objects.link(root)
    all_objs: list[bpy.types.Object] = []
    glass_objs: set[bpy.types.Object] = set()

    # -----------------------------------------------------------------------
    # 1. glasses: Smooth rounded thick black sheet-acetate frames
    #    curved to z01 face contour (yaw=0.28, rim_cz=0.398), resting snugly on
    #    nasal bridge (z=0.408) & BVH-contoured temples with crystal-clear lenses!
    # -----------------------------------------------------------------------
    sb_g = SmoothToyBuilder()
    sb_gm = SmoothToyBuilder()
    sb_gl = SmoothToyBuilder()

    for side in (-1.0, 1.0):
        rim_cx, rim_cy, rim_cz = (side * 0.075, 0.523, 0.399)
        rim_pts: list[tuple[float, float, float]] = []
        rot_rim = Euler((-0.02, side * 0.27, 0.0), "XYZ").to_matrix()
        for k in range(18):
            a = (k / 18) * math.tau
            rx = 0.052 * (1.0 + 0.04 * math.sin(a))
            ry = 0.045
            p = rot_rim @ Vector((math.cos(a) * rx, math.sin(a) * ry, 0.0)) + Vector((rim_cx, rim_cy, rim_cz))
            rim_pts.append((p.x, p.y, p.z))
        sb_g.add_capsule_tube(
            rim_pts,
            radii=0.0100,
            minor_segs=7,
            hex_color=0x15171B,
            closed=True,
            scale_xy=(1.05, 0.72),
        )

        # Cute outer endpiece acetate lug at 10-o'clock / 2-o'clock
        lug_p = rot_rim @ Vector((side * 0.056, 0.010, -0.002)) + Vector((rim_cx, rim_cy, rim_cz))
        sb_g.add_rounded_box(
            (lug_p.x, lug_p.y, lug_p.z),
            (0.019, 0.015, 0.014),
            bevel_offset=0.004,
            bevel_segments=1,
            hex_color=0x15171B,
            rot_euler_xyz=(-0.02, side * 0.27, 0.0),
        )
        # Dual silver hinge rivets on outer lug
        for ry_off in (-0.003, 0.003):
            riv_p = rot_rim @ Vector((side * 0.058, 0.010 + ry_off, 0.006)) + Vector((rim_cx, rim_cy, rim_cz))
            sb_gm.add_uv_ellipsoid(
                (riv_p.x, riv_p.y, riv_p.z),
                (0.0024, 0.0024, 0.0022),
                7,
                5,
                0xE4ECF2,
            )

        # BVH-contoured temple arm hugging the sculpted fluffy temples cleanly back to the ear base!
        temple_pts = [
            (lug_p.x, lug_p.y, lug_p.z - 0.004),
            (sample_temple_x(side, 0.531, 0.334, 0.002, 0.164), 0.531, 0.334),
            (sample_temple_x(side, 0.529, 0.278, 0.002, 0.182), 0.529, 0.278),
            (sample_temple_x(side, 0.523, 0.224, 0.001, 0.193), 0.523, 0.224),
        ]
        sb_g.add_capsule_tube(
            temple_pts,
            radii=[0.0074, 0.0068, 0.0062, 0.0052],
            minor_segs=7,
            hex_color=0x15171B,
            scale_xy=(0.75, 1.15),
        )

        # Slightly convex crystal-clear semi-reflective glass lens (eyes & catchlights visible right through!)
        sb_gl.add_uv_ellipsoid(
            (rim_cx, rim_cy, rim_cz + 0.001),
            (0.046, 0.040, 0.0045),
            16,
            8,
            0xEEF6FC,
            rot_euler_xyz=(-0.02, side * 0.27, 0.0),
            alpha=0.20,
        )

    # Keyhole arched acetate nose bridge resting snugly on nasal bridge fur (z=0.408) + fine silver inner bar
    bridge_pts = []
    metal_bridge_pts = []
    for k in range(7):
        u = k / 6.0
        ang = math.pi * (0.12 + 0.76 * u)
        bx = -math.cos(ang) * 0.025
        by = 0.524 + math.sin(ang) * 0.011
        bz = 0.410 + math.sin(ang) * 0.007
        bridge_pts.append((bx, by, bz))
        metal_bridge_pts.append((bx, by - 0.0055, bz - 0.0015))
    sb_g.add_capsule_tube(bridge_pts, 0.0078, minor_segs=7, hex_color=0x15171B)
    sb_gm.add_capsule_tube(metal_bridge_pts, 0.0034, minor_segs=6, hex_color=0xDCE4EC)

    all_objs.append(sb_g.to_object("prop_glasses_head", pivot_three=HEAD_PIVOT, material=prop_mat, parent=root))
    all_objs.append(sb_gm.to_object("prop_glasses_metal_head", pivot_three=HEAD_PIVOT, material=metal_mat, parent=root))
    gl_obj = sb_gl.to_object("prop_glasses_lens_head", pivot_three=HEAD_PIVOT, material=glass_mat, parent=root)
    all_objs.append(gl_obj)
    glass_objs.add(gl_obj)

    # -----------------------------------------------------------------------
    # 2. collar-ring: Vertex-slab fitted forest-green stitched leather collar
    #    hugging z01 neck crease snugly (excluding chin/shoulders!) + silver soda pull-tab!
    # -----------------------------------------------------------------------
    sb_c = SmoothToyBuilder()
    sb_cm = SmoothToyBuilder()

    collar_pitch = 0.14
    collar_rot = Euler((collar_pitch, 0.0, 0.0), "XYZ").to_matrix()
    collar_center = Vector((0.0, 0.318, 0.095))
    n_cseg = 28

    def sample_collar_ring_radii(hy_local: float) -> list[float]:
        raw_r: list[float] = []
        p_axis = collar_rot @ Vector((0.0, hy_local, 0.0)) + collar_center
        for k in range(n_cseg):
            # Sub-sample 3 azimuth rays per segment so sharp sculpted fur tufts never poke between rays!
            best_seg_r = 0.115
            for sub in (-0.33, 0.0, 0.33):
                a = ((k + sub) / n_cseg) * math.tau
                d_world = (collar_rot @ Vector((math.cos(a), 0.0, math.sin(a)))).normalized()
                y_ring_est = p_axis.y + d_world.y * 0.175
                if y_ring_est > 0.326 and d_world.z > 0.45:
                    y_ring_est = min(y_ring_est, 0.314)
                d_horiz = Vector((d_world.x, 0.0, d_world.z)).normalized()
                orig_h = Vector((0.0, y_ring_est, 0.095))
                hit_h, _, _, _ = body_bvh.ray_cast(orig_h + d_horiz * 0.44, -d_horiz, 0.42)
                if hit_h is not None:
                    pt_target = Vector((hit_h.x, y_ring_est, hit_h.z))
                    best_seg_r = max(best_seg_r, min(0.224, (pt_target - p_axis).dot(d_world)))
            raw_r.append(best_seg_r)
        sm_r = circular_smooth(raw_r, passes=3)
        return [max(sm_r[k] + 0.008, raw_r[k] + 0.005) for k in range(n_cseg)]

    neck_r = sample_collar_ring_radii(0.0)

    collar_profile = [
        (-0.021, 0.001, 0x11522B),
        (-0.015, 0.008, 0x186E3B),
        (0.0, 0.011, 0x1B7A42),
        (0.015, 0.008, 0x186E3B),
        (0.021, 0.001, 0x11522B),
    ]
    c_rings: list[list[tuple[float, float, float]]] = []
    c_rgbas: list[tuple[float, float, float, float]] = []
    for hy, dr, col_hex in collar_profile:
        ring_r = sample_collar_ring_radii(hy)
        ring = []
        for k in range(n_cseg):
            a = (k / n_cseg) * math.tau
            rc = ring_r[k] + dr
            lp = Vector((math.cos(a) * rc, hy, math.sin(a) * rc))
            wp = collar_rot @ lp + collar_center
            ring.append((wp.x, wp.y, wp.z))
        c_rings.append(ring)
        c_rgbas.append(hex_to_linear_rgba(col_hex))
    sb_c.add_loft(c_rings, c_rgbas, cap_start=True, cap_end=True)

    # Clean sleek green leather collar surface (stray pale stitch dots removed for crisp finish) + keeper loop & brass buckle

    k_keep = int(round(n_cseg * 0.29)) % n_cseg
    a_keep = (k_keep / n_cseg) * math.tau
    kp = collar_rot @ Vector((math.cos(a_keep) * (neck_r[k_keep] + 0.011), 0.0, math.sin(a_keep) * (neck_r[k_keep] + 0.011))) + collar_center
    sb_c.add_rounded_box((kp.x, kp.y, kp.z), (0.022, 0.054, 0.022), 0.005, 1, 0x156536, rot_euler_xyz=(collar_pitch, -0.25, 0.0))

    k_buck = int(round(n_cseg * 0.34)) % n_cseg
    a_buck = (k_buck / n_cseg) * math.tau
    bk = collar_rot @ Vector((math.cos(a_buck) * (neck_r[k_buck] + 0.011), 0.0, math.sin(a_buck) * (neck_r[k_buck] + 0.011))) + collar_center
    sb_cm.add_rounded_box((bk.x, bk.y, bk.z), (0.026, 0.052, 0.024), 0.005, 1, 0xE2BA6C, rot_euler_xyz=(collar_pitch, -0.55, 0.0))

    # Authentic 2-Hole Silver Soda-Can Pull-Tab Pendant hanging cleanly outside proud chest fur bib!
    k_front = n_cseg // 4  # a = pi/2 (+Z front throat)
    p_front = collar_rot @ Vector((0.0, -0.014, neck_r[k_front] + 0.010)) + collar_center
    chest_z = 0.292
    for cy_probe in (0.21, 0.24, 0.27):
        for cx_probe in (-0.022, 0.0, 0.022):
            hit_loc, _, _, _ = body_bvh.ray_cast(Vector((cx_probe, cy_probe, 0.65)), Vector((0.0, 0.0, -1.0)), 0.70)
            if hit_loc is not None:
                chest_z = max(chest_z, hit_loc.z)
    tab_z = max(p_front.z + 0.004, chest_z + 0.016)
    jr_cy = p_front.y - 0.008

    # Vertical silver split jump-ring linking front collar rim to pull-tab
    jr_pts = [
        (0.0, jr_cy + math.sin(a) * 0.019, 0.5 * (p_front.z + tab_z) + math.cos(a) * 0.014)
        for a in [i * math.tau / 12 for i in range(12)]
    ]
    sb_cm.add_capsule_tube(jr_pts, 0.0048, minor_segs=6, hex_color=0xEDF3F8, closed=True)

    # Sculpted stadium-oval silver soda pull-tab: outer rolled rim + center bridge bar + rivet boss!
    tab_rot = Euler((-0.10, 0.0, 0.0), "XYZ").to_matrix()
    tab_c = Vector((0.0, jr_cy - 0.048, tab_z + 0.005))
    outer_pts = []
    for k in range(20):
        a = (k / 20) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        w_taper = 0.030 * (1.0 - 0.14 * sa)
        h_half = 0.046
        sx = math.copysign(abs(ca) ** 0.78, ca) * w_taper
        sy = math.copysign(abs(sa) ** 0.82, sa) * h_half
        wp = tab_rot @ Vector((sx, sy, 0.0)) + tab_c
        outer_pts.append((wp.x, wp.y, wp.z))
    sb_cm.add_capsule_tube(outer_pts, 0.0072, minor_segs=7, hex_color=0xEDF3F8, closed=True, scale_xy=(1.0, 0.65))

    web_p = tab_rot @ Vector((0.0, 0.004, 0.0)) + tab_c
    sb_cm.add_rounded_box((web_p.x, web_p.y, web_p.z), (0.052, 0.015, 0.008), 0.003, 2, 0xE3ECF3, rot_euler_xyz=(-0.10, 0.0, 0.0))
    riv_tab = tab_rot @ Vector((0.0, -0.021, 0.0)) + tab_c
    sb_cm.add_uv_ellipsoid((riv_tab.x, riv_tab.y, riv_tab.z), (0.011, 0.011, 0.005), 14, 10, 0xF4F8FC, rot_euler_xyz=(-0.10, 0.0, 0.0))

    all_objs.append(sb_c.to_object("prop_collar_body", pivot_three=BODY_PIVOT, material=prop_mat, parent=root))
    all_objs.append(sb_cm.to_object("prop_collar_metal_body", pivot_three=BODY_PIVOT, material=metal_mat, parent=root))

    # -----------------------------------------------------------------------
    # 3. narrow-shades: Sleek curved Y2K narrow black sunglasses
    #    curved around z01 face (yaw=0.28, scz=0.402) + polished silver hinges
    # -----------------------------------------------------------------------
    sb_ns = SmoothToyBuilder()
    sb_nsm = SmoothToyBuilder()
    sb_nsl = SmoothToyBuilder()

    for side in (-1.0, 1.0):
        scx, scy, scz = (side * 0.075, 0.522, 0.402)
        rot_sh = Euler((-0.03, side * 0.27, -side * 0.042), "XYZ").to_matrix()
        frame_pts = []
        for k in range(20):
            a = (k / 20) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            px = math.copysign(abs(ca) ** 0.58, ca) * 0.056
            py = math.copysign(abs(sa) ** 0.65, sa) * 0.022
            pz = -0.005 * (ca * ca)
            wp = rot_sh @ Vector((px, py, pz)) + Vector((scx, scy, scz))
            frame_pts.append((wp.x, wp.y, wp.z))
        sb_ns.add_capsule_tube(
            frame_pts,
            radii=0.0080,
            minor_segs=7,
            hex_color=0x111317,
            closed=True,
            scale_xy=(1.0, 0.80),
        )

        sb_nsl.add_uv_ellipsoid(
            (scx, scy, scz + 0.001),
            (0.052, 0.019, 0.005),
            16,
            8,
            0x1E252F,
            rot_euler_xyz=(-0.03, side * 0.27, -side * 0.042),
            alpha=0.88,
        )

        hinge_p = rot_sh @ Vector((side * 0.058, 0.002, -0.006)) + Vector((scx, scy, scz))
        sb_nsm.add_rounded_box(
            (hinge_p.x, hinge_p.y, hinge_p.z),
            (0.008, 0.011, 0.014),
            0.002,
            1,
            0xE4ECF4,
            rot_euler_xyz=(0.0, side * 0.27, 0.0),
        )
        t_pts = [
            (hinge_p.x, hinge_p.y, hinge_p.z - 0.004),
            (sample_temple_x(side, 0.525, 0.334, 0.002, 0.164), 0.525, 0.334),
            (sample_temple_x(side, 0.523, 0.278, 0.002, 0.182), 0.523, 0.278),
            (sample_temple_x(side, 0.517, 0.224, 0.001, 0.193), 0.517, 0.224),
        ]
        sb_ns.add_capsule_tube(t_pts, [0.0072, 0.0065, 0.0058, 0.0048], minor_segs=7, hex_color=0x111317, scale_xy=(0.70, 1.25))

    ns_bridge = [
        (-0.024, 0.523, 0.413),
        (0.0, 0.527, 0.418),
        (0.024, 0.523, 0.413),
    ]
    sb_ns.add_capsule_tube(ns_bridge, 0.0076, minor_segs=7, hex_color=0x111317)

    all_objs.append(sb_ns.to_object("prop_narrow_shades_head", pivot_three=HEAD_PIVOT, material=prop_mat, parent=root))
    all_objs.append(sb_nsm.to_object("prop_narrow_shades_metal_head", pivot_three=HEAD_PIVOT, material=metal_mat, parent=root))
    nsl_obj = sb_nsl.to_object("prop_narrow_shades_lens_head", pivot_three=HEAD_PIVOT, material=glass_mat, parent=root)
    all_objs.append(nsl_obj)
    glass_objs.add(nsl_obj)

    # -----------------------------------------------------------------------
    # 4. wechat-ball: Silky vivid emerald editorial sphere gripped snugly
    #    in z01 open mouth below black nose + upward-pitched dual white logo!
    # -----------------------------------------------------------------------
    sb_wc = SmoothToyBuilder()
    ball_c = (0.0, 0.386, 0.443)
    ball_r = (0.062, 0.060, 0.062)
    WECHAT_GREEN = 0x26B35D
    WECHAT_WHITE = 0xFBFEFC
    LOGO_UP_TILT = 0.16

    sb_wc.add_uv_ellipsoid(ball_c, ball_r, u_segs=20, v_segs=14, hex_color=WECHAT_GREEN)

    def add_wechat_bubble_on_ball(
        center_xy: tuple[float, float],
        rx_ang: float,
        ry_ang: float,
        tail_side: float,
        radial_h: float,
        dot_r_ang: float,
    ) -> None:
        """Projects an authentic oval WeChat chat bubble + cute bottom corner tail + 2 green eye dots onto the sphere!"""
        cx_a, cy_a = center_xy[0], center_xy[1] + LOGO_UP_TILT
        b_rot = (0.0, 0.0, 0.0)
        sc = Vector(ball_c)
        rgba_w = hex_to_linear_rgba(WECHAT_WHITE)

        def ang_to_world(ax: float, ay: float, h: float) -> Vector:
            d = Vector((ax, ay, 1.0)).normalized()
            return Vector((
                sc.x + d.x * (ball_r[0] + h),
                sc.y + d.y * (ball_r[1] + h),
                sc.z + d.z * (ball_r[2] + h),
            ))

        cv_p = ang_to_world(cx_a, cy_a, radial_h)
        cv = sb_wc.bm.verts.new(t2b(cv_p.x, cv_p.y, cv_p.z))
        cv[sb_wc.vcol_layer] = rgba_w

        segs = 14
        rings_n = 2
        bm_rings = []
        for r_i in range(1, rings_n + 1):
            frac = r_i / rings_n
            h = radial_h * (1.0 - 0.55 * (frac * frac))
            row = []
            for j in range(segs):
                phi = (j / segs) * math.tau
                dx = math.cos(phi) * rx_ang * frac
                dy = math.sin(phi) * ry_ang * frac
                tail_ang = math.atan2(-0.72, tail_side * 0.68)
                ang_diff = math.atan2(math.sin(phi - tail_ang), math.cos(phi - tail_ang))
                if abs(ang_diff) < 0.34:
                    tail_pull = (1.0 - abs(ang_diff) / 0.34) ** 1.4
                    dx += tail_side * rx_ang * 0.34 * tail_pull * frac
                    dy -= ry_ang * 0.38 * tail_pull * frac
                pw = ang_to_world(cx_a + dx, cy_a + dy, h)
                nv = sb_wc.bm.verts.new(t2b(pw.x, pw.y, pw.z))
                nv[sb_wc.vcol_layer] = rgba_w
                row.append(nv)
            bm_rings.append(row)

        for j in range(segs):
            nj = (j + 1) % segs
            try:
                f = sb_wc.bm.faces.new((cv, bm_rings[0][j], bm_rings[0][nj]))
                f.smooth = True
            except ValueError:
                pass
        for r_i in range(rings_n - 1):
            r0, r1 = bm_rings[r_i], bm_rings[r_i + 1]
            for j in range(segs):
                nj = (j + 1) % segs
                try:
                    f = sb_wc.bm.faces.new((r0[j], r1[j], r1[nj], r0[nj]))
                    f.smooth = True
                except ValueError:
                    pass

        # Two crisp green WeChat eye dots flush on top of the white bubble!
        for eye_s in (-1.0, 1.0):
            ed = Vector((cx_a + eye_s * rx_ang * 0.36, cy_a + ry_ang * 0.14, 1.0)).normalized()
            sb_wc.add_spherical_disc_patch(
                sphere_center=ball_c,
                sphere_radii=ball_r,
                sphere_rot_xyz=b_rot,
                dir_local=(ed.x, ed.y, ed.z),
                angular_radius=dot_r_ang,
                radial_offset=radial_h + 0.0007,
                rings_count=1,
                segs=10,
                hex_color=0x1F9E50,
            )

    # Upper-left larger WeChat bubble
    add_wechat_bubble_on_ball(
        center_xy=(-0.14, 0.09),
        rx_ang=0.28,
        ry_ang=0.23,
        tail_side=-1.0,
        radial_h=0.0016,
        dot_r_ang=0.045,
    )
    # Green separator halo under lower-right smaller bubble so overlap reads with crisp WeChat cutout!
    sep_d = Vector((0.17, -0.13 + LOGO_UP_TILT, 1.0)).normalized()
    sb_wc.add_spherical_disc_patch(
        sphere_center=ball_c,
        sphere_radii=ball_r,
        sphere_rot_xyz=(0.0, 0.0, 0.0),
        dir_local=(sep_d.x, sep_d.y, sep_d.z),
        angular_radius=0.245,
        radial_offset=0.0019,
        rings_count=2,
        segs=20,
        hex_color=WECHAT_GREEN,
    )
    # Lower-right smaller WeChat bubble
    add_wechat_bubble_on_ball(
        center_xy=(0.17, -0.13),
        rx_ang=0.215,
        ry_ang=0.178,
        tail_side=1.0,
        radial_h=0.0025,
        dot_r_ang=0.038,
    )

    all_objs.append(sb_wc.to_object("prop_wechat_ball_head", pivot_three=HEAD_PIVOT, material=prop_mat, parent=root))

    # -----------------------------------------------------------------------
    # 5. black-pen: Lacquered black bamboo brush-pen + warm brass/gold
    #    ferrule & pocket clip + silky gradient calligraphy brush tip held in mouth!
    # -----------------------------------------------------------------------
    sb_p = SmoothToyBuilder()
    sb_pb = SmoothToyBuilder()

    pen_tilt = -0.15
    pen_m = Euler((0.0, 0.04, pen_tilt), "XYZ").to_matrix()
    pen_origin = Vector((0.008, 0.404, 0.426))

    def pen_pt(lx: float, ly: float = 0.0, lz: float = 0.0) -> tuple[float, float, float]:
        wp = pen_m @ Vector((lx, ly, lz)) + pen_origin
        return (wp.x, wp.y, wp.z)

    # Lacquered black bamboo-waisted barrel (-0.21 .. +0.13) with smooth subtle bamboo node swellings
    barrel_pts = []
    barrel_r = []
    barrel_cols = []
    for k in range(15):
        u = k / 14.0
        lx = -0.21 + u * 0.34
        node_swell = 1.0 + 0.075 * math.exp(-(((lx + 0.11) / 0.012) ** 2)) + 0.075 * math.exp(-(((lx - 0.02) / 0.012) ** 2))
        end_round = math.sqrt(max(0.15, 1.0 - (max(0.0, (-0.185 - lx) / 0.026) ** 2)))
        barrel_pts.append(pen_pt(lx))
        barrel_r.append(0.0185 * node_swell * end_round)
        barrel_cols.append(0x16181D)
    sb_p.add_capsule_tube(barrel_pts, barrel_r, minor_segs=9, hex_color=barrel_cols)

    # Silky teardrop calligraphy brush hair tip (+0.165 .. +0.265) with creamy-root -> sumi-ink gradient!
    brush_rings = []
    brush_rgbas = []
    c_bristle_ivory = hex_to_linear_rgb(0xF0E9D8)
    c_bristle_grey = hex_to_linear_rgb(0x525763)
    c_bristle_ink = hex_to_linear_rgb(0x121419)
    for k in range(11):
        u = k / 10.0
        lx = 0.164 + u * 0.100
        belly = math.sin(min(1.0, u * 0.88 + 0.12) * math.pi) ** 0.82
        r_b = max(0.0018, 0.0205 * belly * (1.0 - 0.35 * u))
        curve_y = -0.005 * (u ** 2.2)
        ring = []
        for j in range(10):
            a = (j / 10) * math.tau
            ring.append(pen_pt(lx, curve_y + math.cos(a) * r_b, math.sin(a) * r_b))
        brush_rings.append(ring)
        if u < 0.45:
            rgb = lerp_linear_rgb(c_bristle_ivory, c_bristle_grey, u / 0.45)
        else:
            rgb = lerp_linear_rgb(c_bristle_grey, c_bristle_ink, (u - 0.45) / 0.55)
        brush_rgbas.append((rgb[0], rgb[1], rgb[2], 1.0))
    sb_p.add_loft(brush_rings, brush_rgbas, cap_start=True, cap_end=True)

    # Warm gold/brass ferrule collar (+0.126 .. +0.166) + decorative tail finial ring + pocket clip
    ferrule_pts = [pen_pt(0.126 + (k / 5.0) * 0.040) for k in range(6)]
    ferrule_r = [0.0202, 0.0213, 0.0214, 0.0213, 0.0204, 0.0192]
    sb_pb.add_capsule_tube(ferrule_pts, ferrule_r, minor_segs=9, hex_color=0xE6BD68)

    tail_ring_pts = [pen_pt(-0.184 + (k / 3.0) * 0.016) for k in range(4)]
    sb_pb.add_capsule_tube(tail_ring_pts, 0.0196, minor_segs=9, hex_color=0xE6BD68)

    clip_pts = [
        pen_pt(-0.172, 0.018, 0.004),
        pen_pt(-0.162, 0.025, 0.006),
        pen_pt(-0.118, 0.024, 0.006),
        pen_pt(-0.088, 0.020, 0.005),
    ]
    sb_pb.add_capsule_tube(clip_pts, [0.0036, 0.0042, 0.0040, 0.0046], minor_segs=6, hex_color=0xE6BD68, scale_xy=(0.65, 1.35))

    all_objs.append(sb_p.to_object("prop_black_pen_head", pivot_three=HEAD_PIVOT, material=prop_mat, parent=root))
    all_objs.append(sb_pb.to_object("prop_black_pen_brass_head", pivot_three=HEAD_PIVOT, material=metal_mat, parent=root))

    # -----------------------------------------------------------------------
    # 6. orange-headphones: HERO studio-orange over-ear headphones
    #    hugging z01 cheeks below ears (y=0.506, z=0.218) + bold crown arch behind ears!
    # -----------------------------------------------------------------------
    sb_hp = SmoothToyBuilder()
    sb_hpm = SmoothToyBuilder()

    ORANGE_SHELL = 0xF15422
    ORANGE_TRIM = 0xD84215
    ORANGE_PAD = 0xE24C1D
    DARK_LINER = 0x26292E

    cup_y, cup_z = 0.506, 0.218
    cheek_samples: list[float] = []
    for side_q in (-1.0, 1.0):
        for dy_q in (-0.032, 0.0, 0.032):
            for dz_q in (-0.026, 0.0, 0.026):
                hit_q, _, _, _ = head_bvh.ray_cast(
                    Vector((side_q * 0.45, cup_y + dy_q, cup_z + dz_q)),
                    Vector((-side_q, 0.0, 0.0)),
                    0.45,
                )
                if hit_q is not None:
                    cheek_samples.append(abs(hit_q.x))
    cheek_x = max(cheek_samples) if cheek_samples else 0.196
    pad_contact_x = max(0.188, cheek_x - 0.005)

    # Smooth wide padded studio headband arching cleanly over back-crown right behind upright ears!
    hb_pts = []
    hb_pad_pts = []
    hb_center = Vector((0.0, 0.514, 0.214))
    hb_radii_nom: list[float] = []
    hb_dirs: list[Vector] = []
    for k in range(21):
        u = k / 20.0
        ang = math.pi * (-0.02 + 1.04 * u)
        sa_h = math.sin(ang)
        ca_h = -math.cos(ang)
        crown_taper = 1.0 - 0.14 * (max(0.0, sa_h) ** 1.35)
        hx = ca_h * (pad_contact_x + 0.020) * crown_taper
        hy = 0.514 + sa_h * 0.228
        hz = 0.214 - (max(0.0, sa_h) ** 0.82) * 0.098
        p_nom = Vector((hx, hy, hz))
        v_rel = p_nom - hb_center
        d_hb = v_rel.normalized()
        r_cur = v_rel.length
        hit_hb, _, _, _ = head_bvh.ray_cast(hb_center + d_hb * 0.42, -d_hb, 0.40)
        if hit_hb is not None:
            r_cur = max(r_cur, (hit_hb - hb_center).length + 0.021)
        hb_dirs.append(d_hb)
        hb_radii_nom.append(r_cur)

    # Smooth open arch radii with 3 passes (clamped at endpoints) so headband stays a sleek studio curve!
    hb_r_sm = list(hb_radii_nom)
    for _ in range(3):
        hb_r_sm = (
            [hb_r_sm[0]]
            + [0.25 * hb_r_sm[i - 1] + 0.50 * hb_r_sm[i] + 0.25 * hb_r_sm[i + 1] for i in range(1, len(hb_r_sm) - 1)]
            + [hb_r_sm[-1]]
        )
    for k in range(21):
        u = k / 20.0
        r_final_hb = max(hb_r_sm[k], hb_radii_nom[k] - 0.002)
        p_hb = hb_center + hb_dirs[k] * r_final_hb
        hb_pts.append((p_hb.x, p_hb.y, p_hb.z))
        if 0.18 <= u <= 0.82:
            p_pad = p_hb - hb_dirs[k] * 0.013
            hb_pad_pts.append((p_pad.x, p_pad.y, p_pad.z))

    sb_hp.add_capsule_tube(hb_pts, 0.022, minor_segs=8, hex_color=ORANGE_SHELL, scale_xy=(0.76, 1.24))
    sb_hp.add_capsule_tube(hb_pad_pts, 0.0135, minor_segs=6, hex_color=DARK_LINER, scale_xy=(0.72, 1.22))

    for side in (-1.0, 1.0):
        cup_tilt = -side * 0.05
        rot_cup = Euler((0.0, 0.0, cup_tilt), "XYZ").to_matrix()

        slider_pts = [
            (side * (pad_contact_x + 0.021), 0.556, 0.210),
            (side * (pad_contact_x + 0.025), 0.524, 0.216),
        ]
        sb_hpm.add_capsule_tube(slider_pts, 0.0085, minor_segs=6, hex_color=0xE2E9F0, scale_xy=(0.55, 1.45))

        for f_side in (-1.0, 1.0):
            yoke_pts = [
                (side * (pad_contact_x + 0.025), 0.526, 0.216),
                (side * (pad_contact_x + 0.029), 0.518, 0.218 + f_side * 0.044),
                (side * (pad_contact_x + 0.027), 0.506, 0.218 + f_side * 0.056),
            ]
            sb_hpm.add_capsule_tube(yoke_pts, 0.0055, minor_segs=6, hex_color=0xDCE4EC)

        # Plump oval memory-foam ear cushion hugging the sculpted cheek
        cushion_pts = []
        for k in range(16):
            a = (k / 16) * math.tau
            lp = rot_cup @ Vector((0.0, math.sin(a) * 0.056, math.cos(a) * 0.048))
            cushion_pts.append((side * pad_contact_x + lp.x, cup_y + lp.y, cup_z + lp.z))
        sb_hp.add_capsule_tube(
            cushion_pts,
            radii=0.021,
            minor_segs=7,
            hex_color=ORANGE_PAD,
            closed=True,
            scale_xy=(0.95, 1.08),
        )

        # Dark acoustic driver baffle inside cushion
        sb_hp.add_uv_ellipsoid(
            (side * (pad_contact_x + 0.008), cup_y, cup_z),
            (0.008, 0.046, 0.038),
            12,
            8,
            DARK_LINER,
            rot_euler_xyz=(0.0, 0.0, cup_tilt),
        )

        # Plump rounded stepped studio-orange outer acoustic shell + capsule ridge
        shell_rings = []
        shell_rgbas = []
        for step_x, sy_r, sz_r, col_h in [
            (0.010, 0.068, 0.058, ORANGE_TRIM),
            (0.020, 0.072, 0.062, ORANGE_SHELL),
            (0.036, 0.068, 0.058, ORANGE_SHELL),
            (0.048, 0.054, 0.045, ORANGE_TRIM),
            (0.055, 0.030, 0.024, ORANGE_TRIM),
        ]:
            ring = []
            for k in range(15):
                a = (k / 15) * math.tau
                lp = rot_cup @ Vector((side * step_x, math.sin(a) * sy_r, math.cos(a) * sz_r))
                ring.append((side * pad_contact_x + lp.x, cup_y + lp.y, cup_z + lp.z))
            shell_rings.append(ring)
            shell_rgbas.append(hex_to_linear_rgba(col_h))
        if side < 0:
            shell_rings = [list(reversed(r)) for r in shell_rings]
        sb_hp.add_loft(shell_rings, shell_rgbas, cap_start=True, cap_end=True)

        acc_p = Vector((side * (pad_contact_x + 0.052), cup_y, cup_z))
        sb_hp.add_rounded_box(
            (acc_p.x, acc_p.y, acc_p.z),
            (0.014, 0.068, 0.020),
            0.005,
            2,
            ORANGE_SHELL,
            rot_euler_xyz=(0.0, 0.0, cup_tilt),
        )

    all_objs.append(sb_hp.to_object("prop_orange_headphones_head", pivot_three=HEAD_PIVOT, material=prop_mat, parent=root))
    all_objs.append(sb_hpm.to_object("prop_orange_headphones_metal_head", pivot_three=HEAD_PIVOT, material=metal_mat, parent=root))

    # -----------------------------------------------------------------------
    # 7. bowlcut-chain: Smooth curved bowl-cut wig + vest + gold chain
    #    upright ear cutouts!) + BVH-tailored black street puffer vest + 13 gold links!
    # -----------------------------------------------------------------------
    sb_bh = SmoothToyBuilder()
    HAIR_BLACK = 0x15171C
    HAIR_SHEEN = 0x232730

    hair_center = Vector((0.0, 0.566, 0.225))
    n_h_az = 36
    n_h_el = 10
    hair_rings: list[list[tuple[float, float, float]]] = []
    hair_rgbas: list[tuple[float, float, float, float]] = []

    raw_hair_grid: list[list[float]] = []
    phi_grid: list[list[float]] = []
    for e_i in range(n_h_el):
        u = e_i / (n_h_el - 1)
        r_row: list[float] = []
        p_row: list[float] = []
        for a_i in range(n_h_az):
            theta = (a_i / n_h_az) * math.tau
            st_x = math.sin(theta)
            ct_z = math.cos(theta)

            # Front bangs (+Z): neat gently-arched 齐刘海 at y ~ 0.582 (6 cm clear above eyes at y=0.522!)
            # Front-temple sideburns (in front of ears): sleek curved cheek locks dipping to y ~ 0.528
            front_w = smoothstep(0.32, 0.80, ct_z)
            front_temple_w = smoothstep(0.18, 0.52, ct_z) * (1.0 - smoothstep(0.65, 0.92, ct_z)) * smoothstep(0.50, 0.88, abs(st_x))
            back_nape_w = smoothstep(0.15, 0.75, -ct_z)
            phi_bot = 0.04 + 0.08 * front_w - 0.22 * front_temple_w - 0.08 * back_nape_w

            # Clean arched cutouts around both upright ears (centered around theta = +-1.50 rad, z ~ 0.238)
            for ear_s in (-1.0, 1.0):
                ear_ang = ear_s * 1.49
                da = abs(math.atan2(math.sin(theta - ear_ang), math.cos(theta - ear_ang)))
                if da < 0.44:
                    ear_arch = math.cos((da / 0.44) * math.pi * 0.5) ** 1.35
                    phi_bot += 0.58 * ear_arch

            phi_top = 0.475 * math.pi
            phi = phi_top + (phi_bot - phi_top) * (u ** 0.92)
            p_row.append(phi)

            cp, sp = math.cos(phi), math.sin(phi)
            d_ray = Vector((st_x * cp, sp, ct_z * cp)).normalized()
            hit_h, _, _, _ = head_bvh.ray_cast(hair_center + d_ray * 0.45, -d_ray, 0.43)
            if hit_h is not None:
                # Only filter out upper upright ear blades (Y > 0.695, Z in [0.135..0.290], |X| > 0.075),
                # never forehead or front-temple fur tufts (Z > 0.290)!
                in_ear_blade = abs(hit_h.x) > 0.072 and hit_h.y > 0.692 and 0.135 < hit_h.z < 0.290
                base_r = 0.166 if in_ear_blade else min(0.208, (hit_h - hair_center).length)
            else:
                base_r = 0.168
            r_row.append(base_r)
        phi_grid.append(p_row)
        raw_hair_grid.append(r_row)

    # Smooth cranium radius azimuthally while strictly clearing every non-ear forehead/temple fur tuft!
    sm_hair_grid = [circular_smooth(row, passes=2) for row in raw_hair_grid]

    for e_i in range(n_h_el):
        u = e_i / (n_h_el - 1)
        ring = []
        for a_i in range(n_h_az):
            theta = (a_i / n_h_az) * math.tau
            st_x, ct_z = math.sin(theta), math.cos(theta)
            phi = phi_grid[e_i][a_i]
            cp, sp = math.cos(phi), math.sin(phi)
            d_ray = Vector((st_x * cp, sp, ct_z * cp)).normalized()

            raw_r = raw_hair_grid[e_i][a_i]
            sm_r = sm_hair_grid[e_i][a_i]
            base_r = max(sm_r, raw_r + 0.002)

            hem_curl = math.sin(min(1.0, (1.0 - u) * 3.2) * math.pi * 0.5) if u > 0.68 else 1.0
            strand_wave = 1.0 + 0.014 * math.cos(theta * 14.0) * smoothstep(0.18, 0.92, u)
            thick = (0.009 + 0.014 * smoothstep(0.0, 0.45, u) * (0.50 + 0.50 * hem_curl)) * strand_wave
            wp = hair_center + d_ray * (base_r + thick)
            ring.append((wp.x, wp.y, wp.z))

        hair_rings.append(ring)
        sheen_band = math.exp(-(((u - 0.44) / 0.16) ** 2))
        c_rgb = lerp_linear_rgb(hex_to_linear_rgb(HAIR_BLACK), hex_to_linear_rgb(HAIR_SHEEN), sheen_band * 0.85)
        hair_rgbas.append((c_rgb[0], c_rgb[1], c_rgb[2], 1.0))

    sb_bh.add_loft(hair_rings, hair_rgbas, cap_start=True, cap_end=False)
    inner_hem_ring = []
    for x, y, z in hair_rings[-1]:
        v_dir = Vector((x, y, z)) - hair_center
        p_in = hair_center + v_dir * 0.935 + Vector((0.0, 0.003, 0.0))
        inner_hem_ring.append((p_in.x, p_in.y, p_in.z))
    sb_bh.add_loft([hair_rings[-1], inner_hem_ring], [hair_rgbas[-1], hex_to_linear_rgba(0x0E1013)], cap_start=False, cap_end=False)
    all_objs.append(sb_bh.to_object("prop_bowlcut_head", pivot_three=HEAD_PIVOT, material=prop_mat, parent=root))

    # Vertex-Slab Tailored Black Street Puffer Vest wrapping z01's upper ribcage (never stretching onto tail/haunches!)
    sb_vb = SmoothToyBuilder()
    n_v_seg = 32
    n_v_rings = 9
    vest_rings: list[list[tuple[float, float, float]]] = []
    vest_rgbas: list[tuple[float, float, float, float]] = []

    y_bots: list[float] = []
    y_tops: list[float] = []
    for s_i in range(n_v_seg):
        theta = (s_i / n_v_seg) * math.tau  # 0 = +Z front chest, +-pi = -Z spine
        ct_z = math.cos(theta)
        front_bib = smoothstep(0.50, 0.96, ct_z)
        leg_arch = 0.0
        for leg_s in (-1.0, 1.0):
            da = abs(math.atan2(math.sin(theta - leg_s * 0.78), math.cos(theta - leg_s * 0.78)))
            if da < 0.50:
                leg_arch = max(leg_arch, math.cos((da / 0.50) * math.pi * 0.5) ** 1.4)

        # Stay strictly at y >= 0.240 on back & hips (above folded hind haunches!), dipping to 0.198 on front chest bib
        yb = 0.240 - 0.042 * front_bib + 0.024 * leg_arch
        yt = 0.320 - 0.032 * smoothstep(0.35, 0.98, ct_z) + 0.006 * leg_arch
        y_bots.append(yb)
        y_tops.append(yt)

    for r_i in range(n_v_rings):
        u = r_i / (n_v_rings - 1)
        raw_vr: list[float] = []
        ys_row: list[float] = []
        z_centers: list[float] = []
        for s_i in range(n_v_seg):
            yv = y_bots[s_i] + (y_tops[s_i] - y_bots[s_i]) * u
            zc = 0.015 + 0.070 * max(0.0, (yv - 0.22) / 0.10)
            ys_row.append(yv)
            z_centers.append(zc)

            # Sub-sample 3 rays per segment so chest/rib fur peaks never poke through the black vest!
            orig_v = Vector((0.0, yv, zc))
            best_rv = 0.165
            for sub in (-0.33, 0.0, 0.33):
                th_sub = ((s_i + sub) / n_v_seg) * math.tau
                d_rad = Vector((math.sin(th_sub), 0.0, math.cos(th_sub))).normalized()
                hit_v, _, _, _ = body_bvh.ray_cast(orig_v + d_rad * 0.44, -d_rad, 0.42)
                if hit_v is not None:
                    best_rv = max(best_rv, min(0.285, (hit_v - orig_v).length))
            raw_vr.append(best_rv)

        sm_vr = circular_smooth(raw_vr, passes=3)
        puffer_rib = 0.0030 * (math.sin(u * math.pi * 3.0) ** 2)
        hem_taper = math.sin(min(1.0, u * 4.5) * math.pi * 0.5) * math.sin(min(1.0, (1.0 - u) * 4.5) * math.pi * 0.5)
        ring = []
        for s_i in range(n_v_seg):
            theta = (s_i / n_v_seg) * math.tau
            st_x, ct_z = math.sin(theta), math.cos(theta)
            r_fit = max(sm_vr[s_i] + 0.011, raw_vr[s_i] + 0.008) + 0.004 * hem_taper + puffer_rib
            ring.append((st_x * r_fit, ys_row[s_i], z_centers[s_i] + ct_z * r_fit))
        vest_rings.append(ring)
        v_hex = 0x15181E if r_i in (0, n_v_rings - 1) else (0x1D2129 if r_i % 2 == 1 else 0x171A21)
        vest_rgbas.append(hex_to_linear_rgba(v_hex))

    bot_inner = [(x * 0.94, y + 0.002, z * 0.94 + 0.002) for (x, y, z) in vest_rings[0]]
    top_inner = [(x * 0.94, y - 0.002, z * 0.94 + 0.002) for (x, y, z) in vest_rings[-1]]
    full_vest_rings = [bot_inner, *vest_rings, top_inner]
    full_vest_rgbas = [hex_to_linear_rgba(0x0E1014), *vest_rgbas, hex_to_linear_rgba(0x0E1014)]
    sb_vb.add_loft(full_vest_rings, full_vest_rgbas, cap_start=False, cap_end=False)
    all_objs.append(sb_vb.to_object("prop_vest_body", pivot_three=BODY_PIVOT, material=prop_mat, parent=root))

    # Chunky 13-Link Rounded Gold Cuban Chain draping snugly over the upper black puffer vest & shoulders!
    sb_gc = SmoothToyBuilder()
    n_links = 13
    for lk in range(n_links):
        u = lk / (n_links - 1)
        ang = (u - 0.5) * math.pi * 0.96
        sa, ca = math.sin(ang), math.cos(ang)
        cy = 0.324 - (max(0.0, ca) ** 1.15) * 0.082
        zc_chain = 0.055
        ang_c = math.atan2(sa * 0.82, 0.28 + ca * 0.72)
        target_dir = Vector((math.sin(ang_c), 0.0, math.cos(ang_c))).normalized()
        surf_d = 0.185
        for dy_c in (-0.006, 0.0, 0.006):
            orig_c = Vector((0.0, cy + dy_c, zc_chain))
            hit_c, _, _, _ = body_bvh.ray_cast(orig_c + target_dir * 0.44, -target_dir, 0.42)
            if hit_c is not None:
                surf_d = max(surf_d, (hit_c - orig_c).length)
        link_c = Vector((0.0, cy, zc_chain)) + target_dir * (surf_d + 0.026)

        pitch = 0.52 if lk % 2 == 0 else -0.46
        rot_lk = Euler((pitch, ang_c, 0.32 * sa), "XYZ").to_matrix()
        lk_pts = []
        for k in range(10):
            phi = (k / 10) * math.tau
            cph, sph = math.cos(phi), math.sin(phi)
            lx = math.copysign(abs(cph) ** 0.72, cph) * 0.024
            ly = math.copysign(abs(sph) ** 0.78, sph) * 0.0165
            wp = rot_lk @ Vector((lx, ly, 0.0)) + link_c
            lk_pts.append((wp.x, wp.y, wp.z))
        sb_gc.add_capsule_tube(
            lk_pts,
            radii=0.0078,
            minor_segs=6,
            hex_color=0xF2C24E if lk % 2 == 0 else 0xE5B13E,
            closed=True,
            scale_xy=(1.08, 0.84),
        )
    all_objs.append(sb_gc.to_object("prop_gold_chain_body", pivot_three=BODY_PIVOT, material=metal_mat, parent=root))

    # -----------------------------------------------------------------------
    # 8. yellow-hardhat: Smooth yellow engineering helmet seated on
    #    z01 upper crown (y=0.695, z=0.232) between upright ears + safety goggles!
    # -----------------------------------------------------------------------
    sb_hh = SmoothToyBuilder()
    sb_hhl = SmoothToyBuilder()

    YELLOW_MAIN = 0xF7C622
    YELLOW_RIB = 0xFFD94A
    STRAP_BLACK = 0x1A1C20

    hat_center = Vector((0.0, 0.690, 0.232))
    hat_rot = Euler((0.11, 0.0, 0.0), "XYZ").to_matrix()

    n_hat_seg = 22
    n_hat_rings = 8
    hat_rings = []
    hat_rgbas = []
    for r_i in range(n_hat_rings):
        u = r_i / (n_hat_rings - 1)
        phi = u * (math.pi * 0.51)
        sp, cp = math.sin(phi), math.cos(phi)
        ring = []
        for s_i in range(n_hat_seg):
            theta = (s_i / n_hat_seg) * math.tau
            st_x, ct_z = math.sin(theta), math.cos(theta)
            rx = 0.097 * sp
            rz = 0.130 * sp
            ry = 0.088 * cp

            if u < 0.84:
                rib_mask = math.sin(smoothstep(0.04, 0.84, u) * math.pi)
                for rib_x in (-0.032, 0.0, 0.032):
                    w_rib = 0.011 if rib_x == 0.0 else 0.007
                    rib_swell = math.exp(-(((rx * st_x - rib_x) / 0.012) ** 2)) * rib_mask
                    ry += w_rib * rib_swell
                    rz += w_rib * 0.35 * rib_swell

            if u > 0.74:
                brim_t = (u - 0.74) / 0.26
                visor_ext = 0.011 + 0.032 * max(0.0, ct_z) ** 1.4
                rx += st_x * 0.008 * brim_t
                rz += ct_z * visor_ext * brim_t
                ry += 0.004 * (brim_t ** 2) - 0.005 * max(0.0, ct_z) * brim_t

            wp = hat_rot @ Vector((rx * st_x, ry, rz * ct_z)) + hat_center
            ring.append((wp.x, wp.y, wp.z))
        hat_rings.append(ring)
        hat_rgbas.append(hex_to_linear_rgba(YELLOW_RIB if u < 0.35 else YELLOW_MAIN))
    sb_hh.add_loft(hat_rings, hat_rgbas, cap_start=True, cap_end=False)
    under_brim = []
    for x, y, z in hat_rings[-1]:
        p_in = hat_center + (Vector((x, y, z)) - hat_center) * 0.88 + Vector((0.0, -0.003, 0.0))
        under_brim.append((p_in.x, p_in.y, p_in.z))
    sb_hh.add_loft([hat_rings[-1], under_brim], [hex_to_linear_rgba(0xDDA914), hex_to_linear_rgba(0xC99610)], cap_start=False, cap_end=False)

    strap_rad_scale = math.sin(0.68 * math.pi * 0.51)
    strap_pts = []
    for k in range(15):
        u = k / 14.0
        theta = math.pi * (0.28 + 1.44 * u)
        lp = Vector((math.sin(theta) * 0.095 * strap_rad_scale, 0.026, math.cos(theta) * 0.128 * strap_rad_scale))
        wp = hat_rot @ lp + hat_center
        strap_pts.append((wp.x, wp.y, wp.z))
    sb_hh.add_capsule_tube(strap_pts, 0.0068, minor_segs=6, hex_color=STRAP_BLACK, scale_xy=(0.55, 1.45))

    # Safety goggles seated cleanly on front yellow helmet brow above the curved yellow visor!
    goggle_loop = []
    lens_rings_pts = []
    for k in range(24):
        a = (k / 24) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        gx = math.copysign(abs(ca) ** 0.58, ca) * 0.074
        gy = 0.033 + math.copysign(abs(sa) ** 0.72, sa) * 0.024
        if sa < -0.05:
            notch = math.exp(-((gx / 0.021) ** 2)) * smoothstep(-0.05, -0.82, sa)
            gy += 0.019 * notch
        gz = 0.123 - 0.16 * (gx * gx) * 6.2
        wp = hat_rot @ Vector((gx, gy, gz)) + hat_center
        goggle_loop.append((wp.x, wp.y, wp.z))
        lp_in = hat_rot @ Vector((gx * 0.91, (gy - 0.033) * 0.85 + 0.033, gz + 0.0035)) + hat_center
        lens_rings_pts.append((lp_in.x, lp_in.y, lp_in.z))

    sb_hh.add_capsule_tube(goggle_loop, 0.0068, minor_segs=7, hex_color=STRAP_BLACK, closed=True)

    g_center_w = hat_rot @ Vector((0.0, 0.036, 0.129)) + hat_center
    sb_hhl.add_loft(
        [[(g_center_w.x, g_center_w.y, g_center_w.z)] * len(lens_rings_pts), lens_rings_pts],
        [hex_to_linear_rgba(0xAED4F2, alpha=0.46), hex_to_linear_rgba(0x6D9BC4, alpha=0.52)],
        cap_start=False,
        cap_end=False,
    )

    all_objs.append(sb_hh.to_object("prop_yellow_hardhat_head", pivot_three=HEAD_PIVOT, material=prop_mat, parent=root))
    hhl_obj = sb_hhl.to_object("prop_yellow_hardhat_lens_head", pivot_three=HEAD_PIVOT, material=glass_mat, parent=root)
    all_objs.append(hhl_obj)
    glass_objs.add(hhl_obj)

    # -----------------------------------------------------------------------
    # 9. blue-beanie: Plump tilted chunky rib-knit dusty-blue beanie
    #    100% enclosing sculpted ear_L (+X) while leaving ear_R (-X) & both eyes clear!
    # -----------------------------------------------------------------------
    sb_bb = SmoothToyBuilder()
    BLUE_DEEP = hex_to_linear_rgb(0x314E70)
    BLUE_CUFF = hex_to_linear_rgb(0x4B7099)
    BLUE_HIGH = hex_to_linear_rgb(0x7099C4)

    beanie_rot = Euler((-0.05, 0.04, -0.46), "XYZ").to_matrix()
    beanie_inv = beanie_rot.transposed()
    beanie_base = Vector((0.092, 0.658, 0.232))

    # 1. Plump rolled chunky ribbed knit cuff (30 segments resolves 15 bold tactile wool ribs cleanly!)
    n_b_seg = 30
    n_ribs = 15.0
    cuff_stations = [
        (-0.040, 0.148, 0.45),
        (-0.026, 0.168, 0.95),
        (0.0, 0.175, 1.00),
        (0.028, 0.170, 0.95),
        (0.040, 0.156, 0.50),
    ]
    cuff_rings = []
    cuff_rgbas = []
    for hy, rad_b, rib_w in cuff_stations:
        ring = []
        for k in range(n_b_seg):
            a = (k / n_b_seg) * math.tau
            rib = math.cos(a * n_ribs) * 0.0068 * rib_w
            r_cur = rad_b + rib
            wp = beanie_rot @ Vector((math.cos(a) * r_cur, hy, math.sin(a) * r_cur * 0.96)) + beanie_base
            ring.append((wp.x, wp.y, wp.z))
        cuff_rings.append(ring)
        cuff_rgbas.append((BLUE_CUFF[0], BLUE_CUFF[1], BLUE_CUFF[2], 1.0))

    def cuff_vert_color(_pt: Vector, r_idx: int, v_idx: int) -> tuple[float, float, float, float]:
        a = (v_idx / n_b_seg) * math.tau
        rib_t = 0.5 + 0.5 * math.cos(a * n_ribs)
        edge_t = 1.0 if 1 <= r_idx <= 3 else 0.50
        c = lerp_linear_rgb(BLUE_DEEP, BLUE_HIGH, rib_t * 0.85 * edge_t + 0.08)
        return (c[0], c[1], c[2], 1.0)

    sb_bb.add_loft(cuff_rings, cuff_rgbas, cap_start=True, cap_end=True, vert_rgba_fn=cuff_vert_color)

    # 2. Roomy slouchy ribbed knit crown dome enclosing sculpted ear_L (+X) with zero white ear poke-through!
    dome_rings = []
    dome_rgbas = []
    n_d_rings = 8
    for r_i in range(n_d_rings):
        u = r_i / (n_d_rings - 1)
        hy = 0.030 + u * 0.148
        slouch_x = 0.030 * (u ** 1.45)
        slouch_z = -0.020 * (u ** 1.4)
        rad_d = 0.156 * (math.cos(u * math.pi * 0.485) ** 0.78)
        rad_d *= 1.0 + 0.05 * math.sin(u * math.pi * 2.0)
        ring = []
        for k in range(n_b_seg):
            a = (k / n_b_seg) * math.tau
            rib = math.cos(a * n_ribs) * 0.0048 * (1.0 - u * 0.60)
            r_cur = max(0.005, rad_d + rib)
            wp = beanie_rot @ Vector((slouch_x + math.cos(a) * r_cur, hy, slouch_z + math.sin(a) * r_cur * 0.96)) + beanie_base
            ring.append((wp.x, wp.y, wp.z))
        dome_rings.append(ring)
        dome_rgbas.append((BLUE_CUFF[0], BLUE_CUFF[1], BLUE_CUFF[2], 1.0))

    sb_bb.add_loft(dome_rings, dome_rgbas, cap_start=False, cap_end=True, vert_rgba_fn=cuff_vert_color)

    # Subtle gathered knit crown seam fold matching bot-10.jpg fisherman beanie (no oversized pom knob!)
    apex_c = beanie_rot @ Vector((0.030, 0.175, -0.020)) + beanie_base
    sb_bb.add_uv_ellipsoid(
        (apex_c.x, apex_c.y, apex_c.z),
        (0.018, 0.011, 0.018),
        12,
        8,
        0x4B7099,
        rot_euler_xyz=(-0.05, 0.04, -0.46),
    )

    # Verify mathematically that 100% of sculpted ear_L (+X, y > 0.65) lies inside beanie envelope!
    if base_verts:
        ear_l_outside = 0
        for bv in base_verts:
            if bv.x > 0.055 and bv.y > 0.65:
                loc_b = beanie_inv @ (bv - beanie_base)
                if loc_b.y <= 0.030:
                    allow_r = 0.164
                else:
                    u_b = min(1.0, max(0.0, (loc_b.y - 0.030) / 0.148))
                    sx_b = 0.030 * (u_b ** 1.45)
                    sz_b = -0.020 * (u_b ** 1.4)
                    allow_r = 0.156 * (math.cos(u_b * math.pi * 0.485) ** 0.78) * (1.0 + 0.05 * math.sin(u_b * math.pi * 2.0)) - 0.003
                    loc_b = Vector((loc_b.x - sx_b, loc_b.y, (loc_b.z - sz_b) / 0.96))
                if math.hypot(loc_b.x, loc_b.z) > allow_r or loc_b.y > 0.175:
                    ear_l_outside += 1
        assert ear_l_outside == 0, f"prop_blue_beanie_head left {ear_l_outside} ear_L vertices exposed!"

    all_objs.append(sb_bb.to_object("prop_blue_beanie_head", pivot_three=HEAD_PIVOT, material=prop_mat, parent=root))

    # -----------------------------------------------------------------------
    # 10. baguette: Plump golden-baked French baguette gripped snugly
    #     in z01 open mouth below black nose with 3 creamy diagonal score slashes!
    # -----------------------------------------------------------------------
    sb_bg = SmoothToyBuilder()
    C_CRUST_DEEP = hex_to_linear_rgb(0x9A5212)
    C_CRUST_GOLD = hex_to_linear_rgb(0xC97826)
    C_CRUST_LIGHT = hex_to_linear_rgb(0xDE9946)
    C_CRUMB = hex_to_linear_rgb(0xFFF6DF)

    bag_rot = Euler((0.66, 0.12, -0.16), "XYZ").to_matrix()
    bag_center = Vector((0.026, 0.394, 0.440))

    n_l_stations = 20
    n_l_seg = 12
    loaf_rings: list[list[tuple[float, float, float]]] = []
    loaf_dummy = [(1.0, 1.0, 1.0, 1.0)] * n_l_stations
    vert_crumb_weight: list[list[float]] = []

    slash_centers = (-0.115, 0.048, 0.132)

    for s_i in range(n_l_stations):
        u = (s_i / (n_l_stations - 1)) * 2.0 - 1.0
        sx = u * 0.214
        env = math.sqrt(max(0.03, 1.0 - (abs(u) ** 2.6)))
        ry_base = 0.044 * env
        rz_base = 0.048 * env
        arc_z = -0.011 * (u * u)

        ring = []
        crumb_row = []
        for k in range(n_l_seg):
            a = (k / n_l_seg) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            ry = ry_base * (1.06 if ca >= 0 else 0.78)
            rz = rz_base

            crumb_mix = 0.0

            if ca > -0.25:
                top_mask = smoothstep(-0.25, 0.45, ca)
                for sc_x in slash_centers:
                    d_slash = (sx - sc_x + 0.045 * sa) / 0.026
                    if abs(d_slash) < 1.35:
                        g_slash = math.exp(-(d_slash * d_slash * 1.4)) * top_mask
                        ry *= 1.0 - 0.28 * g_slash
                        rz *= 1.0 - 0.14 * g_slash
                        crumb_mix = max(crumb_mix, smoothstep(0.10, 0.42, g_slash))
                    elif -1.85 < d_slash <= -1.35:
                        ear_lip = (1.0 - abs(d_slash + 1.58) / 0.28) * top_mask
                        ry *= 1.0 + 0.09 * max(0.0, ear_lip)

            d_bite_x = (sx + 0.026) / 0.050
            if abs(d_bite_x) < 1.15 and sa < 0.20:
                bite_ang = smoothstep(0.20, -0.50, sa)
                scallop = 1.0 - 0.12 * math.cos(sx * 165.0)
                bite_w = math.exp(-(d_bite_x * d_bite_x * 1.4)) * bite_ang * scallop
                rz *= 1.0 - 0.46 * bite_w
                ry *= 1.0 - 0.26 * bite_w
                crumb_mix = max(crumb_mix, smoothstep(0.10, 0.38, bite_w))

            lp = Vector((sx, ca * ry, arc_z + sa * rz))
            wp = bag_rot @ lp + bag_center
            ring.append((wp.x, wp.y, wp.z))
            crumb_row.append(crumb_mix)

        loaf_rings.append(ring)
        vert_crumb_weight.append(crumb_row)

    def baguette_vert_color(_pt: Vector, r_idx: int, v_idx: int) -> tuple[float, float, float, float]:
        u = abs((r_idx / (n_l_stations - 1)) * 2.0 - 1.0)
        a = (v_idx / n_l_seg) * math.tau
        top_toast = smoothstep(-0.6, 0.75, math.cos(a))
        end_toast = smoothstep(0.55, 0.96, u)
        crust = lerp_linear_rgb(C_CRUST_LIGHT, C_CRUST_GOLD, top_toast * 0.85)
        crust = lerp_linear_rgb(crust, C_CRUST_DEEP, end_toast * 0.65 + max(0.0, math.cos(a)) * 0.22)
        cm = vert_crumb_weight[r_idx][v_idx % n_l_seg]
        c = lerp_linear_rgb(crust, C_CRUMB, cm)
        return (c[0], c[1], c[2], 1.0)

    sb_bg.add_loft(loaf_rings, loaf_dummy, cap_start=True, cap_end=True, vert_rgba_fn=baguette_vert_color)
    all_objs.append(sb_bg.to_object("prop_baguette_head", pivot_three=HEAD_PIVOT, material=prop_mat, parent=root))

    # Bake local smooth-normal self-AO per prop (skipping transparent glass lenses so they stay crystal-bright!)
    ao_mins, ao_maxs = [], []
    for obj in all_objs:
        if obj in glass_objs:
            continue
        air_passes = 1 if obj.name in ("prop_baguette_head", "prop_blue_beanie_head", "prop_black_pen_head") else 0
        mn, mx = paint_and_bake_smooth_point_ao(
            targets=[(obj, None, air_passes)],
            occluder_objects=[obj],
            min_ao=0.80,
            max_dist=0.20,
            ground_z=None,
            ao_strength=0.45,
        )
        ao_mins.append(mn)
        ao_maxs.append(mx)

    tris = count_scene_triangles(all_objs)
    size_bytes = export_glb(OUT_DIR / "westie-props.glb")
    return {
        "tris": tris,
        "bytes": size_bytes,
        "ao_min": round(min(ao_mins), 3),
        "ao_max": round(max(ao_maxs), 3),
    }


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    rebuild_legacy_base = "--rebuild-legacy-base" in argv

    if rebuild_legacy_base:
        w_stats, surface_bvhs = build_westie_base_glb()
    else:
        w_stats, surface_bvhs = load_westie_base_bvhs(OUT_DIR / "westie-base.glb")

    p_stats = build_westie_props_glb(surface_bvhs)

    studio_path = OUT_DIR / "studio-av.glb"
    studio_bytes = studio_path.stat().st_size if studio_path.exists() else 0

    print("=== ORCAMILY v0.3 SCULPTED WESTIE & BVH-FITTED V3 PROPS SUMMARY ===")
    print(
        f"  {'westie-base.glb':18s} | {int(w_stats['tris']):6d} tris | {int(w_stats['bytes']) / 1024.0:6.1f} KiB | "
        f"{'(rebuilt legacy)' if rebuild_legacy_base else '(preserved baked)'} | "
        f"head/torso = {w_stats['head_width']:.3f} / {w_stats['torso_width']:.3f} ({w_stats['head_to_torso_ratio']:.2f}x)"
    )
    print(
        f"  {'westie-props.glb':18s} | {int(p_stats['tris']):6d} tris | {int(p_stats['bytes']) / 1024.0:6.1f} KiB | "
        f"AO [{p_stats['ao_min']:.2f} .. {p_stats['ao_max']:.2f}]"
    )
    if studio_bytes > 0:
        print(f"  {'studio-av.glb':18s} | (preserved) | {studio_bytes / 1024.0:6.1f} KiB")

    assert 16000 <= int(w_stats["tris"]) <= 22000, f"westie-base.glb tris {w_stats['tris']} outside 16000..22000 target!"
    assert 6000 <= int(p_stats["tris"]) <= 15000, f"westie-props.glb tris {p_stats['tris']} outside 6000..15000 target!"
    assert int(w_stats["bytes"]) < 950 * 1024, "westie-base.glb exceeds 950 KiB budget!"
    assert int(p_stats["bytes"]) < 800 * 1024, "westie-props.glb exceeds 800 KiB budget!"

    total_kb = (int(w_stats["bytes"]) + int(p_stats["bytes"]) + studio_bytes) / 1024.0
    print(f"  TOTAL GLB ASSETS   | {total_kb:6.1f} KiB (budget <= 2560 KiB)")
    assert total_kb <= 2560.0, "Total GLB assets exceed 2.5 MiB!"


if __name__ == "__main__":
    main()
