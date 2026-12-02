/* Coffee Ritual — macro shaders for GRIND and BLOOM.
 * Every pixel is a pure function of (time, stage progress, bubble list), so the same
 * position on the timeline always gives the same picture. app.js falls back to the
 * old canvas drawing when WebGL is unavailable. */
'use strict';

window.RITUAL_SHADERS = {};

const RITUAL_COMMON = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;
uniform float uT;
uniform float uP;

float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 h22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), f.x), f.y);
}
float fbm(vec2 p){
  float v = 0., a = .5;
  for (int i = 0; i < 5; i++){ v += a * noise(p); p = p * 2.03 + vec2(7.1, 3.7); a *= .5; }
  return v;
}
float ridged(vec2 p){
  float v = 0., a = .5;
  for (int i = 0; i < 4; i++){ v += a * (1. - abs(noise(p) * 2. - 1.)); p = p * 2.1 + vec2(1.7, 9.2); a *= .5; }
  return v;
}
`;

// ================================================================== GRIND
// One roasted bean, filling the frame: hairline cracks run out from the crease, the shell
// breaks into pieces that lift apart and crumble, and the powder rises until it fills the view.
window.RITUAL_SHADERS.grind = RITUAL_COMMON + `
const float CS = 0.30;
const vec3 LD = vec3(-0.50, 0.58, 0.64);

float creaseX(float y){ return 0.045 * sin(y * 2.6 + 0.4) + 0.016 * sin(y * 7.0); }

vec2 seedOf(vec2 c){ return (c + 0.18 + 0.64 * h22(c)) * CS; }

float fracT(vec2 c){
  vec2 s = seedOf(c);
  return 0.12 + abs(s.x - creaseX(s.y)) * 0.55 + 0.10 * h21(c + 7.7) + 0.035 * abs(s.y);
}

vec2 dispOf(vec2 c, float P){
  vec2 s = seedOf(c);
  float tf = fracT(c);
  float sep = smoothstep(tf, tf + 0.22, P);
  vec2 away = vec2(s.x - creaseX(s.y), 0.001);
  vec2 dir = normalize(away);
  vec2 jit = h22(c + 3.3) - 0.5;
  vec2 d = (vec2(dir.x * 0.55 + jit.x * 0.6, jit.y * 0.6) * 0.030 + vec2(0., -0.010)) * sep;
  float fall = smoothstep(tf + 0.12, tf + 0.45, P);
  d.y -= fall * fall * 0.07;
  return d;
}

float beanE(vec2 xr){
  float e = (xr.x * xr.x) / (0.64 * 0.64) + (xr.y * xr.y) / (1.08 * 1.08);
  return e + 0.06 * (noise(xr * 3.1 + 4.) - 0.5);
}

float beanH(vec2 xr){
  float e = (xr.x * xr.x) / (0.64 * 0.64) + (xr.y * xr.y) / (1.08 * 1.08);
  float dome = sqrt(max(1. - e, 0.));
  float gx = xr.x - creaseX(xr.y);
  float groove = 0.12 * exp(-abs(gx) * 30.);
  float w = 0.030 * fbm(xr * 4.5) + 0.004 * noise(xr * 26.);
  return dome * 0.64 - groove * smoothstep(0., 0.25, dome) + w * smoothstep(0., 0.18, dome);
}

vec3 powderCol(vec2 x, vec3 ld){
  float rg = 0.011;
  vec2 g = x / rg;
  vec2 gi = floor(g);
  float d1 = 9.;
  vec2 sc = vec2(0.);
  vec2 cid = vec2(0.);
  for (int j = -1; j <= 1; j++){
    for (int i = -1; i <= 1; i++){
      vec2 c = gi + vec2(float(i), float(j));
      vec2 s = c + 0.2 + 0.6 * h22(c);
      float d = distance(g, s);
      if (d < d1){ d1 = d; sc = s; cid = c; }
    }
  }
  float gr = 0.55 + 0.55 * h21(cid);
  vec3 n = normalize(vec3((g - sc) * 0.9 / gr, 1.));
  float diff = max(dot(n, ld), 0.);
  vec3 alb = mix(vec3(0.060, 0.030, 0.016), vec3(0.21, 0.105, 0.046), h21(cid + 4.2));
  float sp = pow(max(dot(n, normalize(ld + vec3(0., 0., 1.))), 0.), 40.) * step(0.93, h21(cid + 9.1)) * 0.7;
  float mounds = fbm(x * 3.2 + 1.7);
  float lit = 0.22 + 1.05 * diff * (0.5 + 1.0 * mounds);
  float gap = smoothstep(0.55, 1.05, d1 / gr);
  return alb * lit * (1. - 0.55 * gap) + vec3(1., 0.8, 0.55) * sp * (1. - gap);
}

void main(){
  float m = min(uRes.x, uRes.y);
  vec2 q = (gl_FragCoord.xy - 0.5 * uRes) / m;
  float P = uP;
  vec3 ld = normalize(LD);

  float zoom = mix(1.75, 0.95, smoothstep(0., 1., pow(P, 0.8)));
  float trem = smoothstep(0.04, 0.28, P) * (1. - smoothstep(0.55, 0.9, P));
  vec2 shake = trem * 0.0035 * vec2(sin(uT * 47.) + sin(uT * 31.3), sin(uT * 53.) + sin(uT * 29.));
  vec2 x = q * zoom + shake;
  float ymax = 0.5 * uRes.y / m * zoom;

  // ---- which bean piece is on top of this pixel
  vec2 b0 = floor(x / CS);
  float bestZ = -1.;
  vec2 bc = vec2(0.);
  vec2 bx = vec2(0.);
  float bed = 0.;
  float bsep = 0.;
  bool found = false;
  for (int j = -1; j <= 1; j++){
    for (int i = -1; i <= 1; i++){
      vec2 c = b0 + vec2(float(i), float(j));
      vec2 d = dispOf(c, P);
      vec2 xp = x - d;
      vec2 s = seedOf(c);
      float dc2 = dot(xp - s, xp - s);
      bool ok = true;
      float ed = 1e3;
      for (int l = -1; l <= 1; l++){
        for (int k = -1; k <= 1; k++){
          if (k == 0 && l == 0) continue;
          vec2 s2 = seedOf(c + vec2(float(k), float(l)));
          float d2 = dot(xp - s2, xp - s2);
          if (d2 < dc2) ok = false;
          ed = min(ed, (d2 - dc2) / (2. * length(s2 - s)));
        }
      }
      if (ok){
        float sp = smoothstep(fracT(c), fracT(c) + 0.22, P);
        float zc = sp + 0.2 * h21(c + 1.1);
        if (zc > bestZ){ bestZ = zc; bc = c; bx = xp; bed = ed; bsep = sp; found = true; }
      }
    }
  }

  // ---- void behind the bean
  vec3 col = vec3(0.012, 0.0065, 0.0045) + vec3(0.03, 0.014, 0.006) * exp(-3. * dot(q - vec2(-0.2, 0.5), q - vec2(-0.2, 0.5)));

  if (found){
    float e = beanE(bx);
    float tf = fracT(bc);
    float ds = smoothstep(tf + 0.15, tf + 0.42, P);
    float nz = fbm(bx * 21. + bc * 3.1);
    float thr = ds * 1.12 - 0.08;
    if (e < 1. && nz > thr){
      float h = 0.;
      float eps = 0.012;
      float h0 = beanH(bx);
      float hx = beanH(bx + vec2(eps, 0.));
      float hy = beanH(bx + vec2(0., eps));
      vec3 n = normalize(vec3(-(hx - h0) / eps * 0.6, -(hy - h0) / eps * 0.6, 1.));
      float diff = max(dot(n, ld), 0.);
      float oil = smoothstep(0.42, 0.68, fbm(bx * 4.5 + 2.));
      vec3 hv = normalize(ld + vec3(0., 0., 1.));
      float nh = max(dot(n, hv), 0.);
      float sp = pow(nh, mix(60., 260., oil)) * (0.35 + 1.7 * oil);
      float sheen = pow(nh, 10.) * 0.12;
      vec3 alb = mix(vec3(0.050, 0.024, 0.013), vec3(0.17, 0.082, 0.034), fbm(bx * 13.));
      vec3 bean = alb * (0.16 + 1.4 * diff) + vec3(1., 0.86, 0.68) * (sp + sheen);

      // fractured edge: pale inside, matte and grainy
      float exposure = (1. - smoothstep(0., 0.018 + 0.03 * bsep, bed)) * smoothstep(tf - 0.02, tf + 0.05, P);
      float grain = 0.7 + 0.6 * noise(bx * 90.);
      vec3 inner = vec3(0.32, 0.16, 0.065) * grain * (0.28 + 0.9 * diff);
      bean = mix(bean, inner, exposure);
      float line = (1. - smoothstep(0., 0.004, bed)) * smoothstep(tf - 0.12, tf, P);
      bean *= 1. - 0.85 * line;
      bean *= mix(1., mix(0.55, 1., smoothstep(0., 0.03, bed)), bsep);
      bean *= mix(1., 0.35, smoothstep(0.82, 1., e));
      // crumbling edge
      float band = smoothstep(0., 0.07, nz - thr);
      bean *= 0.35 + 0.65 * band;
      bean += vec3(0.20, 0.10, 0.04) * (1. - band) * ds * 0.6;
      col = bean;
    }
  }

  // ---- powder heap rising from the bottom
  float rise = smoothstep(0.30, 0.98, P);
  float yh = mix(-ymax - 0.22, ymax + 0.26, rise) + 0.13 * sin(x.x * 6. + 1.3) * (1. - rise) + 0.10 * (fbm(x * 2.2 + 3.) - 0.5);
  float below = yh - x.y;
  float hm = smoothstep(-0.012, 0.012, below);
  if (hm > 0.){
    vec3 pc = powderCol(x, ld);
    pc *= mix(0.5, 1., smoothstep(0., 0.25, below));
    col = mix(col, pc, hm);
  }
  col += vec3(0.50, 0.28, 0.12) * exp(-abs(below) / 0.014) * 0.28 * step(0.001, rise) * (1. - smoothstep(0.9, 1., P));

  // ---- falling grains
  float act = smoothstep(0.26, 0.44, P) * (1. - smoothstep(0.9, 1., P));
  float fall = 0.;
  for (int l = 0; l < 3; l++){
    float fl = float(l);
    float sc = 20. + fl * 15.;
    float spd = 0.34 + fl * 0.30;
    vec2 gq = vec2(x.x * sc + fl * 7.3, (x.y + uT * spd) * sc);
    vec2 id = floor(gq);
    vec2 f = fract(gq) - 0.5;
    vec2 off = (h22(id + 3.1 + fl) - 0.5) * 0.5;
    float on = step(0.94, h21(id + fl * 13.7));
    float sz = 0.10 + 0.12 * h21(id + 8.8);
    float d = length((f - off) * vec2(1., 0.42));
    fall += on * smoothstep(sz, sz * 0.4, d) * (0.45 + 0.55 * h21(id + 5.));
  }
  col += vec3(0.46, 0.27, 0.13) * fall * act * 0.6;

  // ---- out-of-focus dust
  for (int l = 0; l < 2; l++){
    float fl = float(l);
    vec2 bq = x * (2.4 + fl * 1.3) + vec2(fl * 5., uT * (0.025 + fl * 0.015));
    vec2 id = floor(bq);
    vec2 f = fract(bq) - 0.5;
    vec2 off = (h22(id + 21. + fl) - 0.5) * 0.4;
    float on = step(0.72, h21(id + 33. + fl));
    float d = length(f - off);
    col += vec3(0.30, 0.15, 0.06) * on * smoothstep(0.30, 0.16, d) * (0.07 - fl * 0.02);
  }

  // key light falloff + vignette
  vec2 lp = q - vec2(-0.2, 0.5);
  col *= 0.50 + 0.85 * exp(-1.8 * dot(lp, lp));
  col *= 1. - 0.55 * pow(length(q * vec2(1., 0.6)), 2.2);
  col = pow(max(col, 0.), vec3(0.92));
  col += (h21(gl_FragCoord.xy + fract(uT) * 13.) - 0.5) * 0.012;
  gl_FragColor = vec4(col, 1.);
}
`;

// ================================================================== BLOOM
// Wet, dark grounds swelling under hot water; foam bubbles rise, catch the light and break.
window.RITUAL_SHADERS.bloom = RITUAL_COMMON + `
const int NB = 28;
const vec3 LD = vec3(-0.52, 0.56, 0.64);
uniform vec4 uB[28];

// film over the bubble: thin amber skin with highlights; w = 0 new .. 1 about to break
vec3 filmShade(vec2 dv, float R, vec3 under, float w, float seed, vec3 ld, float thin){
  float nd = min(length(dv) / R, 0.999);
  float z = sqrt(1. - nd * nd);
  vec3 N = normalize(vec3(dv / R * 0.92, z));
  vec3 body = mix(vec3(0.080, 0.036, 0.015), vec3(0.36, 0.18, 0.075), pow(1. - z, 1.4));
  float dl = 0.45 + 0.55 * max(dot(N, ld), 0.);
  vec3 bc = mix(under * 1.7, body * dl, mix(0.74, 0.52, w));
  float th = (1. - z) * 2. + w * 1.6 + seed;
  bc += 0.02 * vec3(sin(6.283 * th), sin(6.283 * (th + 0.33)), sin(6.283 * (th + 0.66))) * (0.25 + 0.75 * w);
  vec3 Rf = reflect(-ld, N);
  float s1 = pow(max(Rf.z, 0.), 150.) * 2.4;
  float s2 = pow(max(Rf.z, 0.), 14.) * 0.22;
  float s3 = pow(max(dot(N, normalize(vec3(0.6, -0.5, 0.55))), 0.), 70.) * 0.35;
  float fres = pow(1. - z, 3.);
  bc += vec3(1., 0.92, 0.80) * (s1 + s2) + vec3(0.85, 0.50, 0.22) * (s3 + fres * 0.55);
  return bc * thin;
}

void main(){
  float m = min(uRes.x, uRes.y);
  vec2 q = (gl_FragCoord.xy - 0.5 * uRes) / m;
  float P = uP;
  vec3 ld = normalize(LD);
  vec2 x = q;

  // ---- slow swelling of the whole bed
  float sw = 0.35 + 0.65 * smoothstep(0., 0.55, P);
  float eh = 0.004;
  vec2 fo = vec2(0., uT * 0.02);
  float H0 = fbm(x * 2.3 + fo);
  float Hx = fbm((x + vec2(eh, 0.)) * 2.3 + fo);
  float Hy = fbm((x + vec2(0., eh)) * 2.3 + fo);
  vec2 slope = vec2(-(Hx - H0), -(Hy - H0)) / eh * 0.33 * sw;

  // ---- wet grains
  float rg = 0.032;
  vec2 g = (x + 0.02 * vec2(fbm(x * 8.), fbm(x * 8. + 5.)) - 0.01) / rg;
  vec2 gi = floor(g);
  float d1 = 9.;
  vec2 sc = vec2(0.);
  vec2 cid = vec2(0.);
  for (int j = -1; j <= 1; j++){
    for (int i = -1; i <= 1; i++){
      vec2 c = gi + vec2(float(i), float(j));
      vec2 s = c + 0.2 + 0.6 * h22(c);
      float d = distance(g, s);
      if (d < d1){ d1 = d; sc = s; cid = c; }
    }
  }
  float gr = 0.55 + 0.6 * h21(cid);
  vec3 ng = normalize(vec3((g - sc) * 0.55 / gr, 1.));
  vec3 n = normalize(vec3(ng.xy + slope, ng.z));
  float diff = max(dot(n, ld), 0.);
  vec2 lq = q - vec2(-0.20, 0.45);
  float spot = 0.45 + 1.0 * exp(-2.4 * dot(lq, lq));
  float dry = smoothstep(0.54, 0.72, H0) * smoothstep(0.05, 0.5, P);
  vec3 alb = mix(vec3(0.034, 0.017, 0.009), vec3(0.115, 0.057, 0.026), h21(cid + 4.2));
  alb = mix(alb, vec3(0.24, 0.125, 0.056), dry * 0.8);
  float wet = 1. - dry * 0.7;
  vec3 hv = normalize(ld + vec3(0., 0., 1.));
  float sp = pow(max(dot(n, hv), 0.), 40.) * (0.15 + 0.6 * h21(cid + 9.1)) * wet * 0.7;
  vec3 col = alb * (0.20 + 1.15 * diff) * spot + vec3(1., 0.82, 0.58) * sp * spot * (1. - smoothstep(0.7, 1.1, d1 / gr));
  col *= 1. - 0.5 * smoothstep(0.6, 1.1, d1 / gr);

  // ---- small gas bubbles, always forming and breaking
  vec2 sq = x * 30.;
  vec2 sid = floor(sq);
  vec2 sf = fract(sq) - 0.5;
  vec2 soff = (h22(sid + 5.5) - 0.5) * 0.4;
  float son = step(0.60, h21(sid + 11.));
  float per = 3. + 4. * h21(sid + 2.);
  float ph = fract(uT / per + h21(sid + 5.));
  float rmax = 0.16 + 0.17 * h21(sid + 9.);
  float sr = rmax * smoothstep(0., 0.75, ph);
  vec2 sdv = sf - soff;
  float sd = length(sdv);
  if (son > 0.5){
    if (ph < 0.82 && sd < sr){
      float nd = sd / sr;
      float z = sqrt(1. - nd * nd);
      vec3 N = normalize(vec3(sdv / sr * 0.9, z));
      vec3 body = mix(vec3(0.07, 0.032, 0.014), vec3(0.30, 0.15, 0.06), pow(1. - z, 1.3)) * (0.5 + 0.5 * max(dot(N, ld), 0.));
      vec3 Rf = reflect(-ld, N);
      vec3 sb = mix(col * 1.6, body, 0.7) + vec3(1., 0.9, 0.78) * pow(max(Rf.z, 0.), 120.) * 1.8 + vec3(0.7, 0.4, 0.18) * pow(1. - z, 3.) * 0.4;
      col = mix(col, sb * spot, smoothstep(1., 0.9, nd));
    } else if (ph >= 0.82){
      float t = (ph - 0.82) / 0.18;
      float rr = rmax * (1. + 0.8 * t);
      col += vec3(0.5, 0.28, 0.12) * exp(-pow((sd - rr) / 0.035, 2.)) * (1. - t) * 0.4 * spot;
    }
  }

  // ---- big foam bubbles from the simulation
  for (int i = 0; i < NB; i++){
    vec4 b = uB[i];
    if (b.z <= 0.) continue;
    vec2 dv = q - b.xy;
    float d = length(dv);
    float seed = h21(b.xy * 91.7);
    if (b.w < 1.5){
      float R = b.z * (1. + 0.012 * sin(uT * 3. + seed * 6.283));
      float nd = d / R;
      if (nd >= 1.){
        float occ = 0.5 * (1. - smoothstep(1., 1.45, nd));
        col *= 1. - occ * 0.9;
        float men = exp(-pow((nd - 1.03) / 0.035, 2.)) * (0.25 + 0.75 * max(dot(dv / max(d, 1e-4), ld.xy), 0.));
        col += vec3(0.55, 0.30, 0.12) * men * 0.35 * spot;
      } else {
        vec3 bc = filmShade(dv, R, col, b.w, seed, ld, 1.) ;
        col = mix(col, bc * (0.55 + 0.6 * spot), smoothstep(1., 0.965, nd));
      }
    } else {
      float pT = b.w - 2.;
      float R = b.z;
      float nd = d / R;
      float amp = 1. - clamp(pT / 0.55, 0., 1.);
      float ease = 1. - pow(1. - clamp(pT / 0.55, 0., 1.), 3.);
      // film tearing away from one point
      if (pT < 0.16){
        float ta = seed * 6.283;
        vec2 p0 = b.xy + vec2(cos(ta), sin(ta)) * 0.55 * R;
        float tr = (pT / 0.16) * 1.8 * R + 0.012 * R * noise(dv * 40. / R);
        float dt = length(q - p0);
        if (nd < 1. && dt > tr){
          vec3 bc = filmShade(dv, R, col, 1., seed, ld, 0.85);
          float rim = exp(-pow((dt - tr) / (0.05 * R), 2.));
          bc += vec3(0.8, 0.45, 0.18) * rim * 0.7;
          col = mix(col, bc * (0.55 + 0.6 * spot), smoothstep(1., 0.965, nd));
        }
      }
      // crater left behind
      float crater = (1. - smoothstep(0.55 * R, 1.05 * R, d)) * amp * smoothstep(0.02, 0.2, pT);
      col *= 1. - 0.45 * crater;
      // ripples running out from the break
      vec2 dir = dv / max(d, 1e-4);
      float rr = R * (1. + 0.95 * ease);
      float rw = 0.07 * R + 0.004;
      float ring = exp(-pow((d - rr) / rw, 2.));
      float ring2 = exp(-pow((d - rr * 0.62) / rw, 2.)) * 0.6;
      float lit = 0.55 + 0.9 * dot(dir, ld.xy);
      col += vec3(0.65, 0.36, 0.15) * (ring + ring2) * amp * lit * 0.45 * spot;
      col *= 1. - 0.25 * (ring + ring2) * amp * (1. - clamp(lit, 0., 1.));
    }
  }

  col *= 1. - 0.6 * pow(length(q * vec2(1., 0.62)), 2.2);
  col = pow(max(col, 0.), vec3(0.92));
  col += (h21(gl_FragCoord.xy + fract(uT) * 13.) - 0.5) * 0.012;
  gl_FragColor = vec4(col, 1.);
}
`;
