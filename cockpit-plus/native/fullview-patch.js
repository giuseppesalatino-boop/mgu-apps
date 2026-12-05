#!/usr/bin/env node
/**
 * Applies deterministic FullView (1632x720) & Cockpit+ ecosystem patches to pinned
 * upstream open-source trees (`robertnisipeanu/idrive-apps` & `robertnisipeanu/mgu-store`)
 * during cloud CI/Release builds so the repository stays compact (<100 files) while
 * compiling authentic GPL-3.0 / MPL-2.0 native MGU binaries.
 *
 * Usage:
 *   node native/fullview-patch.js --idrive-apps <dir> [--mgu-store <dir>]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const UPSTREAM_PINS = {
  idriveAppsRepo: 'robertnisipeanu/idrive-apps',
  idriveAppsCommit: 'aad627b0f4eb2e185971cb8d7adbf7e6b1021a1e',
  mguStoreRepo: 'robertnisipeanu/mgu-store',
  mguStoreCommit: '37702a880f1ed5fd346f4c944127fb276920be9c',
  clusterRenderVersion: '2.9.9',
  wazeOnClusterVersion: '2.9.5',
  robertnWazeAppVersion: '0.6.17',
  mguRenderVersion: '0.6.26'
};

function replaceExactOrThrow(text, target, replacement, label) {
  if (text.indexOf(target) === -1) {
    throw new Error('fullview-patch: expected snippet not found in ' + label);
  }
  return text.split(target).join(replacement);
}

function setIniLine(text, key, newValue) {
  const re = new RegExp('^(' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=).*$', 'm');
  if (!re.test(text)) {
    throw new Error('fullview-patch: INI key not found: ' + key);
  }
  return text.replace(re, '$1 ' + newValue);
}

function patchMapGeometry(crDir) {
  const hPath = path.join(crDir, 'kit', 'map_geometry.h');
  const cppPath = path.join(crDir, 'kit', 'map_geometry.cpp');

  let hText = fs.readFileSync(hPath, 'utf8');
  if (hText.indexOf('kMaxMapTexWidth') === -1) {
    hText = replaceExactOrThrow(
      hText,
      'constexpr uint32_t kMapAreaHeight = 480;',
      'constexpr uint32_t kMapAreaHeight = 480;\nconstexpr uint32_t kMaxMapTexWidth = 1632;\nconstexpr uint32_t kMaxMapTexHeight = 720;',
      'kit/map_geometry.h'
    );
    fs.writeFileSync(hPath, hText, 'utf8');
  }

  let cppText = fs.readFileSync(cppPath, 'utf8');
  if (cppText.indexOf('kMaxMapTexWidth') === -1) {
    cppText = replaceExactOrThrow(
      cppText,
      'if (tex_w > kMapAreaWidth || tex_h > kMapAreaHeight)\n        return "texture larger than the 1088x480 map area";',
      'if (tex_w > kMaxMapTexWidth || tex_h > kMaxMapTexHeight)\n        return "texture larger than 1632x720";',
      'kit/map_geometry.cpp'
    );
    fs.writeFileSync(cppPath, cppText, 'utf8');
  }
}

const MASK_VIDEO_SHADERS_CPP = [
  'const char *const kMaskAtlasFragmentShader = R"(#version 100',
  'precision highp float;',
  'uniform sampler2D u_image;',
  'uniform vec2 u_size;',
  'uniform float u_opacity;',
  'uniform vec4 u_mask;',
  'uniform vec2 u_mask_sz;',
  'varying vec2 v_uv;',
  'float smin_m(float a, float b, float k) {',
  '    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);',
  '    return mix(b, a, h) - k * h * (1.0 - h);',
  '}',
  'void main() {',
  '    vec2 l = v_uv * u_size;',
  '    float th = u_size.y * 1.5;',
  '    vec2 c = clamp(vec2(l.x * 0.5 + 0.25, l.y * 0.5), vec2(0.5), u_size * 0.5 - 0.5);',
  '    float y = texture2D(u_image, vec2(v_uv.x, clamp(l.y, 0.5, u_size.y - 0.5) / th)).r;',
  '    float u = texture2D(u_image, vec2(c.x / u_size.x, (u_size.y + c.y) / th)).r - 128.0 / 255.0;',
  '    float v = texture2D(u_image, vec2((u_size.x * 0.5 + c.x) / u_size.x, (u_size.y + c.y) / th)).r - 128.0 / 255.0;',
  '    vec3 rgb = vec3(y + 1.402 * v, y - 0.344136 * u - 0.714136 * v, y + 1.772 * u);',
  '    float ma = 1.0;',
  '    if (u_mask.x > 0.5) {',
  '        float wx = u_mask.z + v_uv.x * u_mask_sz.x;',
  '        float wy = u_mask.w + v_uv.y * u_mask_sz.y;',
  '        float ax = abs(wx - 960.0);',
  '        float fPx = clamp(u_mask.y > 1.0 ? u_mask.y : 52.0, 28.0, 160.0);',
  '        if (u_mask.x < 1.5) {',
  '            if (ax < 620.0 - fPx * 1.4 && wy > 112.0 + fPx * 1.2 && wy < 598.0 - fPx) {',
  '                ma = 1.0;',
  '            } else {',
  '                float halfW;',
  '                float invSec;',
  '                if (wy <= 360.0) {',
  '                    float u = clamp((360.0 - wy) * (1.0 / 237.0), 0.0, 1.4);',
  '                    halfW = 808.0 + u * (-42.11 + u * (-230.84 + u * (172.68 - 157.64 * u)));',
  '                    invSec = clamp(0.9935 + u * (-0.4654 - 0.1617 * u), 0.25, 1.0);',
  '                } else {',
  '                    float v = clamp((wy - 360.0) * (1.0 / 239.0), 0.0, 1.4);',
  '                    halfW = 808.0 + v * (-30.44 + v * (-144.06 + 18.44 * v));',
  '                    invSec = clamp(1.0045 + v * (-0.3488 + 0.0061 * v), 0.60, 1.0);',
  '                }',
  '                float sdSide = (ax - halfW) * invSec;',
  '                float tTop = clamp(ax * (1.0 / 560.0), 0.0, 1.4);',
  '                float topY = 86.0 + 26.0 * tTop * tTop;',
  '                float sdTop = topY - wy;',
  '                float tBot = clamp(ax * (1.0 / 560.0), 0.0, 1.0);',
  '                float botY = 606.0 - 8.0 * tBot * tBot;',
  '                float sdBot = wy - botY;',
  '                float luma = dot(rgb, vec3(0.299, 0.587, 0.114));',
  '                float dayBoost = smoothstep(0.60, 0.90, luma);',
  '                float fSide = fPx * (1.0 + 0.35 * dayBoost);',
  '                float fTop = clamp(fPx * (0.85 + 0.25 * dayBoost), 24.0, 92.0);',
  '                float fBot = clamp(fPx * 0.85, 28.0, 64.0);',
  '                float nd = -smin_m(-(sdSide / fSide), -(sdTop / fTop), 0.45);',
  '                nd = -smin_m(-nd, -(sdBot / fBot), 0.45);',
  '                ma = 1.0 - smoothstep(-1.0, 0.0, nd);',
  '                ma = ma * (1.0 - 0.35 * dayBoost * (1.0 - ma));',
  '            }',
  '        } else {',
  '            float dy = (wy - 360.0) / 248.0;',
  '            float sdTop = 112.0 - wy;',
  '            float sdBot = wy - 608.0;',
  '            float fC = clamp(fPx * 0.85, 24.0, 88.0);',
  '            float aDy = sqrt(dy * dy + 0.025);',
  '            float halfW = 560.0 - 220.0 * aDy;',
  '            float dHalf = (-220.0 * (dy / aDy)) / 248.0;',
  '            float sdSide = (ax - halfW) / sqrt(1.0 + dHalf * dHalf);',
  '            float sd = -smin_m(-sdSide, -sdTop, 30.0);',
  '            sd = -smin_m(-sd, -sdBot, 30.0);',
  '            ma = 1.0 - smoothstep(-fC, 0.0, sd);',
  '        }',
  '        if (ma <= 0.002) discard;',
  '    }',
  '    gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), u_opacity * ma);',
  '})";',
  '',
  'const char *const kMaskBlockFragmentShader = R"(#version 100',
  'precision highp float;',
  'uniform sampler2D u_image;',
  'uniform vec2 u_size;',
  'uniform float u_opacity;',
  'uniform vec4 u_mask;',
  'uniform vec2 u_mask_sz;',
  'varying vec2 v_uv;',
  'float byte_of(float s) { return floor(s * 255.0 + 0.5); }',
  'float smin_m(float a, float b, float k) {',
  '    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);',
  '    return mix(b, a, h) - k * h * (1.0 - h);',
  '}',
  'vec3 rgb565(float lo, float hi) {',
  '    float v = hi * 256.0 + lo;',
  '    float r = floor(v / 2048.0);',
  '    float g = floor(mod(v, 2048.0) / 32.0);',
  '    float b = mod(v, 32.0);',
  '    return vec3(r / 31.0, g / 63.0, b / 31.0);',
  '}',
  'void main() {',
  '    vec2 p = clamp(floor(v_uv * u_size), vec2(0.0), u_size - 1.0);',
  '    vec2 blk = floor(p / 4.0);',
  '    vec2 q = p - blk * 4.0;',
  '    vec2 tex = vec2(u_size.x * 0.5, u_size.y * 0.25);',
  '    vec4 e = texture2D(u_image, vec2(blk.x * 2.0 + 0.5, blk.y + 0.5) / tex);',
  '    vec4 s = texture2D(u_image, vec2(blk.x * 2.0 + 1.5, blk.y + 0.5) / tex);',
  '    vec3 c0 = rgb565(byte_of(e.r), byte_of(e.g));',
  '    vec3 c1 = rgb565(byte_of(e.b), byte_of(e.a));',
  '    float row = byte_of(q.y < 1.0 ? s.r : q.y < 2.0 ? s.g : q.y < 3.0 ? s.b : s.a);',
  '    float div = q.x < 1.0 ? 1.0 : q.x < 2.0 ? 4.0 : q.x < 3.0 ? 16.0 : 64.0;',
  '    float sel = mod(floor(row / div), 4.0);',
  '    vec3 c = sel < 0.5 ? c0 : sel < 1.5 ? c1 : sel < 2.5 ? (2.0 * c0 + c1) / 3.0 : (c0 + 2.0 * c1) / 3.0;',
  '    float ma = 1.0;',
  '    if (u_mask.x > 0.5) {',
  '        float wx = u_mask.z + v_uv.x * u_mask_sz.x;',
  '        float wy = u_mask.w + v_uv.y * u_mask_sz.y;',
  '        float ax = abs(wx - 960.0);',
  '        float fPx = clamp(u_mask.y > 1.0 ? u_mask.y : 52.0, 28.0, 160.0);',
  '        if (u_mask.x < 1.5) {',
  '            if (ax < 620.0 - fPx * 1.4 && wy > 112.0 + fPx * 1.2 && wy < 598.0 - fPx) {',
  '                ma = 1.0;',
  '            } else {',
  '                float halfW;',
  '                float invSec;',
  '                if (wy <= 360.0) {',
  '                    float u = clamp((360.0 - wy) * (1.0 / 237.0), 0.0, 1.4);',
  '                    halfW = 808.0 + u * (-42.11 + u * (-230.84 + u * (172.68 - 157.64 * u)));',
  '                    invSec = clamp(0.9935 + u * (-0.4654 - 0.1617 * u), 0.25, 1.0);',
  '                } else {',
  '                    float v = clamp((wy - 360.0) * (1.0 / 239.0), 0.0, 1.4);',
  '                    halfW = 808.0 + v * (-30.44 + v * (-144.06 + 18.44 * v));',
  '                    invSec = clamp(1.0045 + v * (-0.3488 + 0.0061 * v), 0.60, 1.0);',
  '                }',
  '                float sdSide = (ax - halfW) * invSec;',
  '                float tTop = clamp(ax * (1.0 / 560.0), 0.0, 1.4);',
  '                float topY = 86.0 + 26.0 * tTop * tTop;',
  '                float sdTop = topY - wy;',
  '                float tBot = clamp(ax * (1.0 / 560.0), 0.0, 1.0);',
  '                float botY = 606.0 - 8.0 * tBot * tBot;',
  '                float sdBot = wy - botY;',
  '                float luma = dot(c, vec3(0.299, 0.587, 0.114));',
  '                float dayBoost = smoothstep(0.60, 0.90, luma);',
  '                float fSide = fPx * (1.0 + 0.35 * dayBoost);',
  '                float fTop = clamp(fPx * (0.85 + 0.25 * dayBoost), 24.0, 92.0);',
  '                float fBot = clamp(fPx * 0.85, 28.0, 64.0);',
  '                float nd = -smin_m(-(sdSide / fSide), -(sdTop / fTop), 0.45);',
  '                nd = -smin_m(-nd, -(sdBot / fBot), 0.45);',
  '                ma = 1.0 - smoothstep(-1.0, 0.0, nd);',
  '                ma = ma * (1.0 - 0.35 * dayBoost * (1.0 - ma));',
  '            }',
  '        } else {',
  '            float dy = (wy - 360.0) / 248.0;',
  '            float sdTop = 112.0 - wy;',
  '            float sdBot = wy - 608.0;',
  '            float fC = clamp(fPx * 0.85, 24.0, 88.0);',
  '            float aDy = sqrt(dy * dy + 0.025);',
  '            float halfW = 560.0 - 220.0 * aDy;',
  '            float dHalf = (-220.0 * (dy / aDy)) / 248.0;',
  '            float sdSide = (ax - halfW) / sqrt(1.0 + dHalf * dHalf);',
  '            float sd = -smin_m(-sdSide, -sdTop, 30.0);',
  '            sd = -smin_m(-sd, -sdBot, 30.0);',
  '            ma = 1.0 - smoothstep(-fC, 0.0, sd);',
  '        }',
  '        if (ma <= 0.002) discard;',
  '    }',
  '    gl_FragColor = vec4(c, u_opacity * ma);',
  '})";',
  ''
].join('\n');

function patchHostVideoMask(crDir) {
  // Keep kit/yuv_atlas.cpp and kit/block_pack.cpp 100% untouched so upstream TraceGpu
  // golden shader/call hashes match byte-for-byte; lazily compile dedicated mask shaders
  // only when a host requests mask_mode > 0 (matching Compositor::edge_effects()).

  // 1. src/video_layer.h: mask_mode & mask_feather + dedicated mask shaders + set_mask()
  const vlHPath = path.join(crDir, 'src', 'video_layer.h');
  let vlH = fs.readFileSync(vlHPath, 'utf8');
  if (vlH.indexOf('kMaskAtlasFragmentShader') === -1) {
    vlH = replaceExactOrThrow(
      vlH,
      [
        'struct VideoEdge {',
        '    uint32_t top = 0, bottom = 0, fade = 0, dim = 0, blur = 0;',
        '    bool on() const { return top || bottom; }',
        '    bool operator==(const VideoEdge &o) const',
        '    {',
        '        return top == o.top && bottom == o.bottom && fade == o.fade && dim == o.dim && blur == o.blur;',
        '    }',
        '    bool operator!=(const VideoEdge &o) const { return !(*this == o); }',
        '};'
      ].join('\n'),
      [
        'struct VideoEdge {',
        '    uint32_t top = 0, bottom = 0, fade = 0, dim = 0, blur = 0, mask_mode = 0, mask_feather = 52;',
        '    bool on() const { return top || bottom; }',
        '    bool has_mask() const { return mask_mode > 0; }',
        '    bool any() const { return on() || has_mask(); }',
        '    bool operator==(const VideoEdge &o) const',
        '    {',
        '        return top == o.top && bottom == o.bottom && fade == o.fade && dim == o.dim && blur == o.blur &&',
        '               mask_mode == o.mask_mode && mask_feather == o.mask_feather;',
        '    }',
        '    bool operator!=(const VideoEdge &o) const { return !(*this == o); }',
        '};'
      ].join('\n'),
      'src/video_layer.h VideoEdge'
    );
    vlH = replaceExactOrThrow(
      vlH,
      'extern const char *const kEdgeAtlasFragmentShader;\nextern const char *const kEdgeBlockFragmentShader;',
      'extern const char *const kEdgeAtlasFragmentShader;\nextern const char *const kEdgeBlockFragmentShader;\nextern const char *const kMaskAtlasFragmentShader;\nextern const char *const kMaskBlockFragmentShader;',
      'src/video_layer.h mask shader decls'
    );
    vlH = replaceExactOrThrow(
      vlH,
      'bool set_edge(const VideoEdge &e, int atlas_effect, int block_effect);',
      'bool set_edge(const VideoEdge &e, int atlas_effect, int block_effect, int mask_atlas = 0, int mask_block = 0);',
      'src/video_layer.h set_edge decl'
    );
    vlH = replaceExactOrThrow(
      vlH,
      '    void make_edge_quads();\n    void drop_edge_quads();',
      '    void make_edge_quads();\n    void drop_edge_quads();\n    int mask_fx_[2] = {0, 0};\n    bool masked_quads_ = false;\n    void set_mask();',
      'src/video_layer.h set_mask'
    );
    fs.writeFileSync(vlHPath, vlH, 'utf8');
  }

  // 2. src/video_layer.cpp: define mask shaders, swap quads lazily on mask_mode > 0, skip occlude() when masked
  const vlCppPath = path.join(crDir, 'src', 'video_layer.cpp');
  let vlCpp = fs.readFileSync(vlCppPath, 'utf8');
  if (vlCpp.indexOf('kMaskAtlasFragmentShader') === -1) {
    vlCpp = replaceExactOrThrow(
      vlCpp,
      'VideoLayer::VideoLayer(uint32_t id, int target, uint64_t seq, crk::UploadPacer &pacer, int atlas_effect,',
      MASK_VIDEO_SHADERS_CPP + '\nVideoLayer::VideoLayer(uint32_t id, int target, uint64_t seq, crk::UploadPacer &pacer, int atlas_effect,',
      'src/video_layer.cpp mask shaders'
    );
    vlCpp = replaceExactOrThrow(
      vlCpp,
      'if (g_ && s.drawn && opaque_ && s.opacity * s.fade >= 1.0f && !s.turned)',
      'if (g_ && s.drawn && opaque_ && s.opacity * s.fade >= 1.0f && !s.turned && !edge_.has_mask())',
      'src/video_layer.cpp occlude'
    );
    vlCpp = replaceExactOrThrow(
      vlCpp,
      [
        'bool VideoLayer::make_atlas_quads(Graph *g)',
        '{',
        '    const float size[2] = {(float)p_.w, (float)p_.h}, zero = 0.0f;',
        '    atlas_quad_ = g->quad(atlas_effect_, drawn_params().rect);',
        '    return atlas_quad_ && g->turn(atlas_quad_, drawn_params().turn()) && g->texture(atlas_quad_, "u_image", atlas_buf_) &&',
        '           g->uniform(atlas_quad_, "u_size", size, 2) && g->uniform(atlas_quad_, "u_opacity", &zero, 1) &&',
        '           g->show(atlas_quad_, false) && g->order(atlas_quad_, order_);',
        '}',
        '',
        'bool VideoLayer::make_block_quads(Graph *g)',
        '{',
        '    const float size[2] = {(float)p_.w, (float)p_.h}, zero = 0.0f;',
        '    block_quad_ = g->quad(block_effect_, drawn_params().rect);',
        '    return block_quad_ && g->turn(block_quad_, drawn_params().turn()) && g->texture(block_quad_, "u_image", block_buf_[0]) &&',
        '           g->uniform(block_quad_, "u_size", size, 2) && g->uniform(block_quad_, "u_opacity", &zero, 1) &&',
        '           g->show(block_quad_, false) && g->order(block_quad_, order_ + 1);',
        '}',
        '',
        'void VideoLayer::drop_quads()',
        '{',
        '    if (atlas_quad_) g_->drop_quad(atlas_quad_);',
        '    if (block_quad_) g_->drop_quad(block_quad_);',
        '    drop_edge_quads();',
        '}',
        '',
        'bool VideoLayer::set_edge(const VideoEdge &e, int atlas_effect, int block_effect)',
        '{',
        '    if (e == edge_ && (!e.on() || (atlas_effect == edge_fx_[0] && block_effect == edge_fx_[1])))',
        '        return false;',
        '    edge_ = e;',
        '    edge_fx_[0] = atlas_effect;',
        '    edge_fx_[1] = block_effect;',
        '    if (g_) {',
        '        drop_edge_quads();',
        '        make_edge_quads();',
        '    }',
        '    return true;',
        '}'
      ].join('\n'),
      [
        'bool VideoLayer::make_atlas_quads(Graph *g)',
        '{',
        '    const Rect r = drawn_params().rect;',
        '    const float size[2] = {(float)p_.w, (float)p_.h}, zero = 0.0f;',
        '    const bool masked = edge_.has_mask() && mask_fx_[0] && (!p_.pan_blocks || mask_fx_[1]);',
        '    atlas_quad_ = g->quad(masked ? mask_fx_[0] : atlas_effect_, r);',
        '    bool ok = atlas_quad_ && g->turn(atlas_quad_, drawn_params().turn()) && g->texture(atlas_quad_, "u_image", atlas_buf_) &&',
        '              g->uniform(atlas_quad_, "u_size", size, 2) && g->uniform(atlas_quad_, "u_opacity", &zero, 1) &&',
        '              g->show(atlas_quad_, false) && g->order(atlas_quad_, order_);',
        '    if (ok && masked) {',
        '        const float mask[4] = {(float)edge_.mask_mode, (float)edge_.mask_feather, (float)r.x, (float)r.y};',
        '        const float mask_sz[2] = {(float)r.w, (float)r.h};',
        '        ok = g->uniform(atlas_quad_, "u_mask", mask, 4) && g->uniform(atlas_quad_, "u_mask_sz", mask_sz, 2);',
        '    }',
        '    masked_quads_ = ok && masked;',
        '    return ok;',
        '}',
        '',
        'bool VideoLayer::make_block_quads(Graph *g)',
        '{',
        '    const Rect r = drawn_params().rect;',
        '    const float size[2] = {(float)p_.w, (float)p_.h}, zero = 0.0f;',
        '    const bool masked = edge_.has_mask() && mask_fx_[0] && mask_fx_[1];',
        '    block_quad_ = g->quad(masked ? mask_fx_[1] : block_effect_, r);',
        '    bool ok = block_quad_ && g->turn(block_quad_, drawn_params().turn()) && g->texture(block_quad_, "u_image", block_buf_[0]) &&',
        '              g->uniform(block_quad_, "u_size", size, 2) && g->uniform(block_quad_, "u_opacity", &zero, 1) &&',
        '              g->show(block_quad_, false) && g->order(block_quad_, order_ + 1);',
        '    if (ok && masked) {',
        '        const float mask[4] = {(float)edge_.mask_mode, (float)edge_.mask_feather, (float)r.x, (float)r.y};',
        '        const float mask_sz[2] = {(float)r.w, (float)r.h};',
        '        ok = g->uniform(block_quad_, "u_mask", mask, 4) && g->uniform(block_quad_, "u_mask_sz", mask_sz, 2);',
        '    }',
        '    return ok;',
        '}',
        '',
        'void VideoLayer::set_mask()',
        '{',
        '    if (!g_ || !atlas_quad_ || !masked_quads_)',
        '        return;',
        '    const Rect r = drawn_params().rect;',
        '    const float mask[4] = {(float)edge_.mask_mode, (float)edge_.mask_feather, (float)r.x, (float)r.y};',
        '    const float mask_sz[2] = {(float)r.w, (float)r.h};',
        '    g_->uniform(atlas_quad_, "u_mask", mask, 4);',
        '    g_->uniform(atlas_quad_, "u_mask_sz", mask_sz, 2);',
        '    if (block_quad_) {',
        '        g_->uniform(block_quad_, "u_mask", mask, 4);',
        '        g_->uniform(block_quad_, "u_mask_sz", mask_sz, 2);',
        '    }',
        '}',
        '',
        'void VideoLayer::drop_quads()',
        '{',
        '    if (atlas_quad_) g_->drop_quad(atlas_quad_);',
        '    if (block_quad_) g_->drop_quad(block_quad_);',
        '    drop_edge_quads();',
        '}',
        '',
        'bool VideoLayer::set_edge(const VideoEdge &e, int atlas_effect, int block_effect, int mask_atlas, int mask_block)',
        '{',
        '    if (e == edge_ && (!e.on() || (atlas_effect == edge_fx_[0] && block_effect == edge_fx_[1])) &&',
        '        (!e.has_mask() || (mask_atlas == mask_fx_[0] && mask_block == mask_fx_[1])))',
        '        return false;',
        '    edge_ = e;',
        '    edge_fx_[0] = atlas_effect;',
        '    edge_fx_[1] = block_effect;',
        '    mask_fx_[0] = mask_atlas;',
        '    mask_fx_[1] = mask_block;',
        '    if (g_) {',
        '        const bool want_mask = edge_.has_mask() && mask_fx_[0] && (!p_.pan_blocks || mask_fx_[1]);',
        '        if (want_mask != masked_quads_ && atlas_quad_) {',
        '            g_->drop_quad(atlas_quad_);',
        '            atlas_quad_ = 0;',
        '            if (block_quad_) {',
        '                g_->drop_quad(block_quad_);',
        '                block_quad_ = 0;',
        '            }',
        '            make_atlas_quads(g_);',
        '            if (p_.pan_blocks && block_buf_[0]) {',
        '                make_block_quads(g_);',
        '                if (block_quad_ && block_bank_)',
        '                    g_->texture(block_quad_, "u_image", block_buf_[block_bank_]);',
        '            }',
        '            show_quads(blocks_shown_);',
        '            set_opacity();',
        '        } else if (masked_quads_) {',
        '            set_mask();',
        '        }',
        '        drop_edge_quads();',
        '        make_edge_quads();',
        '    }',
        '    return true;',
        '}'
      ].join('\n'),
      'src/video_layer.cpp quads/set_edge'
    );
    vlCpp = replaceExactOrThrow(
      vlCpp,
      '    blocks_shown_ = parked_ = false;',
      '    blocks_shown_ = parked_ = masked_quads_ = false;',
      'src/video_layer.cpp detach'
    );
    vlCpp = replaceExactOrThrow(
      vlCpp,
      '    if (edge_.on() && drawn_params().rect != edge_at_) {   /* the edge\'s quads and blur follow the rect */\n        drop_edge_quads();\n        make_edge_quads();\n    }\n    set_opacity();',
      '    if (edge_.on() && drawn_params().rect != edge_at_) {   /* the edge\'s quads and blur follow the rect */\n        drop_edge_quads();\n        make_edge_quads();\n    }\n    set_mask();\n    set_opacity();',
      'src/video_layer.cpp place'
    );
    fs.writeFileSync(vlCppPath, vlCpp, 'utf8');
  }

  // 3. src/compositor.h: lazy mask_fx_[2] & mask_effects() declaration
  const compHPath = path.join(crDir, 'src', 'compositor.h');
  let compH = fs.readFileSync(compHPath, 'utf8');
  if (compH.indexOf('mask_effects()') === -1) {
    compH = replaceExactOrThrow(
      compH,
      '    int edge_fx_[2] = {0, 0};   /* kEdgeAtlasFragmentShader, kEdgeBlockFragmentShader; 0: no edges */\n    bool edge_tried_ = false;\n    bool edge_effects();',
      '    int edge_fx_[2] = {0, 0};   /* kEdgeAtlasFragmentShader, kEdgeBlockFragmentShader; 0: no edges */\n    bool edge_tried_ = false;\n    bool edge_effects();\n    int mask_fx_[2] = {0, 0};\n    bool mask_tried_ = false;\n    bool mask_effects();',
      'src/compositor.h mask_effects'
    );
    fs.writeFileSync(compHPath, compH, 'utf8');
  }

  // 4. src/compositor.cpp: lazy mask_effects() compile/drop & propagate mask_mode/mask_feather
  const compPath = path.join(crDir, 'src', 'compositor.cpp');
  let comp = fs.readFileSync(compPath, 'utf8');
  if (comp.indexOf('Compositor::mask_effects()') === -1) {
    comp = replaceExactOrThrow(
      comp,
      '    for (int fx : edge_fx_)\n        if (fx) gpu_->drop_effect(fx);',
      '    for (int fx : edge_fx_)\n        if (fx) gpu_->drop_effect(fx);\n    for (int fx : mask_fx_)\n        if (fx) gpu_->drop_effect(fx);',
      'src/compositor.cpp dtor'
    );
    comp = replaceExactOrThrow(
      comp,
      '    return edge_fx_[0] != 0;\n}',
      [
        '    return edge_fx_[0] != 0;',
        '}',
        '',
        'bool Compositor::mask_effects()',
        '{',
        '    if (!mask_tried_) {',
        '        mask_tried_ = true;',
        '        std::string why;',
        '        if (!(mask_fx_[0] = gpu_->effect(kQuadVertexShader, kMaskAtlasFragmentShader, &why)))',
        '            log_warn("compositor: no mask for hosts: %s", why.c_str());',
        '        else if (!(mask_fx_[1] = gpu_->effect(kQuadVertexShader, kMaskBlockFragmentShader, &why)))',
        '            log_warn("compositor: no mask for hosts\' packed videos: %s", why.c_str());',
        '    }',
        '    return mask_fx_[0] != 0 && mask_fx_[1] != 0;',
        '}'
      ].join('\n'),
      'src/compositor.cpp mask_effects'
    );
    comp = replaceExactOrThrow(
      comp,
      [
        '                if (ed.on() && !edge_effects())',
        '                    ed = VideoEdge();',
        '                if (static_cast<VideoLayer *>(e.layer.get())->set_edge(ed, edge_fx_[0], edge_fx_[1])) {'
      ].join('\n'),
      [
        '                if (ed.on() && !edge_effects())',
        '                    ed.top = ed.bottom = ed.fade = ed.dim = ed.blur = 0;',
        '                if (ed.has_mask() && !mask_effects())',
        '                    ed.mask_mode = 0;',
        '                if (static_cast<VideoLayer *>(e.layer.get())->set_edge(ed, edge_fx_[0], edge_fx_[1], mask_fx_[0], mask_fx_[1])) {'
      ].join('\n'),
      'src/compositor.cpp arrange'
    );
    comp = replaceExactOrThrow(
      comp,
      'if (!h.shown || !h.edge.on() || x0 < h.rect.x',
      'if (!h.shown || !h.edge.any() || x0 < h.rect.x',
      'src/compositor.cpp scene host'
    );
    comp = replaceExactOrThrow(
      comp,
      'return lh && lh->host.edge.on() ? clamped(lh->host.edge) : VideoEdge();',
      'return lh && lh->host.edge.any() ? clamped(lh->host.edge) : VideoEdge();',
      'src/compositor.cpp layer host'
    );
    fs.writeFileSync(compPath, comp, 'utf8');
  }

  // 5. src/server.cpp: advertise host_mask=1 & parse mask_mode / mask_feather in op_host()
  const srvPath = path.join(crDir, 'src', 'server.cpp');
  let srv = fs.readFileSync(srvPath, 'utf8');
  if (srv.indexOf('"host_mask"') === -1) {
    srv = replaceExactOrThrow(
      srv,
      '{"host_edge", "1"},',
      '{"host_edge", "1"},\n                                 {"host_mask", "1"},',
      'src/server.cpp hello'
    );
    srv = replaceExactOrThrow(
      srv,
      [
        '    static const char *const edge_keys[] = {"edge_top", "edge_bottom", "edge_fade", "edge_dim", "edge_blur"};',
        '    static const double edge_max[] = {720, 720, 360, 4096, 32};',
        '    double ev[5] = {0, 0, 0, 0, 0};',
        '    for (size_t i = 0; i < 5; i++)'
      ].join('\n'),
      [
        '    static const char *const edge_keys[] = {"edge_top", "edge_bottom", "edge_fade", "edge_dim", "edge_blur", "mask_mode", "mask_feather"};',
        '    static const double edge_max[] = {720, 720, 360, 4096, 32, 3, 160};',
        '    double ev[7] = {0, 0, 0, 0, 0, 0, 52};',
        '    for (size_t i = 0; i < 7; i++)'
      ].join('\n'),
      'src/server.cpp edge_keys'
    );
    srv = replaceExactOrThrow(
      srv,
      '    h.edge.dim = (uint32_t)ev[3];\n    h.edge.blur = (uint32_t)ev[4];',
      '    h.edge.dim = (uint32_t)ev[3];\n    h.edge.blur = (uint32_t)ev[4];\n    h.edge.mask_mode = (uint32_t)ev[5];\n    h.edge.mask_feather = (uint32_t)ev[6];',
      'src/server.cpp host edge assign'
    );
    fs.writeFileSync(srvPath, srv, 'utf8');
  }
}

// The mask for host videos drawn through a composite. Past CompositorLimits.videos
// (2 video buffers per display), cluster-render draws composable videos from one
// canvas with the view shaders of video_composite.cpp, which have no mask: the
// FullView map then showed as a full rectangle over the dials. Each source of a
// composite now takes its host's mask_mode / mask_feather, with masked variants
// of the view shaders compiled together with the host mask shaders.
//
// La maschera per i video ospitati disegnati tramite un composito. Oltre
// CompositorLimits.videos (2 buffer video per display), cluster-render disegna i
// video componibili da un'unica tela con gli shader "view" di video_composite.cpp,
// che non hanno maschera: la mappa FullView usciva come rettangolo pieno sui
// quadranti. Ora ogni sorgente del composito prende mask_mode / mask_feather del
// suo host, con varianti mascherate degli shader "view" compilate insieme agli
// shader della maschera degli host.
function maskViewShaders() {
  const atlasMask = MASK_VIDEO_SHADERS_CPP.slice(
    MASK_VIDEO_SHADERS_CPP.indexOf('    float ma = 1.0;'),
    MASK_VIDEO_SHADERS_CPP.indexOf('    gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), u_opacity * ma);')
  );
  const blockMask = atlasMask.replace('float luma = dot(rgb, ', 'float luma = dot(c, ');
  const smin = [
    'float smin_m(float a, float b, float k) {',
    '    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);',
    '    return mix(b, a, h) - k * h * (1.0 - h);',
    '}'
  ].join('\n');
  const uniforms = 'uniform float u_opacity;\nuniform vec4 u_mask;\nuniform vec2 u_mask_sz;\nvarying vec2 v_uv;';
  return { atlasMask, blockMask, smin, uniforms };
}

function patchCompositeMask(crDir) {
  const src = path.join(crDir, 'src');
  const vcPath = path.join(src, 'video_composite.cpp');
  let vc = fs.readFileSync(vcPath, 'utf8');
  if (vc.indexOf('kMaskAtlasViewFragmentShader') !== -1) return;
  const m = maskViewShaders();

  // 1. src/video_composite.cpp: masked view shaders, built from the stock ones.
  const atlasStart = vc.indexOf('const char *const kAtlasViewFragmentShader = R"(');
  const atlasEnd = vc.indexOf('})";', atlasStart) + 4;
  const blockStart = vc.indexOf('const char *const kBlockViewFragmentShader = R"(');
  const blockEnd = vc.indexOf('})";', blockStart) + 4;
  if (atlasStart < 0 || blockStart < 0 || blockStart < atlasEnd) throw new Error('src/video_composite.cpp view shaders not found');
  const withMask = (text, name, colorLine, colorDecl, colorExpr, mask, label) => {
    let t = text.replace('const char *const ' + name.replace('Mask', '') + ' = R"(', 'const char *const ' + name + ' = R"(');
    t = replaceExactOrThrow(t, 'uniform float u_opacity;\nvarying vec2 v_uv;', m.uniforms + '\n' + m.smin, label + ' uniforms');
    t = replaceExactOrThrow(t, colorLine, colorDecl + mask + '    gl_FragColor = vec4(' + colorExpr + ', u_opacity * ma);', label + ' color');
    return t;
  };
  const atlasMasked = withMask(vc.slice(atlasStart, atlasEnd), 'kMaskAtlasViewFragmentShader',
    '    gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), u_opacity);', '', 'clamp(rgb, 0.0, 1.0)', m.atlasMask, 'atlas view mask');
  const blockMasked = withMask(vc.slice(blockStart, blockEnd), 'kMaskBlockViewFragmentShader',
    '    gl_FragColor = vec4(mix(c0, c1, w), u_opacity);', '    vec3 c = mix(c0, c1, w);\n', 'c', m.blockMask, 'block view mask');
  vc = vc.slice(0, blockEnd) + '\n\n/* COCKPIT_COMPOSITE_MASK: the view shaders with the host mask (video_layer.cpp). */\n' +
    atlasMasked + '\n\n' + blockMasked + vc.slice(blockEnd);

  vc = replaceExactOrThrow(vc,
    '    q = g->quad(blocks ? block_effect_ : atlas_effect_, r);',
    [
      '    if (!lazy_block)',
      '        s.masked = s.mask_mode && s.mask_fx[0] && s.mask_fx[1];',
      '    q = g->quad(blocks ? (s.masked ? s.mask_fx[1] : block_effect_) : (s.masked ? s.mask_fx[0] : atlas_effect_), r);'
    ].join('\n'),
    'src/video_composite.cpp make_quad effect');
  vc = replaceExactOrThrow(vc,
    [
      '    if (s.block_quad)',
      '        g_->uniform(s.block_quad, "u_view", view, 4);',
      '}'
    ].join('\n'),
    [
      '    if (s.block_quad)',
      '        g_->uniform(s.block_quad, "u_view", view, 4);',
      '    if (!s.masked)',
      '        return;',
      '    /* The mask is drawn in the target\'s pixels: the quad\'s rect on it. */',
      '    const Rect q = s.placed.w ? s.placed : clip_;',
      '    const float mask[4] = {(float)s.mask_mode, (float)s.mask_feather, (float)q.x, (float)q.y};',
      '    const float mask_sz[2] = {(float)q.w, (float)q.h};',
      '    for (int quad : {s.atlas_quad, s.block_quad})',
      '        if (quad) {',
      '            g_->uniform(quad, "u_mask", mask, 4);',
      '            g_->uniform(quad, "u_mask_sz", mask_sz, 2);',
      '        }',
      '}',
      '',
      'bool CompositeVideo::set_source_mask(uint32_t id, uint32_t mode, uint32_t feather, int atlas_fx, int block_fx)',
      '{',
      '    Source *s = find(id);',
      '    if (!s)',
      '        return false;',
      '    if (!atlas_fx || !block_fx)',
      '        mode = 0;',
      '    if (s->mask_mode == mode && (!mode || (s->mask_feather == feather && s->mask_fx[0] == atlas_fx &&',
      '                                           s->mask_fx[1] == block_fx)))',
      '        return false;',
      '    s->mask_mode = mode;',
      '    s->mask_feather = feather;',
      '    s->mask_fx[0] = atlas_fx;',
      '    s->mask_fx[1] = block_fx;',
      '    if (!g_ || !s->atlas_quad)',
      '        return true;   /* its quads take it when they are made */',
      '    if ((mode > 0) == s->masked) {',
      '        view_uniforms(*s);',
      '        return true;',
      '    }',
      '    /* Its quads again with the other shaders, where and as they were. */',
      '    const Rect placed = s->placed;',
      '    const bool showing = s->showing, moved = s->moved, composed = s->composed;',
      '    const float quad_opacity = s->quad_opacity;',
      '    const bool blocks = s->block_quad != 0;',
      '    g_->drop_quad(s->atlas_quad);',
      '    if (blocks)',
      '        g_->drop_quad(s->block_quad);',
      '    s->atlas_quad = s->block_quad = 0;',
      '    bool ok = make_quad(g_, *s, false, 0);',
      '    s->placed = placed;',
      '    s->showing = showing;',
      '    s->moved = moved;',
      '    s->composed = composed;',
      '    s->quad_opacity = quad_opacity;',
      '    ok = ok && (!blocks || make_quad(g_, *s, true, block_buf_[block_bank_]));',
      '    if (!ok)',
      '        log_warn("composite: video %u: its quads not made again for the mask", id);',
      '    if (s->atlas_quad) {',
      '        place_quads(*s);',
      '        source_opacity(*s);',
      '    }',
      '    scene_changed_ = true;',
      '    return true;',
      '}'
    ].join('\n'),
    'src/video_composite.cpp mask uniforms');
  // A masked source covers only its mask: nothing below it is hidden.
  vc = replaceExactOrThrow(vc,
    '    if ( !g_ || !drawn_ || !opaque_ || !s->showing || !s->drawn || !s->placed.w || opacity * fade < 1.0f)',
    '    if ( !g_ || !drawn_ || !opaque_ || !s->showing || !s->drawn || !s->placed.w || s->masked || opacity * fade < 1.0f)',
    'src/video_composite.cpp occlude_source');
  if (vc.indexOf('#include "log.h"') === -1)
    vc = replaceExactOrThrow(vc, '#include "yuv_atlas.h"', '#include "log.h"\n#include "yuv_atlas.h"', 'src/video_composite.cpp log.h');
  fs.writeFileSync(vcPath, vc, 'utf8');

  // 2. src/video_composite.h: the declarations and each source's mask.
  const vhPath = path.join(src, 'video_composite.h');
  let vh = fs.readFileSync(vhPath, 'utf8');
  vh = replaceExactOrThrow(vh,
    'extern const char *const kBlockViewFragmentShader;',
    'extern const char *const kBlockViewFragmentShader;\n/* The same with the host mask (u_mask, u_mask_sz: video_layer.cpp). */\nextern const char *const kMaskAtlasViewFragmentShader;\nextern const char *const kMaskBlockViewFragmentShader;',
    'src/video_composite.h shaders');
  vh = replaceExactOrThrow(vh,
    '    void arrange_source(uint32_t id, bool drawn, int32_t order);',
    '    void arrange_source(uint32_t id, bool drawn, int32_t order);\n    /* The source\'s host mask (mode 0: none) with the masked view shaders\n     * (0: none); whether it changed. */\n    bool set_source_mask(uint32_t id, uint32_t mode, uint32_t feather, int atlas_fx, int block_fx);',
    'src/video_composite.h set_source_mask');
  vh = replaceExactOrThrow(vh,
    '        int atlas_quad = 0, block_quad = 0;',
    '        int atlas_quad = 0, block_quad = 0;\n        uint32_t mask_mode = 0, mask_feather = 52;\n        int mask_fx[2] = {0, 0};\n        bool masked = false;   /* its quads have the masked shaders */',
    'src/video_composite.h Source mask');
  fs.writeFileSync(vhPath, vh, 'utf8');

  // 3. src/compositor.h / .cpp: compile the masked view shaders with the host mask, hand each source its host's mask.
  const chPath = path.join(src, 'compositor.h');
  let ch = fs.readFileSync(chPath, 'utf8');
  ch = replaceExactOrThrow(ch,
    '    int mask_fx_[2] = {0, 0};',
    '    int mask_fx_[2] = {0, 0};\n    int composite_mask_fx_[2] = {0, 0};   /* kMaskAtlasViewFragmentShader, kMaskBlockViewFragmentShader */\n    void composite_mask(int ti, Target &t, uint32_t id, const Entry &e);',
    'src/compositor.h composite mask');
  fs.writeFileSync(chPath, ch, 'utf8');

  const cpPath = path.join(src, 'compositor.cpp');
  let cp = fs.readFileSync(cpPath, 'utf8');
  cp = replaceExactOrThrow(cp,
    '    for (int fx : mask_fx_)\n        if (fx) gpu_->drop_effect(fx);',
    '    for (int fx : mask_fx_)\n        if (fx) gpu_->drop_effect(fx);\n    for (int fx : composite_mask_fx_)\n        if (fx) gpu_->drop_effect(fx);',
    'src/compositor.cpp drop composite mask');
  cp = replaceExactOrThrow(cp,
    [
      '        else if (!(mask_fx_[1] = gpu_->effect(kQuadVertexShader, kMaskBlockFragmentShader, &why)))',
      '            log_warn("compositor: no mask for hosts\' packed videos: %s", why.c_str());',
      '    }'
    ].join('\n'),
    [
      '        else if (!(mask_fx_[1] = gpu_->effect(kQuadVertexShader, kMaskBlockFragmentShader, &why)))',
      '            log_warn("compositor: no mask for hosts\' packed videos: %s", why.c_str());',
      '        else if (!(composite_mask_fx_[0] = gpu_->effect(kQuadVertexShader, kMaskAtlasViewFragmentShader, &why)) ||',
      '                 !(composite_mask_fx_[1] = gpu_->effect(kQuadVertexShader, kMaskBlockViewFragmentShader, &why)))',
      '            log_warn("compositor: no mask for hosts\' composed videos: %s", why.c_str());',
      '    }'
    ].join('\n'),
    'src/compositor.cpp mask_effects composite');
  cp = replaceExactOrThrow(cp,
    'bool Compositor::mask_effects()\n',
    [
      'void Compositor::composite_mask(int ti, Target &t, uint32_t id, const Entry &e)',
      '{',
      '    VideoEdge ed = edge_for(ti, e);',
      '    if (ed.has_mask() && !mask_effects())',
      '        ed.mask_mode = 0;',
      '    if (t.composite->set_source_mask(id, ed.mask_mode, ed.mask_feather, composite_mask_fx_[0], composite_mask_fx_[1]))',
      '        t.dirty = true;',
      '}',
      '',
      'bool Compositor::mask_effects()',
      ''
    ].join('\n'),
    'src/compositor.cpp composite_mask');
  cp = replaceExactOrThrow(cp,
    [
      '            if (e.composited) {',
      '                if (t.composite)',
      '                    t.composite->arrange_source(t.arr.order[pos], drawn, order);'
    ].join('\n'),
    [
      '            if (e.composited) {',
      '                if (t.composite) {',
      '                    t.composite->arrange_source(t.arr.order[pos], drawn, order);',
      '                    composite_mask((int)ti, t, t.arr.order[pos], e);',
      '                }'
    ].join('\n'),
    'src/compositor.cpp arrange composite');
  cp = replaceExactOrThrow(cp,
    [
      '        if (e.composited && t.composite)',
      '            t.composite->arrange_source(t.arr.order[pos], drawn, order);',
      '        else'
    ].join('\n'),
    [
      '        if (e.composited && t.composite) {',
      '            t.composite->arrange_source(t.arr.order[pos], drawn, order);',
      '            composite_mask((int)ti, t, t.arr.order[pos], e);',
      '        } else'
    ].join('\n'),
    'src/compositor.cpp first flush composite');
  fs.writeFileSync(cpPath, cp, 'utf8');

  // 4. test/compositor_test.cpp: the composed map keeps its mask (and loses it with the host's).
  const tPath = path.join(crDir, 'test', 'compositor_test.cpp');
  if (fs.existsSync(tPath)) {
    let tc = fs.readFileSync(tPath, 'utf8');
    tc = replaceExactOrThrow(tc, '\nint main()\n{\n', "\n/* COCKPIT_COMPOSITE_MASK: a host's mask on its video drawn through a composite. */\nstatic void composite_mask()\n{\n    Rig r;\n    std::string err;\n    const int panel = r.panel;\n    /* The scene owner's layer over the rect: the host's anchor. */\n    LayerParams ov = params(Klass::Overlay, R(0, 0, 1920, 720));\n    ov.z = 10;\n    const uint32_t img = r.comp->add_image(9, panel, ov, 8, 8, 30, Sampling::Nearest, r.now, &err);\n    std::vector<uint8_t> px(8 * 8 * 4, 0);\n    static_cast<ImageLayer *>(r.comp->layer(9, img))->update({}, px.data(), px.size(), &err);\n    const VideoParams big;   /* W x H */\n    VideoParams cam;\n    cam.w = 320;\n    cam.h = 240;\n    const std::vector<uint8_t> fbig = frame(1), small((size_t)320 * 360, 128);\n    auto video = [&](uint64_t owner, const LayerParams &lp, const VideoParams &vp, const std::vector<uint8_t> &f) {\n        const uint32_t id = r.comp->add_video(owner, panel, lp, vp, r.now, &err);\n        if (id)\n            static_cast<VideoLayer *>(r.comp->layer(owner, id))->offer(f.data(), r.now);\n        return id;\n    };\n    LayerParams mp = params(Klass::Content, R(416, 120, W, H));\n    mp.hosted = \"map\";\n    LayerParams c1 = params(Klass::Content, R(64, 64, 320, 240)), c2 = params(Klass::Content, R(1500, 400, 320, 240));\n    c1.z = 1;\n    c2.z = 2;\n    video(1, mp, big, fbig);\n    video(2, c1, cam, small);\n    video(3, c2, cam, small);\n    Host h;\n    h.rect = R(416, 120, W, H);\n    h.src = R(0, 0, W, H);\n    h.edge.mask_mode = 1;\n    h.edge.mask_feather = 60;\n    const bool hosted = r.comp->host_layers(9, panel, r.map, h, &err);\n    r.run(100);\n    r.slots.on_shown(0x01000400, r.now);\n    r.run(300);\n    const CompositeVideo *cv = r.comp->composite(panel);\n    FakeGraph *g = r.g(\"panel\");\n    std::vector<FakeQuad> masked;\n    if (g)\n        for (const auto &kv : g->shown.quads)\n            if (kv.second.uniforms.count(\"u_view\") && kv.second.uniforms.count(\"u_mask\"))\n                masked.push_back(kv.second);\n    ok(\"composite mask: the hosted map composed with two other videos, its quad drawn with the host's mask\",\n       hosted && cv && cv->sources() == 3 && !masked.empty() && masked[0].r.x == 416 && masked[0].r.w == W &&\n           masked[0].uniforms.at(\"u_mask\") == std::vector<float>({1, 60, 416, 120}) &&\n           masked[0].uniforms.at(\"u_mask_sz\") == std::vector<float>({(float)W, (float)H}));\n    h.edge.mask_mode = 0;\n    r.comp->host_layers(9, panel, r.map, h, &err);\n    r.run(300);\n    size_t still = 0, views = 0;\n    for (const auto &kv : g->shown.quads) {\n        still += kv.second.uniforms.count(\"u_mask\") && kv.second.uniforms.count(\"u_view\");\n        views += kv.second.uniforms.count(\"u_view\");\n    }\n    ok(\"composite mask: the mask off again, the composed map back on the plain view shaders\",\n       r.comp->composite(panel) && still == 0 && views >= 3);\n}\n" + '\nint main()\n{\n    composite_mask();\n', 'test/compositor_test.cpp composite_mask');
    fs.writeFileSync(tPath, tc, 'utf8');
  }
}

function patchNativeMapZoom(wocDir) {
  const mfPath = path.join(wocDir, 'src', 'map_feed.cpp');
  if (!fs.existsSync(mfPath)) return;
  let mf = fs.readFileSync(mfPath, 'utf8');
  if (mf.indexOf('COCKPIT_NATIVE_MAP_ZOOM') === -1) {
    mf = replaceExactOrThrow(
      mf,
      [
        '        shape_.radius = cfg_.hud_round_corners ? (sh / 12 > 6 ? sh / 12 : 6) : 0;',
        '        shape_.black = cfg_.hud_black_background;',
        '    }'
      ].join('\n'),
      [
        '        shape_.radius = cfg_.hud_round_corners ? (sh / 12 > 6 ? sh / 12 : 6) : 0;',
        '        shape_.black = cfg_.hud_black_background;',
        '    /* COCKPIT_NATIVE_MAP_ZOOM */',
        '    } else if (cfg_.target == "map" && !cfg_.rect.set() && cfg_.video.w > sw && cfg_.video.h > sh && sw >= 64 && sh >= 32) {',
        '        const uint32_t cw = std::min(cfg_.video.w, std::max(sw, (cfg_.video.w * 7u / 10u) & ~3u));',
        '        const uint32_t ch = std::min(cfg_.video.h, std::max(sh, (uint32_t)(((uint64_t)cw * sh) / sw) & ~1u));',
        '        const uint32_t cx = ((cfg_.video.w - cw) / 2u) & ~1u;',
        '        const uint32_t cy = ((cfg_.video.h - ch) / 2u) & ~1u;',
        '        q.x += (q.w - sw) / 2;',
        '        q.y += (q.h - sh) / 2;',
        '        q.w = sw;',
        '        q.h = sh;',
        '        vo.w = sw;',
        '        vo.h = sh;',
        '        scaling_ = true;',
        '        shape_ = ScaleShape();',
        '        shape_.w = cfg_.video.w;',
        '        shape_.h = cfg_.video.h;',
        '        shape_.dw = sw;',
        '        shape_.dh = sh;',
        '        shape_.crop_x = cx;',
        '        shape_.crop_y = cy;',
        '        shape_.crop_w = cw;',
        '        shape_.crop_h = ch;',
        '        shape_.level_bits = cfg_.video.level_bits;',
        '        if (cfg_.vpp_scale)',
        '            part_ = OutputPart{cx, cy, cw, ch, sw, sh};',
        '    }'
      ].join('\n'),
      'waze-on-cluster/src/map_feed.cpp'
    );
    fs.writeFileSync(mfPath, mf, 'utf8');
  }
}

function patchIdriveApps(rootDir) {
  const crDir = path.join(rootDir, 'native', 'cluster-render');
  const wocDir = path.join(rootDir, 'native', 'waze-on-cluster');
  const wocAppDir = path.join(rootDir, 'apps', 'robertn_waze_cluster');

  // 1. Unlock native 1632x720 map texture ceiling while keeping 1088x480 map_quad default
  patchMapGeometry(crDir);
  // 1b. Embed alpha-cutout dial/bezel mask + discard directly in video shaders so KOMBI4 dials stay 100% intact
  patchHostVideoMask(crDir);
  patchCompositeMask(crDir);

  // 2. Bump cluster-render SemVer cleanly (> 2.0.29 forks) & ensure uninstallable in MGU Store
  const crCompPath = path.join(crDir, 'component.json');
  const crComp = JSON.parse(fs.readFileSync(crCompPath, 'utf8'));
  crComp.version = UPSTREAM_PINS.clusterRenderVersion;
  crComp.uninstallable = true;
  fs.writeFileSync(crCompPath, JSON.stringify(crComp, null, 2) + '\n', 'utf8');

  // 3. Configure waze-on-cluster defaults for crisp 1632x720 hosted FullView & engine-off standby keep-alive (keep opt-in keys = 0 for opt_in_test)
  const wocConfPath = path.join(wocDir, 'waze-on-cluster.conf');
  let wocConf = fs.readFileSync(wocConfPath, 'utf8');
  wocConf = setIniLine(wocConf, 'tex_size', '1632x720');
  wocConf = setIniLine(wocConf, 'idle_ms', '600000');
  wocConf = setIniLine(wocConf, 'stall_ms', '60000');
  fs.writeFileSync(wocConfPath, wocConf, 'utf8');

  // 3b. Scale/crop unhosted 1632x720 frame to crisp ~1.33x centered zoom in native 1088x480 mode
  patchNativeMapZoom(wocDir);

  // 4. Patch patchd.js so --panel high defaults to 1632x720 when waze-on-cluster.conf sets tex_size = 1632x720
  // (Leaving mock unit tests without that conf expecting 1088x480 passing 100%)
  const patchdPath = path.join(wocDir, 'patch', 'patchd.js');
  let patchd = fs.readFileSync(patchdPath, 'utf8');
  if (patchd.indexOf('COCKPIT_FULLVIEW_RES') === -1) {
    patchd = replaceExactOrThrow(
      patchd,
      (patchd.indexOf('function planArgs(panel, mode, unproven) {') !== -1 ? 'function planArgs(panel, mode, unproven) {' : 'function planArgs(panel, mode) {'),
      [
        'function cockpitFullviewResArgs() {',
        '    try {',
        "        var cf = [path.join(__dirname, 'waze-on-cluster.conf'), '/var/opt/waze-on-cluster/current/waze-on-cluster.conf',",
        "            '/var/opt/waze-on-cluster/waze-on-cluster.conf'].filter(function (f) { return fs.existsSync(f); })[0];",
        "        if (fs.existsSync(cf) && /^\\s*tex_size\\s*=\\s*1632x720\\b/m.test(fs.readFileSync(cf, 'utf8'))) {",
        "            return ['--res', '1632x720', '--safe', '840x570+396+40'];",
        '        }',
        '    } catch (e) {}',
        '    return [];',
        '}',
        '/* COCKPIT_FULLVIEW_RES */',
        (patchd.indexOf('function planArgs(panel, mode, unproven) {') !== -1 ? 'function planArgs(panel, mode, unproven) {' : 'function planArgs(panel, mode) {')
      ].join('\n'),
      'patch/patchd.js'
    );
    if (patchd.indexOf("    var args = ['--panel', panel, '--coding', CODING].concat(unproven ? ['--unproven'] : []);") !== -1) {
      patchd = replaceExactOrThrow(
        patchd,
        "    var args = ['--panel', panel, '--coding', CODING].concat(unproven ? ['--unproven'] : []);",
        "    var args = ['--panel', panel, '--coding', CODING].concat(unproven ? ['--unproven'] : []).concat(panel === 'high' ? cockpitFullviewResArgs() : []);",
        'patch/patchd.js args'
      );
    } else {
      // idrive-apps after 2026-11-25 (waze-on-cluster 0.14.16+): planArgs(panel, mode)
      patchd = replaceExactOrThrow(
        patchd,
        "    var args = ['--panel', panel, '--coding', CODING];",
        "    var args = ['--panel', panel, '--coding', CODING].concat(panel === 'high' ? cockpitFullviewResArgs() : []);",
        'patch/patchd.js args'
      );
    }
    if (patchd.indexOf('var keep = rec && rec.enabled === true && Array.isArray(rec.args) && rec.args.length ? rec.args : null;') !== -1) {
      patchd = replaceExactOrThrow(
        patchd,
        'var keep = rec && rec.enabled === true && Array.isArray(rec.args) && rec.args.length ? rec.args : null;',
        "var keep = rec && rec.enabled === true && Array.isArray(rec.args) && rec.args.length ? cockpitKeepArgs(rec.args.map(function (a) { return a === '690x490+380+110' ? '840x570+396+40' : a; })) : null;",
        'patch/patchd.js keep migration'
      );
      // a plan kept from before FullView (high panel, no --res) is planned again at the FullView size
      patchd = replaceExactOrThrow(
        patchd,
        '/* COCKPIT_FULLVIEW_RES */',
        [
          'function cockpitKeepArgs(args) {',
          "    var high = args.indexOf('--panel') >= 0 && args[args.indexOf('--panel') + 1] === 'high';",
          "    return high && args.indexOf('--res') < 0 ? args.concat(cockpitFullviewResArgs()) : args;",
          '}',
          '/* COCKPIT_FULLVIEW_RES */'
        ].join('\n'),
        'patch/patchd.js keep args'
      );
    }
    fs.writeFileSync(patchdPath, patchd, 'utf8');
  }

  // 4b. Patch carplay_locate.js so ShowUI requests pure map-only mode (maps:/car/instrumentcluster/map, itemType 1)
  // on the head unit when tex_size = 1632x720, suppressing Apple Maps' duplicate grey turn card & ETA pill
  // while leaving host unit tests (where /var/opt/waze-on-cluster is absent) on stock ?showETA=yes.
  const locatePath = path.join(wocDir, 'patch', 'carplay_locate.js');
  if (fs.existsSync(locatePath)) {
    let loc = fs.readFileSync(locatePath, 'utf8');
    if (loc.indexOf('COCKPIT_MAP_ONLY_SHOWUI') === -1) {
      loc = replaceExactOrThrow(
        loc,
        "var SHOWUI_URL = ALT_URL + '?showETA=yes';",
        [
          'var COCKPIT_MAP_ONLY_SHOWUI = (function () {',
          '    try {',
          "        var _fs = require('fs');",
          "        var cf = [require('path').join(__dirname, 'waze-on-cluster.conf'), '/var/opt/waze-on-cluster/current/waze-on-cluster.conf',",
          "            '/var/opt/waze-on-cluster/waze-on-cluster.conf'].filter(function (f) { return _fs.existsSync(f); })[0];",
          "        return _fs.existsSync(cf) && /^\\s*tex_size\\s*=\\s*1632x720\\b/m.test(_fs.readFileSync(cf, 'utf8'));",
          '    } catch (e) { return false; }',
          '})();',
          '/* COCKPIT_MAP_ONLY_SHOWUI */',
          "var SHOWUI_URL = COCKPIT_MAP_ONLY_SHOWUI ? (ALT_URL + '/map') : (ALT_URL + '?showETA=yes');"
        ].join('\n'),
        'patch/carplay_locate.js'
      );
      fs.writeFileSync(locatePath, loc, 'utf8');
    }
  }

  // 5. Bump waze-on-cluster SemVer (> 2.0.29 forks), ensure uninstallable & align app release/UI
  const wocCompPath = path.join(wocDir, 'component.json');
  const wocComp = JSON.parse(fs.readFileSync(wocCompPath, 'utf8'));
  wocComp.version = UPSTREAM_PINS.wazeOnClusterVersion;
  wocComp.uninstallable = true;
  wocComp.requires = Object.assign({}, wocComp.requires || {}, {
    'cluster-render': UPSTREAM_PINS.clusterRenderVersion
  });
  fs.writeFileSync(wocCompPath, JSON.stringify(wocComp, null, 2) + '\n', 'utf8');

  const wocRelPath = path.join(wocAppDir, 'release.json');
  if (fs.existsSync(wocRelPath)) {
    const wocRel = JSON.parse(fs.readFileSync(wocRelPath, 'utf8'));
    wocRel.requires = Object.assign({}, wocRel.requires || {}, {
      'waze-on-cluster': UPSTREAM_PINS.wazeOnClusterVersion
    });
    fs.writeFileSync(wocRelPath, JSON.stringify(wocRel, null, 2) + '\n', 'utf8');
  }

  // 6. Patch Maps on cluster UI (_outdated) so 1632x720 + 840x570+396+40 shows "Patched" instead of "Update needed"
  const wocCtrlPath = path.join(wocAppDir, 'src', 'waze_cluster_control.js');
  if (fs.existsSync(wocCtrlPath)) {
    let wocCtrl = fs.readFileSync(wocCtrlPath, 'utf8');
    if (wocCtrl.indexOf("'1632x720'") === -1) {
      wocCtrl = replaceExactOrThrow(
        wocCtrl,
        "(ps.res && ps.res !== SIZE) || (ps.safe && ps.safe !== SAFE) || ps.mapurl === 'no-eta'",
        "(ps.res && ps.res !== SIZE && ps.res !== '1632x720') || (ps.safe && ps.safe !== SAFE && ps.safe !== '840x570+396+40') || ps.mapurl === 'no-eta'",
        'apps/robertn_waze_cluster/src/waze_cluster_control.js'
      );
      fs.writeFileSync(wocCtrlPath, wocCtrl, 'utf8');
    }
  }
  const wocAppMetaPaths = [
    path.join(wocAppDir, 'package', 'package.json'),
    path.join(wocAppDir, 'mgu-app.json')
  ];
  for (const mp of wocAppMetaPaths) {
    if (fs.existsSync(mp)) {
      const mj = JSON.parse(fs.readFileSync(mp, 'utf8'));
      mj.version = UPSTREAM_PINS.robertnWazeAppVersion;
      fs.writeFileSync(mp, JSON.stringify(mj, null, 2) + '\n', 'utf8');
    }
  }

  return {
    clusterRenderVersion: crComp.version,
    wazeOnClusterVersion: wocComp.version,
    robertnWazeAppVersion: UPSTREAM_PINS.robertnWazeAppVersion
  };
}

function patchMguStore(rootDir) {
  const mrCompPath = path.join(rootDir, 'native', 'mgu-render', 'component.json');
  const mrComp = JSON.parse(fs.readFileSync(mrCompPath, 'utf8'));
  if (!mrComp.mguHmi) mrComp.mguHmi = ['ID7', 'ID8'];
  mrComp.version = mrComp.version || UPSTREAM_PINS.mguRenderVersion;
  fs.writeFileSync(mrCompPath, JSON.stringify(mrComp, null, 2) + '\n', 'utf8');
  return { mguRenderVersion: mrComp.version };
}

function parseCli(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--idrive-apps' && argv[i + 1]) out.idriveApps = argv[++i];
    else if (argv[i] === '--mgu-store' && argv[i + 1]) out.mguStore = argv[++i];
  }
  return out;
}

if (require.main === module) {
  const opts = parseCli(process.argv.slice(2));
  if (!opts.idriveApps && !opts.mguStore) {
    process.stderr.write('Usage: node native/fullview-patch.js --idrive-apps <dir> [--mgu-store <dir>]\n');
    process.exit(2);
  }
  const summary = {};
  if (opts.idriveApps) summary.idriveApps = patchIdriveApps(path.resolve(opts.idriveApps));
  if (opts.mguStore) summary.mguStore = patchMguStore(path.resolve(opts.mguStore));
  console.log('[fullview-patch]', JSON.stringify(summary));
}

module.exports = {
  UPSTREAM_PINS,
  patchMapGeometry,
  patchHostVideoMask,
  patchNativeMapZoom,
  patchIdriveApps,
  patchMguStore
};
