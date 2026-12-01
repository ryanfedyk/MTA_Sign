-- name: Life
-- about: Conway's Game of Life in color. Starts over when it settles.
-- params: {}
local g, age, gen, still
local function seed()
  g, age = {}, {}
  for i = 0, W * H - 1 do if math.random() < 0.3 then g[i] = true; age[i] = 0 end end
  gen, still = 0, 0
end
function setup() seed() end
function button(name, down) if down then seed() end end
local acc = 0
local last = 0
function draw(t)
  acc = acc + (t - last); last = t
  if acc > 0.12 then
    acc = 0
    local n, na, changes = {}, {}, 0
    for y = 0, H - 1 do
      for x = 0, W - 1 do
        local c = 0
        for dy = -1, 1 do for dx = -1, 1 do
          if (dx ~= 0 or dy ~= 0) and g[((y + dy) % H) * W + (x + dx) % W] then c = c + 1 end
        end end
        local i = y * W + x
        local alive = g[i]
        if c == 3 or (alive and c == 2) then
          n[i] = true; na[i] = alive and (age[i] + 1) or 0
          if not alive then changes = changes + 1 end
        elseif alive then changes = changes + 1 end
      end
    end
    g, age, gen = n, na, gen + 1
    if changes < 6 then still = still + 1 else still = 0 end
    if still > 15 or gen > 600 then seed() end
  end
  clear()
  for i in pairs(g) do pixel(i % W, i // W, hsv(180 + math.min(age[i], 30) * 6, 0.8, 1)) end
end
