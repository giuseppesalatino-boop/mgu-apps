'use strict';
/**
 * A bar's fill and its marker (GLSL ES 1.00), over the empty bar drawn in the base or a page texture: no picture is
 * sent when the value changes, only u_frac.
 *   u_size  layer size px     u_bar  the bar's rect in the layer (x, y, w, h) px
 *   u_frac  fill 0..1, < 0 = nothing          u_style 0 = strip bar (fuel / coolant), 1 = BC page bar (red past 90 %)
 *   u_red   1 = the whole fill red (fuel low, coolant hot)      u_gamma 1 or 2.2 (colour fix)
 * Per pixel: a few compares, no texture, no loop.
 */
module.exports = `precision mediump float;
varying vec2 v_uv;
uniform vec2 u_size;
uniform vec4 u_bar;
uniform float u_frac;
uniform float u_style;
uniform float u_red;
uniform float u_gamma;

void main() {
    vec2 p = v_uv * u_size;
    vec4 col = vec4(0.0);
    if (u_frac >= 0.0) {
        float fx = u_bar.x + u_frac * u_bar.z;
        float t = clamp((p.y - u_bar.y) / u_bar.w, 0.0, 1.0);
        bool inY = p.y >= u_bar.y + 1.0 && p.y <= u_bar.y + u_bar.w - 1.0;
        float cover = clamp(fx - p.x, 0.0, 1.0);
        if (inY && p.x >= u_bar.x + 1.0 && cover > 0.0) {
            vec3 c;
            if (u_style < 0.5) c = vec3(1.0) - t * vec3(0.278, 0.263, 0.247);
            else c = t < 0.5 ? mix(vec3(1.0), vec3(0.902, 0.910, 0.918), 2.0 * t) : mix(vec3(0.902, 0.910, 0.918), vec3(0.722, 0.737, 0.753), 2.0 * t - 1.0);
            if (u_red > 0.5 || (u_style > 0.5 && p.x > u_bar.x + 0.9 * u_bar.z)) c = vec3(1.0, 0.165, 0.122);
            col = vec4(c, cover);
        }
        float mw = u_style < 0.5 ? 1.5 : 2.0, mh = u_style < 0.5 ? 4.0 : 5.0;
        if (abs(p.x - fx) <= mw && p.y >= u_bar.y - mh && p.y <= u_bar.y + u_bar.w + mh) col = vec4(1.0);
    }
    gl_FragColor = vec4(pow(col.rgb, vec3(u_gamma)), col.a);
}
`;
