'use strict';
/**
 * A texture as it is (GLSL ES 1.00): a BC page's fixed parts (ETC2 RGBA, or RGBA when the service takes no ETC2),
 * straight alpha. u_gamma 1 = as drawn; 2.2 = the "colour fix" setting (a panel that shows our colours lighter).
 * Per pixel: one texture read.
 */
module.exports = `precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform float u_gamma;

void main() {
    vec4 c = texture2D(u_tex, v_uv);
    gl_FragColor = vec4(pow(c.rgb, vec3(u_gamma)), c.a);
}
`;
