-- name: Hearts
-- about: Little hearts floating up.
-- params: {}
local HEART = {".rr.rr.", "rrrrrrr", "rrrrrrr", ".rrrrr.", "..rrr..", "...r..."}
local hearts = {}
local pals = {{r = 0xff3366}, {r = 0xff66aa}, {r = 0xff99cc}, {r = 0xcc33ff}}
function draw(t)
  clear()
  if math.random() < 0.06 then hearts[#hearts + 1] = {x = math.random(0, 57), y = 32, v = 6 + math.random() * 8, pal = pals[math.random(1, 4)], ph = math.random() * 6} end
  for i = #hearts, 1, -1 do
    local h = hearts[i]
    h.y = h.y - h.v / 30
    if h.y < -7 then table.remove(hearts, i)
    else sprite(HEART, h.pal, h.x + math.sin(t * 2 + h.ph) * 2, h.y) end
  end
end
