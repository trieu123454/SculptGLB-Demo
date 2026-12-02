pub fn quat_normalize(q: [f32; 4]) -> [f32; 4] {
    let len = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    if len < 1e-8 {
        return [0.0, 0.0, 0.0, 1.0];
    }
    let inv = 1.0 / len;
    [q[0] * inv, q[1] * inv, q[2] * inv, q[3] * inv]
}

/// Shortest-arc Spherical Linear Interpolation (SLERP) between two quaternions [x, y, z, w].
pub fn quat_slerp(qa: [f32; 4], qb_in: [f32; 4], t_in: f32) -> [f32; 4] {
    let a = quat_normalize(qa);
    let mut b = quat_normalize(qb_in);
    let mut dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

    if dot < 0.0 {
        b = [-b[0], -b[1], -b[2], -b[3]];
        dot = -dot;
    }

    let t = t_in.clamp(0.0, 1.0);
    if dot > 0.9995 {
        return quat_normalize([
            a[0] + (b[0] - a[0]) * t,
            a[1] + (b[1] - a[1]) * t,
            a[2] + (b[2] - a[2]) * t,
            a[3] + (b[3] - a[3]) * t,
        ]);
    }

    let theta_0 = dot.clamp(-1.0, 1.0).acos();
    let theta = theta_0 * t;
    let sin_theta = theta.sin();
    let sin_theta_0 = theta_0.sin();
    let s0 = theta.cos() - dot * sin_theta / sin_theta_0;
    let s1 = sin_theta / sin_theta_0;

    quat_normalize([
        s0 * a[0] + s1 * b[0],
        s0 * a[1] + s1 * b[1],
        s0 * a[2] + s1 * b[2],
        s0 * a[3] + s1 * b[3],
    ])
}

#[inline]
fn vec3_sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

#[inline]
fn vec3_len(v: [f32; 3]) -> f32 {
    (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt()
}

#[inline]
fn vec3_norm(v: [f32; 3]) -> [f32; 3] {
    let l = vec3_len(v);
    if l < 1e-8 { [0.0, 1.0, 0.0] } else { [v[0] / l, v[1] / l, v[2] / l] }
}

#[inline]
fn vec3_cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// Analytical Two-Bone IK Solver (Law of Cosines + Pole Vector) keeping feet locked to floor.
/// Returns [mid_x, mid_y, mid_z, end_x, end_y, end_z, mid_bend_rad].
pub fn solve_two_bone_ik(
    root: [f32; 3],
    mid: [f32; 3],
    end: [f32; 3],
    target: [f32; 3],
    pole: [f32; 3],
) -> [f32; 7] {
    let l1 = vec3_len(vec3_sub(mid, root)).max(1e-4);
    let l2 = vec3_len(vec3_sub(end, mid)).max(1e-4);
    let to_target = vec3_sub(target, root);
    let raw_dist = vec3_len(to_target);

    let max_reach = (l1 + l2) * 0.999;
    let min_reach = (l1 - l2).abs() + 1e-4;
    let d = raw_dist.clamp(min_reach, max_reach);

    let dir = if raw_dist > 1e-6 { vec3_norm(to_target) } else { [0.0, -1.0, 0.0] };
    let cos_alpha = ((l1 * l1 + d * d - l2 * l2) / (2.0 * l1 * d)).clamp(-1.0, 1.0);
    let alpha = cos_alpha.acos();
    let cos_beta = ((l1 * l1 + l2 * l2 - d * d) / (2.0 * l1 * l2)).clamp(-1.0, 1.0);
    let bend_angle = std::f32::consts::PI - cos_beta.acos();

    let mut bend_normal = vec3_cross(dir, pole);
    if vec3_len(bend_normal) < 1e-5 {
        bend_normal = vec3_cross(dir, [1.0, 0.0, 0.0]);
    }
    bend_normal = vec3_norm(bend_normal);
    let ortho_pole = vec3_norm(vec3_cross(bend_normal, dir));

    let cos_a = alpha.cos();
    let sin_a = alpha.sin();
    let new_mid = [
        root[0] + (dir[0] * cos_a + ortho_pole[0] * sin_a) * l1,
        root[1] + (dir[1] * cos_a + ortho_pole[1] * sin_a) * l1,
        root[2] + (dir[2] * cos_a + ortho_pole[2] * sin_a) * l1,
    ];
    let clamped_end = [
        root[0] + dir[0] * d,
        root[1] + dir[1] * d,
        root[2] + dir[2] * d,
    ];

    [new_mid[0], new_mid[1], new_mid[2], clamped_end[0], clamped_end[1], clamped_end[2], bend_angle]
}

/// Computes corrected Hip Y height so neither foot sinks below floor_y (anti-ground-penetration).
pub fn clamp_foot_to_ground(hip_y: f32, left_foot_y: f32, right_foot_y: f32, floor_y: f32) -> f32 {
    let min_foot = left_foot_y.min(right_foot_y);
    if min_foot < floor_y {
        hip_y + (floor_y - min_foot)
    } else {
        hip_y
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_slerp_and_two_bone_ik() {
        let q = quat_slerp([0.0, 0.0, 0.0, 1.0], [0.0, 0.70710677, 0.0, 0.70710677], 0.5);
        let len = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
        assert!((len - 1.0).abs() < 1e-5);

        let solved = solve_two_bone_ik(
            [0.0, 1.0, 0.0],
            [0.0, 0.55, 0.0],
            [0.0, 0.1, 0.0],
            [0.0, 0.25, 0.35],
            [0.0, 0.0, 1.0],
        );
        assert!((solved[4] - 0.25).abs() < 0.02);
        assert!((clamp_foot_to_ground(0.9, -0.05, 0.1, 0.02) - 0.97).abs() < 1e-5);
    }
}
