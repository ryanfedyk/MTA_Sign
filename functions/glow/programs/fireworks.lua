-- name: Fireworks
-- about: Rockets burst into sparkles. Press any button for more!
-- params: {}
local rockets, sparks = {}, {}
local function launch()
  rockets[#rockets + 1] = {x = math.random(8, 56), y = 32, vy = -math.random(26, 34), hue = math.random(0, 359), fuse = math.random(10, 20) / 10}
end
function setup() launch() end
function button(name, down) if down then launch(); launch() end end
local last = 0
function draw(t)
  local dt = t - last; last = t
  if dt > 0.1 then dt = 0.1 end
  -- fade the old frame for trails
  for y = 0, H - 1 do for x = 0, W - 1 do
    local c = getpixel(x, y)
    if c ~= 0 then
      -- fade trails; snap very dim pixels to black so nothing lingers
      if ((c >> 16) & 255) + ((c >> 8) & 255) + (c & 255) < 60 then pixel(x, y, 0)
      else pixel(x, y, mix(c, 0, 0.3)) end
    end
  end end
  if math.random() < 0.03 then launch() end
  for i = #rockets, 1, -1 do
    local r = rockets[i]
    r.y = r.y + r.vy * dt; r.vy = r.vy + 18 * dt; r.fuse = r.fuse - dt
    pixel(r.x, r.y, 0xffeeaa)
    if r.fuse <= 0 or r.vy > -2 then
      for k = 1, 28 do
        local a, s = math.random() * math.pi * 2, math.random() * 16 + 6
        sparks[#sparks + 1] = {x = r.x, y = r.y, vx = math.cos(a) * s, vy = math.sin(a) * s, life = 1.2, hue = r.hue + math.random(-20, 20)}
      end
      table.remove(rockets, i)
    end
  end
  for i = #sparks, 1, -1 do
    local p = sparks[i]
    p.x = p.x + p.vx * dt; p.y = p.y + p.vy * dt
    p.vy = p.vy + 14 * dt; p.vx = p.vx * 0.98; p.life = p.life - dt
    if p.life <= 0 then table.remove(sparks, i)
    else pixel(p.x, p.y, hsv(p.hue, 0.7, math.min(1, p.life))) end
  end
end
