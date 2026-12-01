-- name: Aquarium
-- about: Fish swimming around, with bubbles and seaweed.
-- params: {}
local FISH = {
  {"..oo.", ".oooo", "ooko.", ".oooo", "..oo."},
  {".yy..", "yyyy.", "yykyy", "yyyy.", ".yy.."},
}
local fish, bubbles = {}, {}
local cols = {{o = 0xff8822, k = 0x000000}, {o = 0x33ccff, k = 0x000000}, {y = 0xffdd33, k = 0x000000}, {y = 0xff66cc, k = 0x000000}}
function setup()
  for i = 1, 6 do
    fish[i] = {x = math.random(0, 60), y = math.random(2, 22), v = (math.random(0, 1) * 2 - 1) * (6 + math.random() * 8),
               kind = (i % 2) + 1, pal = cols[(i % 4) + 1], ph = math.random() * 6}
  end
end
function draw(t)
  clear(0x001428)
  -- sand and seaweed
  fillrect(0, 29, W, 3, 0x9c7a3c)
  for i = 0, 5 do
    local bx = 5 + i * 11
    for y = 0, 9 do pixel(bx + math.sin(t * 1.5 + y * 0.5 + i) * 1.2, 28 - y, 0x22aa44) end
  end
  if math.random() < 0.08 then bubbles[#bubbles + 1] = {x = math.random(2, 61), y = 28} end
  for i = #bubbles, 1, -1 do
    local b = bubbles[i]; b.y = b.y - 0.4
    if b.y < 0 then table.remove(bubbles, i) else pixel(b.x + math.sin(b.y), b.y, 0x88ccff) end
  end
  for _, f in ipairs(fish) do
    f.x = f.x + f.v / 30
    if f.x > W + 6 then f.v = -math.abs(f.v) end
    if f.x < -12 then f.v = math.abs(f.v) end
    sprite(FISH[f.kind], f.pal, f.x, f.y + math.sin(t * 2 + f.ph) * 1.5, f.v < 0)
  end
end
