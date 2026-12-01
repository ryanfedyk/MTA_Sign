-- name: Picture
-- about: Shows a photo or a drawing.
-- params: {image = "main", sparkle = false}
local tw = {}
function draw(t)
  clear()
  image(P.image or "main", 0, 0)
  if P.sparkle then
    if math.random() < 0.3 then tw[#tw + 1] = {x = math.random(0, W - 1), y = math.random(0, H - 1), life = 1} end
    for i = #tw, 1, -1 do
      local s = tw[i]; s.life = s.life - 0.05
      if s.life <= 0 then table.remove(tw, i)
      else
        local c = mix(0x000000, 0xffffff, s.life)
        pixel(s.x, s.y, c); pixel(s.x - 1, s.y, mix(0, c, 0.5)); pixel(s.x + 1, s.y, mix(0, c, 0.5))
        pixel(s.x, s.y - 1, mix(0, c, 0.5)); pixel(s.x, s.y + 1, mix(0, c, 0.5))
      end
    end
  end
end
