'use strict';
/**
 * The rev counter's one effect layer (GLSL ES 1.00, cluster-render "effect"): over the dial's box it shows the lit
 * picture of the band (u_lit, made by tools/export.js from the preview) from the band's start up to the needle, and
 * the needle with its red halo. Everything else is transparent: the unlit dial is in the base picture under it.
 * Per pixel: one texture read, one atan, a few multiplies. No loops (KOMBI load: tools/shader_budget.js).
 *
 *   u_size   layer size px            u_c     dial centre in the layer, px
 *   u_r      (inner, outer) band radii u_a    (band start, lit span, needle angle) in radians, canvas convention
 *                                              (0 = +x, clockwise, y down); lit span < 0: nothing lit
 *   u_tint   rgb + amount: the band's colour near the shift point (yellow, red; dark red on the flash's off half)
 *   u_needle 1 = draw the needle
 *   u_gamma  1 as drawn, 2.2 with the "colour fix" setting
 * Straight alpha out, as the image layers.
 */
module.exports = `precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_lit;
uniform vec2 u_size;
uniform vec2 u_c;
uniform vec2 u_r;
uniform vec3 u_a;
uniform vec4 u_tint;
uniform float u_needle;
uniform float u_gamma;
const float TAU = 6.2831853;

void main() {
    vec2 p = v_uv * u_size - u_c;
    float r = length(p);
    vec4 col = vec4(0.0);
    if (u_a.y >= 0.0 && r >= u_r.x && r <= u_r.y + 0.5) {
        float off = mod(atan(p.y, p.x) - u_a.x + 2.0 * TAU, TAU);
        if (off <= u_a.y) {
            col = texture2D(u_lit, v_uv);
            float L = dot(col.rgb, vec3(0.299, 0.587, 0.114));
            float band = smoothstep(0.35, 0.5, L) * u_tint.a;
            col.rgb = mix(col.rgb, u_tint.rgb * (0.35 + 0.65 * L), band);
        }
    }
    if (u_needle > 0.5) {
        vec2 d = vec2(cos(u_a.z), sin(u_a.z));
        float t = dot(p, d);
        float s = abs(p.x * d.y - p.y * d.x);
        float lo = u_r.x - 6.0, hi = u_r.y + 6.0;
        float along = t < lo ? lo - t : (t > hi ? t - hi : 0.0);
        float dist = length(vec2(along, s));
        float halo = 0.55 * exp(-dist * dist / 180.0);
        float blade = clamp(4.5 - dist, 0.0, 1.0);
        vec3 red = vec3(1.0, 0.165, 0.12);
        float a = blade + halo * (1.0 - blade);
        if (a > 0.0) {
            vec3 n = (red * blade + vec3(1.0, 0.16, 0.12) * halo * (1.0 - blade)) / a;
            float oa = a + col.a * (1.0 - a);
            col.rgb = (n * a + col.rgb * col.a * (1.0 - a)) / max(oa, 0.001);
            col.a = oa;
        }
    }
    gl_FragColor = vec4(pow(col.rgb, vec3(u_gamma)), col.a);
}
`;
