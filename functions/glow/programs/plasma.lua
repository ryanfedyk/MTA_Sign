-- name: Plasma
-- about: Swirling colors that never repeat.
-- params: {speed = 1}
function draw(t)
  t = t * (P.speed or 1)
  local s1, s2 = math.sin, math.cos
  for y = 0, H - 1 do
    local fy = y / 8
    for x = 0, W - 1 do
      local fx = x / 8
      local v = s1(fx + t) + s1(fy + t * 0.7) + s1((fx + fy + t) * 0.7) + s2(math.sqrt(fx * fx + fy * fy) * 1.2 - t)
      pixel(x, y, hsv(v * 45 + t * 30, 1, 0.9))
    end
  end
end
