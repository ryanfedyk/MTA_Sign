// Desktop simulator for the Glow sign: runs a program with the sign's real
// engine (firmware/glow/glow_runtime.cpp) and writes raw frames for
// tools/sim/render_gif.py.
//
//   glowsim program.lua out.rgb [seconds] [--params '{x=1}'] [--press 1.5:right ...] [--tilt x,y,z]
#include "../../firmware/glow/glow_runtime.h"
#include <fstream>
#include <sstream>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char** argv) {
  if (argc < 3) { fprintf(stderr, "usage: glowsim program.lua out.rgb [seconds] [--params lua] [--press t:name] [--tilt x,y,z]\n"); return 2; }
  std::ifstream in(argv[1]); std::stringstream ss; ss << in.rdbuf();
  double seconds = 4;
  std::string params;
  struct Press { double t; std::string name; };
  std::vector<Press> presses;
  GlowEnv env;
  env.clock = {2026, 12, 1, 2, 19, 42, 7, 0, true};
  env.weather.valid = true; env.weather.temp = 41; env.weather.hi = 45; env.weather.lo = 33; env.weather.code = 3;
  strcpy(env.weather.desc, "Cloudy");
  env.ax = 0; env.ay = 1; env.az = 0;
  for (int i = 3; i < argc; i++) {
    if (!strcmp(argv[i], "--params") && i + 1 < argc) params = argv[++i];
    else if (!strcmp(argv[i], "--press") && i + 1 < argc) { char* p = argv[++i]; char* c = strchr(p, ':'); if (c) { *c = 0; presses.push_back({atof(p), c + 1}); } }
    else if (!strcmp(argv[i], "--tilt") && i + 1 < argc) sscanf(argv[++i], "%f,%f,%f", &env.ax, &env.ay, &env.az);
    else if (!strcmp(argv[i], "--weather") && i + 1 < argc) { env.weather.code = atoi(argv[++i]); }
    else seconds = atof(argv[i]);
  }
  if (params.empty()) {   // use the program's default params ("-- params: {...}")
    std::string src = ss.str(); size_t p = src.find("-- params:");
    if (p != std::string::npos) { size_t e = src.find('\n', p); params = src.substr(p + 10, e - p - 10); }
  }
  GlowRuntime r;
  std::vector<GlowImage> imgs;
  std::string err;
  if (!r.start(ss.str(), params, imgs, err)) { fprintf(stderr, "ERROR: %s\n", err.c_str()); return 1; }
  FILE* f = fopen(argv[2], "wb");
  int frames = 0;
  size_t peak = 0;
  long peakInstr = 0, sumInstr = 0;
  for (uint32_t ms = 0; ms < seconds * 1000; ms += 40) {
    for (auto& p : presses) {
      if (p.t >= 0 && ms >= p.t * 1000) {
        if (!r.button(p.name.c_str(), true, err) || !r.button(p.name.c_str(), false, err)) { fprintf(stderr, "ERROR: %s\n", err.c_str()); return 1; }
        p.t = -1;
      }
    }
    // advance the clock with time so clocks tick in previews
    uint32_t sec = 7 + ms / 1000;
    env.clock.second = sec % 60; env.clock.minute = 42 + sec / 60; env.clock.ms = ms % 1000;
    if (!r.frame(ms, env, err)) { fprintf(stderr, "ERROR at %.2fs: %s\n", ms / 1000.0, err.c_str()); return 1; }
    if (r.memoryUsed() > peak) peak = r.memoryUsed();
    long used = r.frameBudget - r.budgetLeft;
    if (used > peakInstr) peakInstr = used;
    sumInstr += used;
    const auto& c = r.canvas();
    for (int i = 0; i < GLOW_W * GLOW_H; i++) {
      uint8_t px[3] = {(uint8_t)(c.buf[i] >> 16), (uint8_t)(c.buf[i] >> 8), (uint8_t)c.buf[i]};
      fwrite(px, 1, 3, f);
    }
    frames++;
  }
  fclose(f);
  printf("%d frames, peak Lua memory %zu KB, Lua work per frame avg %ldk / peak %ldk instructions\n", frames, peak / 1024, sumInstr / frames / 1000, peakInstr / 1000);
  return 0;
}
