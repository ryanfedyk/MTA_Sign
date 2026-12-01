-- name: Pong
-- about: You're the right paddle: up and down to move. The sign plays the left side.
-- params: {}
local py, ay, bx, by, vx, vy, sp, sa, idle, target
function setup()
  py, ay = 12, 12; target = 12; sp, sa = 0, 0; idle = 99
  bx, by, vx, vy = 32, 16, 28, 14
end
function button(name, down)
  if not down then return end
  idle = 0
  if name == "up" then target = math.max(0, target - 5) end
  if name == "down" then target = math.min(H - 8, target + 5) end
end
local last = 0
local function serve(dir) bx, by = 32, 16; vx = 28 * dir; vy = math.random(-14, 14) end
function draw(t)
  local dt = math.min(0.05, t - last); last = t
  idle = idle + dt
  if idle > 6 then target = by - 4 end   -- nobody playing: the sign plays both sides
  py = py + (target - py) * math.min(1, dt * 12)
  ay = ay + ((by - 4) - ay) * math.min(1, dt * 5)
  py = math.max(0, math.min(H - 8, py)); ay = math.max(0, math.min(H - 8, ay))
  bx = bx + vx * dt; by = by + vy * dt
  if by < 0 then by = -by; vy = -vy end
  if by > H - 1 then by = 2 * (H - 1) - by; vy = -vy end
  if bx >= W - 3 and vx > 0 then
    if by >= py - 1 and by <= py + 9 then vx = -vx * 1.05; vy = vy + (by - (py + 4)) * 4
    elseif bx > W then sa = sa + 1; serve(-1) end
  end
  if bx <= 2 and vx < 0 then
    if by >= ay - 1 and by <= ay + 9 then vx = -vx * 1.05; vy = vy + (by - (ay + 4)) * 4
    elseif bx < -1 then sp = sp + 1; serve(1) end
  end
  vx = math.max(-60, math.min(60, vx))
  clear()
  for y = 0, H - 1, 4 do pixel(31, y, 0x333333); pixel(31, y + 1, 0x333333) end
  text(tostring(sa), 24, 1, 0x666666, "tiny")
  text(tostring(sp), 36, 1, 0x666666, "tiny")
  fillrect(0, ay, 2, 8, 0xff5577)
  fillrect(W - 2, py, 2, 8, 0x55ccff)
  fillrect(bx - 1, by - 1, 2, 2, 0xffffff)
end
