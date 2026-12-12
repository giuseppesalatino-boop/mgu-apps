'use strict';
/**
 * The background's effect layer (GLSL ES 1.00): the whole 1920x720 base picture from an ETC2 RGB texture
 * (tools/etc2.py), opaque. An effect rather than an image layer because cluster-render keeps an image layer's
 * pixels as RGBA (5.5 MB) while the KOMBI's GPU reads the ETC2 texture compressed (0.7 MB).
 * u_gamma: 1 as drawn, 2.2 with the "colour fix" setting. Per pixel: one texture read.
 */
module.exports = `precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_base;
uniform float u_gamma;

void main() {
    gl_FragColor = vec4(pow(texture2D(u_base, v_uv).rgb, vec3(u_gamma)), 1.0);
}
`;
