-- name: Warp speed
-- about: Fly through space.
-- params: {speed = 1}
local stars = {}
function setup() for i = 1, 70 do stars[i] = {x = math.random() * 2 - 1, y = math.random() * 2 - 1, z = math.random()} end end
function draw(t)
  clear()
  local sp = (P.speed or 1) * 0.012
  for _, s in ipairs(stars) do
    local ox, oy = W / 2 + s.x / s.z * 16, H / 2 + s.y / s.z * 16
    s.z = s.z - sp
    if s.z <= 0.05 then s.x, s.y, s.z = math.random() * 2 - 1, math.random() * 2 - 1, 1 end
    local x, y = W / 2 + s.x / s.z * 16, H / 2 + s.y / s.z * 16
    local b = math.min(1, 0.25 + (1 - s.z) * 1.4)
    line(ox, oy, x, y, hsv(200 + s.z * 60, 0.3, b))
  end
end
