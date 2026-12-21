// Forward kinematics of one glove hand. Pure math, no three.js, so it runs under node for the test.
// Matrices are 4x4, row-major, relative to the palm link.

function mul(a, ao, b, bo, out, oo) {
  for (let r = 0; r < 3; r++) {
    const a0 = a[ao + r * 4], a1 = a[ao + r * 4 + 1], a2 = a[ao + r * 4 + 2], a3 = a[ao + r * 4 + 3];
    out[oo + r * 4] = a0 * b[bo] + a1 * b[bo + 4] + a2 * b[bo + 8];
    out[oo + r * 4 + 1] = a0 * b[bo + 1] + a1 * b[bo + 5] + a2 * b[bo + 9];
    out[oo + r * 4 + 2] = a0 * b[bo + 2] + a1 * b[bo + 6] + a2 * b[bo + 10];
    out[oo + r * 4 + 3] = a0 * b[bo + 3] + a1 * b[bo + 7] + a2 * b[bo + 11] + a3;
  }
  out[oo + 12] = 0; out[oo + 13] = 0; out[oo + 14] = 0; out[oo + 15] = 1;
}

const R = new Float64Array(16), T = new Float64Array(16);

function axisAngle(axis, q, out) {
  const [x, y, z] = axis, c = Math.cos(q), s = Math.sin(q), C = 1 - c;
  out[0] = c + x * x * C; out[1] = x * y * C - z * s; out[2] = x * z * C + y * s; out[3] = 0;
  out[4] = y * x * C + z * s; out[5] = c + y * y * C; out[6] = y * z * C - x * s; out[7] = 0;
  out[8] = z * x * C - y * s; out[9] = z * y * C + x * s; out[10] = c + z * z * C; out[11] = 0;
  out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
}

/**
 * @param hand  glove.json hands[side]: links are listed parents first
 * @param q     joint angles in radians, in glove.json joint_names order (length 42)
 * @param out   optional Float64Array(links.length * 16)
 * @returns     link matrices relative to the palm, row-major
 */
export function fk(hand, q, out) {
  const L = hand.links;
  out = out || new Float64Array(L.length * 16);
  for (let i = 0; i < L.length; i++) {
    const l = L[i], o = i * 16;
    if (l.parent < 0) { for (let k = 0; k < 16; k++) out[o + k] = l.origin[k]; continue; }
    if (l.joint < 0) { mul(out, l.parent * 16, l.origin, 0, out, o); continue; }
    mul(out, l.parent * 16, l.origin, 0, T, 0);
    axisAngle(l.axis, q[l.joint], R);
    mul(T, 0, R, 0, out, o);
  }
  return out;
}
